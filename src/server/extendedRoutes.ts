import crypto from 'node:crypto';
import type express from 'express';
import type { NextFunction, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type {
  AdminNotificationOverview,
  NotificationLog,
  NotificationSubscription,
  SchedulerHealth,
  Task,
} from '../types/mytime.js';
import type { AuthedRequest } from './apiRouter.js';
import { runNotificationDispatcher, sendWebPushToSubscription } from './dispatcher.js';
import {
  appendLogEntry,
  ensureLocalOverviewDefaults,
  ensureSupabaseOwnerProfile,
  getSupabaseAdmin,
  getSystemCapabilities,
  readLocalStore,
  writeLocalStore,
} from './store.js';

type Middleware = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>;

interface Deps {
  requireOwner: Middleware;
  getDbClient: (req: AuthedRequest) => SupabaseClient;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const taskInputSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(4000).optional().default(''),
  category_name: z.string().trim().min(1).max(100).optional().default('General'),
  priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
  status: z.enum(['todo', 'in_progress', 'done']).optional().default('todo'),
  progress: z.number().int().min(0).max(100).optional().default(0),
  due_date: z.string().regex(DATE_RE).nullable().optional().default(null),
  is_important: z.boolean().optional().default(false),
});

export const taskPatchSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().max(4000).optional(),
  category_name: z.string().trim().min(1).max(100).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  status: z.enum(['todo', 'in_progress', 'done']).optional(),
  progress: z.number().int().min(0).max(100).optional(),
  due_date: z.string().regex(DATE_RE).nullable().optional(),
  is_important: z.boolean().optional(),
  archived: z.boolean().optional(),
});

/** Keeps status, progress and completed_at consistent. Exported for tests. */
export function normalizeTaskUpdate(
  existing: Pick<Task, 'status' | 'progress' | 'completed_at'> | null,
  patch: Partial<Pick<Task, 'status' | 'progress'>>,
  nowIso: string
): { status: Task['status']; progress: number; completed_at: string | null } {
  const prevStatus: Task['status'] = existing?.status ?? 'todo';
  const prevProgress = existing?.progress ?? 0;
  let status: Task['status'];
  let progress: number;

  if (patch.status === 'done') {
    status = 'done';
    progress = 100;
  } else if (patch.status === 'todo') {
    status = 'todo';
    progress = Math.min(patch.progress ?? 0, 99);
  } else if (patch.status === 'in_progress') {
    status = 'in_progress';
    const base = patch.progress ?? (prevProgress > 0 && prevProgress < 100 ? prevProgress : 10);
    progress = Math.min(Math.max(base, 1), 99);
  } else if (patch.progress !== undefined) {
    // Progress-only change derives the status.
    progress = patch.progress;
    status = progress >= 100 ? 'done' : progress === 0 ? (prevStatus === 'in_progress' ? 'in_progress' : 'todo') : 'in_progress';
    if (progress === 0 && prevStatus === 'done') status = 'todo';
  } else {
    status = prevStatus;
    progress = prevProgress;
  }

  let completed_at: string | null = null;
  if (status === 'done') {
    completed_at = existing && existing.status === 'done' && existing.completed_at ? existing.completed_at : nowIso;
  }
  return { status, progress, completed_at };
}

const dashboardSettingsSchema = z.object({
  show_overview: z.boolean().optional(),
  dashboard_widgets: z.record(z.string().max(40), z.boolean()).optional(),
  widget_order: z.array(z.string().max(40)).max(30).optional(),
  announcement_text: z.string().max(500).optional(),
  announcement_enabled: z.boolean().optional(),
});

const announcementSchema = z.object({
  title: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(500),
  url: z
    .string()
    .trim()
    .max(300)
    .optional()
    .default('/')
    .refine((v) => /^\/[^\s]*$/.test(v), 'Link must be an in-app path starting with /'),
  also_show_on_dashboard: z.boolean().optional().default(false),
});

const ackSchema = z.object({
  deliveryIdentifier: z.string().uuid(),
  event: z.enum(['displayed', 'clicked']),
  endpoint: z.string().url().max(1000).optional(),
});

function maskEndpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return 'unknown';
  }
}

// Small in-memory limiter for the public receipt endpoint
const ackHits = new Map<string, { count: number; resetAt: number }>();
function allowAck(ip: string): boolean {
  const now = Date.now();
  const e = ackHits.get(ip);
  if (!e || now > e.resetAt) {
    ackHits.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (e.count >= 120) return false;
  e.count += 1;
  return true;
}

export function registerExtendedRoutes(router: express.Router, deps: Deps): void {
  const { requireOwner, getDbClient } = deps;

  async function isAdmin(req: AuthedRequest): Promise<boolean> {
    const owner = req.owner!;
    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const profile = await ensureSupabaseOwnerProfile(client, owner.id, owner.email, owner.userMetadata);
      return profile.role === 'owner';
    }
    const store = readLocalStore();
    const profile = store.profiles.find((p) => p.id === owner.id);
    return profile?.role === 'owner' || store.ownerAuth?.id === owner.id || store.profiles.length <= 1;
  }

  const requireAdmin: Middleware = async (req, res, next) => {
    try {
      if (!(await isAdmin(req))) {
        res.status(403).json({ error: 'শুধু অ্যাডমিন এই কাজ করতে পারবেন। (Administrator access required.)' });
        return;
      }
      next();
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Authorization check failed.' });
    }
  };

  // ---------------------------------------------------------------- Tasks
  router.get('/tasks', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    if (getSystemCapabilities().supabaseConfigured) {
      const { data, error } = await getDbClient(req)
        .from('tasks')
        .select('*')
        .eq('owner_id', owner.id)
        .order('created_at', { ascending: false })
        .limit(1000);
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.json(data || []);
      return;
    }
    const store = readLocalStore();
    res.json((store.tasks || []).filter((t) => t.owner_id === owner.id));
  });

  router.post('/tasks', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const parsed = taskInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const norm = normalizeTaskUpdate(null, { status: parsed.data.status, progress: parsed.data.progress }, nowIso);
    const row = { ...parsed.data, ...norm };
    if (getSystemCapabilities().supabaseConfigured) {
      const { data, error } = await getDbClient(req)
        .from('tasks')
        .insert({ owner_id: owner.id, ...row })
        .select('*')
        .single();
      if (error || !data) {
        res.status(500).json({ error: error?.message || 'Task create failed.' });
        return;
      }
      res.status(201).json(data);
      return;
    }
    const store = readLocalStore();
    const task: Task = {
      id: crypto.randomUUID(),
      owner_id: owner.id,
      ...row,
      archived_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    store.tasks = [...(store.tasks || []), task];
    writeLocalStore(store);
    res.status(201).json(task);
  });

  router.patch('/tasks/:id', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const parsed = taskPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task update.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const { archived, ...fields } = parsed.data;
    if (getSystemCapabilities().supabaseConfigured) {
      const client = getDbClient(req);
      const { data: existing, error: exErr } = await client
        .from('tasks')
        .select('*')
        .eq('id', id)
        .eq('owner_id', owner.id)
        .maybeSingle();
      if (exErr) {
        res.status(500).json({ error: exErr.message });
        return;
      }
      if (!existing) {
        res.status(404).json({ error: 'Task not found.' });
        return;
      }
      const norm = normalizeTaskUpdate(existing as Task, fields, nowIso);
      const update: Record<string, unknown> = { ...fields, ...norm };
      if (archived !== undefined) update.archived_at = archived ? nowIso : null;
      const { data, error } = await client
        .from('tasks')
        .update(update)
        .eq('id', id)
        .eq('owner_id', owner.id)
        .select('*')
        .single();
      if (error || !data) {
        res.status(500).json({ error: error?.message || 'Task update failed.' });
        return;
      }
      res.json(data);
      return;
    }
    const store = readLocalStore();
    const task = (store.tasks || []).find((t) => t.id === id && t.owner_id === owner.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    Object.assign(task, fields, normalizeTaskUpdate(task, fields, nowIso), { updated_at: nowIso });
    if (archived !== undefined) task.archived_at = archived ? nowIso : null;
    writeLocalStore(store);
    res.json(task);
  });

  router.delete('/tasks/:id', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    if (getSystemCapabilities().supabaseConfigured) {
      const { data, error } = await getDbClient(req)
        .from('tasks')
        .delete()
        .eq('id', id)
        .eq('owner_id', owner.id)
        .select('id');
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      if (!data || data.length === 0) {
        res.status(404).json({ error: 'Task not found.' });
        return;
      }
      res.json({ deleted: true });
      return;
    }
    const store = readLocalStore();
    const before = (store.tasks || []).length;
    store.tasks = (store.tasks || []).filter((t) => !(t.id === id && t.owner_id === owner.id));
    if (store.tasks.length === before) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    writeLocalStore(store);
    res.json({ deleted: true });
  });

  // ------------------------------------------------------ Reminder archive
  router.post('/reminders/:id/archive', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const parsed = z.object({ archived: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid archive request.' });
      return;
    }
    const archivedAt = parsed.data.archived ? new Date().toISOString() : null;
    if (getSystemCapabilities().supabaseConfigured) {
      const client = getDbClient(req);
      const { data: existing } = await client
        .from('reminders')
        .select('id,status')
        .eq('id', id)
        .eq('owner_id', owner.id)
        .maybeSingle();
      if (!existing) {
        res.status(404).json({ error: 'Reminder not found.' });
        return;
      }
      if (parsed.data.archived && existing.status !== 'completed' && existing.status !== 'cancelled') {
        res.status(400).json({ error: 'শুধু সম্পন্ন রিমাইন্ডার আর্কাইভ করা যায়। (Only completed reminders can be archived.)' });
        return;
      }
      const { data, error } = await client
        .from('reminders')
        .update({ archived_at: archivedAt })
        .eq('id', id)
        .eq('owner_id', owner.id)
        .select('*')
        .single();
      if (error || !data) {
        res.status(500).json({ error: error?.message || 'Archive failed.' });
        return;
      }
      res.json(data);
      return;
    }
    const store = readLocalStore();
    const r = store.reminders.find((x) => x.id === id && x.owner_id === owner.id);
    if (!r) {
      res.status(404).json({ error: 'Reminder not found.' });
      return;
    }
    if (parsed.data.archived && r.status !== 'completed' && r.status !== 'cancelled') {
      res.status(400).json({ error: 'Only completed reminders can be archived.' });
      return;
    }
    r.archived_at = archivedAt;
    r.updated_at = new Date().toISOString();
    writeLocalStore(store);
    res.json(r);
  });

  // ------------------------------------- Service-worker delivery receipts
  // Public by design: the service worker has no session. The delivery
  // identifier is a random UUID that only the push payload carries.
  router.post('/push/ack', async (req, res) => {
    const ip = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || req.ip || 'unknown';
    if (!allowAck(ip)) {
      res.status(429).json({ error: 'Too many receipts.' });
      return;
    }
    const parsed = ackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid receipt.' });
      return;
    }
    const { deliveryIdentifier, event, endpoint } = parsed.data;
    const column = event === 'displayed' ? 'displayed_at' : 'clicked_at';
    const nowIso = new Date().toISOString();

    if (getSystemCapabilities().supabaseConfigured) {
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'Unavailable.' });
        return;
      }
      let subscriptionId: string | null = null;
      if (endpoint) {
        const { data: sub } = await admin
          .from('notification_subscriptions')
          .select('id')
          .eq('endpoint', endpoint)
          .maybeSingle();
        subscriptionId = sub?.id ?? null;
      }
      let q = admin
        .from('notification_logs')
        .update({ [column]: nowIso })
        .eq('delivery_identifier', deliveryIdentifier)
        .eq('delivery_status', 'Sent')
        .is(column, null);
      if (subscriptionId) q = q.eq('subscription_id', subscriptionId);
      const { data, error } = await q.select('id');
      if (error) {
        res.status(500).json({ error: 'Receipt not stored.' });
        return;
      }
      res.json({ recorded: (data || []).length });
      return;
    }
    const store = readLocalStore();
    let n = 0;
    for (const l of store.notification_logs) {
      if (l.delivery_identifier === deliveryIdentifier && l.delivery_status === 'Sent' && !l[column]) {
        l[column] = nowIso;
        n += 1;
      }
    }
    writeLocalStore(store);
    res.json({ recorded: n });
  });

  // -------------------------------------------------- Admin: notifications
  router.get('/admin/notifications', requireOwner, requireAdmin, async (_req: AuthedRequest, res) => {
    const caps = getSystemCapabilities();
    const since24h = new Date(Date.now() - 24 * 60 * 60_000).toISOString();

    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const [profilesRes, subsRes, schedRes, logsRes, healthRes] = await Promise.all([
        admin.from('profiles').select('id,email'),
        admin
          .from('notification_subscriptions')
          .select('id,owner_id,endpoint,device_label,is_active,last_success_at,last_failure_at,failure_reason,created_at')
          .order('created_at', { ascending: false })
          .limit(500),
        admin.from('reminder_schedules').select('status,retry_count,max_retries').in('status', ['Pending', 'Processing', 'Failed']),
        admin.from('notification_logs').select('*').order('created_at', { ascending: false }).limit(200),
        admin.rpc('get_scheduler_health'),
      ]);
      const firstErr = profilesRes.error || subsRes.error || schedRes.error || logsRes.error;
      if (firstErr) {
        res.status(500).json({ error: firstErr.message });
        return;
      }
      const emailById = new Map((profilesRes.data || []).map((p) => [p.id as string, p.email as string]));
      const subs = subsRes.data || [];
      const scheds = schedRes.data || [];
      const logs = (logsRes.data || []) as NotificationLog[];
      const payload: AdminNotificationOverview = {
        storageMode: 'supabase',
        vapidConfigured: caps.vapidConfigured,
        cronConfigured: caps.cronConfigured,
        scheduler: healthRes.error ? null : (healthRes.data as SchedulerHealth),
        schedulerError: healthRes.error ? healthRes.error.message : null,
        totals: {
          users: (profilesRes.data || []).length,
          activeSubscriptions: subs.filter((s) => s.is_active).length,
          inactiveSubscriptions: subs.filter((s) => !s.is_active).length,
          pending: scheds.filter((s) => s.status === 'Pending').length,
          processing: scheds.filter((s) => s.status === 'Processing').length,
          failed: scheds.filter((s) => s.status === 'Failed').length,
          failedRetryable: scheds.filter((s) => s.status === 'Failed' && s.retry_count < s.max_retries).length,
          sentToPushService24h: logs.filter((l) => l.delivery_status === 'Sent' && l.created_at >= since24h).length,
          displayedOnDevice24h: logs.filter((l) => l.displayed_at && l.created_at >= since24h).length,
          expired24h: logs.filter((l) => l.delivery_status === 'Expired' && l.created_at >= since24h).length,
        },
        subscriptions: subs.map((s) => ({
          id: s.id,
          owner_id: s.owner_id,
          owner_email: emailById.get(s.owner_id) ?? null,
          device_label: s.device_label,
          endpoint_host: maskEndpointHost(s.endpoint),
          is_active: s.is_active,
          last_success_at: s.last_success_at,
          last_failure_at: s.last_failure_at,
          failure_reason: s.failure_reason,
          created_at: s.created_at,
        })),
        logs: logs.map((l) => ({ ...l, owner_email: emailById.get(l.owner_id) ?? null })),
      };
      res.json(payload);
      return;
    }

    const store = readLocalStore();
    const emailById = new Map(store.profiles.map((p) => [p.id, p.email]));
    const subs = store.notification_subscriptions;
    const scheds = store.reminder_schedules;
    const logs = [...store.notification_logs].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200);
    const payload: AdminNotificationOverview = {
      storageMode: 'local',
      vapidConfigured: caps.vapidConfigured,
      cronConfigured: caps.cronConfigured,
      scheduler: null,
      schedulerError: 'Local mode: no database scheduler.',
      totals: {
        users: store.profiles.length,
        activeSubscriptions: subs.filter((s) => s.is_active).length,
        inactiveSubscriptions: subs.filter((s) => !s.is_active).length,
        pending: scheds.filter((s) => s.status === 'Pending').length,
        processing: scheds.filter((s) => s.status === 'Processing').length,
        failed: scheds.filter((s) => s.status === 'Failed').length,
        failedRetryable: scheds.filter((s) => s.status === 'Failed' && s.retry_count < s.max_retries).length,
        sentToPushService24h: logs.filter((l) => l.delivery_status === 'Sent' && l.created_at >= since24h).length,
        displayedOnDevice24h: logs.filter((l) => l.displayed_at && l.created_at >= since24h).length,
        expired24h: logs.filter((l) => l.delivery_status === 'Expired' && l.created_at >= since24h).length,
      },
      subscriptions: subs.map((s) => ({
        id: s.id,
        owner_id: s.owner_id,
        owner_email: emailById.get(s.owner_id) ?? null,
        device_label: s.device_label,
        endpoint_host: maskEndpointHost(s.endpoint),
        is_active: s.is_active,
        last_success_at: s.last_success_at,
        last_failure_at: s.last_failure_at,
        failure_reason: s.failure_reason,
        created_at: s.created_at,
      })),
      logs: logs.map((l) => ({ ...l, owner_email: emailById.get(l.owner_id) ?? null })),
    };
    res.json(payload);
  });

  router.post('/admin/notifications/retry-failed', requireOwner, requireAdmin, async (_req: AuthedRequest, res) => {
    const caps = getSystemCapabilities();
    let reset = 0;
    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const { data: rows, error } = await admin
        .from('reminder_schedules')
        .select('id,retry_count,max_retries')
        .eq('status', 'Failed')
        .limit(500);
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      const eligible = (rows || []).filter((r) => r.retry_count < r.max_retries).map((r) => r.id);
      if (eligible.length > 0) {
        const { error: upErr } = await admin
          .from('reminder_schedules')
          .update({ status: 'Pending', last_error: null, claimed_at: null })
          .in('id', eligible)
          .eq('status', 'Failed');
        if (upErr) {
          res.status(500).json({ error: upErr.message });
          return;
        }
      }
      reset = eligible.length;
    } else {
      const store = readLocalStore();
      for (const s of store.reminder_schedules) {
        if (s.status === 'Failed' && s.retry_count < s.max_retries) {
          s.status = 'Pending';
          s.last_error = null;
          reset += 1;
        }
      }
      writeLocalStore(store);
    }
    const summary = reset > 0 ? await runNotificationDispatcher() : null;
    res.json({ reset, summary });
  });

  router.post('/admin/notifications/cleanup-expired', requireOwner, requireAdmin, async (_req: AuthedRequest, res) => {
    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const { data, error } = await admin
        .from('notification_subscriptions')
        .delete()
        .eq('is_active', false)
        .select('id');
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.json({ removed: (data || []).length });
      return;
    }
    const store = readLocalStore();
    const before = store.notification_subscriptions.length;
    store.notification_subscriptions = store.notification_subscriptions.filter((s) => s.is_active);
    writeLocalStore(store);
    res.json({ removed: before - store.notification_subscriptions.length });
  });

  router.post('/admin/announcements', requireOwner, requireAdmin, async (req: AuthedRequest, res) => {
    const parsed = announcementSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid announcement.' });
      return;
    }
    const { title, message, url, also_show_on_dashboard } = parsed.data;
    const caps = getSystemCapabilities();
    if (!caps.vapidConfigured) {
      res.status(400).json({ error: 'VAPID keys are not configured on the server.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const result = { attempted: 0, acceptedByPushService: 0, failed: 0, expired: 0 };

    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const { data: subs, error } = await admin
        .from('notification_subscriptions')
        .select('*')
        .eq('is_active', true)
        .limit(1000);
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      for (const sub of (subs || []) as NotificationSubscription[]) {
        result.attempted += 1;
        const deliveryId = crypto.randomUUID();
        const r = await sendWebPushToSubscription({
          subscription: sub,
          payload: { title, body: message, deliveryIdentifier: deliveryId, url },
        });
        if (r.ok) result.acceptedByPushService += 1;
        else if (r.expired) result.expired += 1;
        else result.failed += 1;
        await admin
          .from('notification_subscriptions')
          .update(
            r.ok
              ? { last_success_at: nowIso, failure_reason: null }
              : { last_failure_at: nowIso, failure_reason: r.error ?? 'Push failed', is_active: r.expired ? false : true }
          )
          .eq('id', sub.id);
        await admin.from('notification_logs').insert({
          owner_id: sub.owner_id,
          subscription_id: sub.id,
          delivery_identifier: deliveryId,
          title,
          message,
          scheduled_time_utc: nowIso,
          delivery_status: r.ok ? 'Sent' : r.expired ? 'Expired' : 'Failed',
          provider_accepted: r.ok,
          http_status: r.httpStatus,
          error_info: r.error ?? null,
          log_kind: 'announcement',
        });
      }
      if (also_show_on_dashboard) {
        const { data: settingsRows } = await admin
          .from('overview_settings')
          .select('id')
          .order('created_at', { ascending: true })
          .limit(1);
        if (settingsRows?.[0]) {
          await admin
            .from('overview_settings')
            .update({ announcement_text: `${title}: ${message}`.slice(0, 500), announcement_enabled: true })
            .eq('id', settingsRows[0].id);
        }
      }
      res.json(result);
      return;
    }

    const store = readLocalStore();
    for (const sub of store.notification_subscriptions.filter((s) => s.is_active)) {
      result.attempted += 1;
      const deliveryId = crypto.randomUUID();
      const r = await sendWebPushToSubscription({
        subscription: sub,
        payload: { title, body: message, deliveryIdentifier: deliveryId, url },
      });
      if (r.ok) result.acceptedByPushService += 1;
      else if (r.expired) result.expired += 1;
      else result.failed += 1;
      appendLogEntry(store, {
        owner_id: sub.owner_id,
        reminder_id: null,
        schedule_id: null,
        subscription_id: sub.id,
        delivery_identifier: deliveryId,
        idempotency_key: null,
        title,
        message,
        scheduled_time_utc: nowIso,
        delivery_status: r.ok ? 'Sent' : r.expired ? 'Expired' : 'Failed',
        provider_accepted: r.ok,
        http_status: r.httpStatus,
        error_info: r.error ?? null,
        retry_attempt: 0,
      });
    }
    if (also_show_on_dashboard) {
      const { settings } = ensureLocalOverviewDefaults(store, req.owner!.id);
      settings.announcement_text = `${title}: ${message}`.slice(0, 500);
      settings.announcement_enabled = true;
    }
    writeLocalStore(store);
    res.json(result);
  });

  // ------------------------------------------------ Admin: dashboard config
  router.put('/admin/dashboard-settings', requireOwner, requireAdmin, async (req: AuthedRequest, res) => {
    const parsed = dashboardSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid dashboard settings.' });
      return;
    }
    const owner = req.owner!;
    if (getSystemCapabilities().supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const { data: rows, error: selErr } = await admin
        .from('overview_settings')
        .select('id')
        .order('created_at', { ascending: true })
        .limit(1);
      if (selErr) {
        res.status(500).json({ error: selErr.message });
        return;
      }
      const q = rows?.[0]
        ? admin.from('overview_settings').update(parsed.data).eq('id', rows[0].id)
        : admin.from('overview_settings').insert({ owner_id: owner.id, initialized: true, ...parsed.data });
      const { data, error } = await q.select('*').single();
      if (error || !data) {
        res.status(500).json({ error: error?.message || 'Save failed.' });
        return;
      }
      res.json(data);
      return;
    }
    const store = readLocalStore();
    const { settings } = ensureLocalOverviewDefaults(store, owner.id);
    Object.assign(settings, parsed.data, { updated_at: new Date().toISOString() });
    writeLocalStore(store);
    res.json(settings);
  });
}
