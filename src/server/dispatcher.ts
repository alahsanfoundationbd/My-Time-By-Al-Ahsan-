import crypto from 'node:crypto';
import { sendNotification, setVapidDetails } from 'web-push';
import type {
  DeliveryStatus,
  NotificationSubscription,
  Reminder,
  ReminderSchedule,
} from '../types/mytime.js';
import { evaluateMissedRecovery } from '../utils/timezone.js';
import {
  appendLogEntry,
  createNextRecurringReminderLocal,
  createNextSupabaseRecurringReminder,
  getSupabaseAdmin,
  getSystemCapabilities,
  readLocalStore,
  writeLocalStore,
} from './store.js';

export interface DispatchSummary {
  executedAt: string;
  mode: 'supabase' | 'local';
  claimedCount: number;
  sentCount: number;
  failedCount: number;
  expiredCount: number;
  cancelledCount: number;
  recurringGeneratedCount: number;
  details: Array<{
    scheduleId: string;
    reminderTitle: string;
    status: DeliveryStatus;
    error?: string;
  }>;
}

function configureWebPush(): { ok: boolean; error?: string } {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:admin@mytime.local').trim();

  if (!publicKey || !privateKey) {
    return {
      ok: false,
      error:
        'VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY is not configured on the server.',
    };
  }

  try {
    setVapidDetails(subject, publicKey, privateKey);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Invalid VAPID configuration: ${err.message}`
          : 'Invalid VAPID configuration.',
    };
  }
}

export async function sendWebPushToSubscription(params: {
  subscription: Pick<NotificationSubscription, 'id' | 'endpoint' | 'p256dh' | 'auth'>;
  payload: {
    title: string;
    body: string;
    reminderId?: string | null;
    scheduleId?: string | null;
    deliveryIdentifier: string;
    url?: string;
    sound?: string;
  };
}): Promise<{
  ok: boolean;
  expired: boolean;
  httpStatus: number | null;
  error?: string;
}> {
  const vapid = configureWebPush();
  if (!vapid.ok) {
    return {
      ok: false,
      expired: false,
      httpStatus: null,
      error: vapid.error,
    };
  }

  try {
    const result = await sendNotification(
      {
        endpoint: params.subscription.endpoint,
        keys: {
          p256dh: params.subscription.p256dh,
          auth: params.subscription.auth,
        },
      },
      JSON.stringify(params.payload),
      { TTL: 3600 }
    );
    return {
      ok: true,
      expired: false,
      httpStatus: result.statusCode ?? 201,
    };
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode: number }).statusCode)
        : null;
    const message =
      err instanceof Error ? err.message : 'Unknown Web Push delivery error';
    const isExpired = statusCode === 404 || statusCode === 410;
    return {
      ok: false,
      expired: isExpired,
      httpStatus: statusCode,
      error: message,
    };
  }
}

export async function runNotificationDispatcher(options?: {
  ownerIdFilter?: string;
}): Promise<DispatchSummary> {
  const now = new Date();
  const nowIso = now.toISOString();
  const caps = getSystemCapabilities();

  if (caps.supabaseConfigured) {
    return runSupabaseDispatcher(now, nowIso, options?.ownerIdFilter);
  }
  return runLocalDispatcher(now, nowIso, options?.ownerIdFilter);
}

async function runLocalDispatcher(
  now: Date,
  nowIso: string,
  ownerIdFilter?: string
): Promise<DispatchSummary> {
  const store = readLocalStore();
  const summary: DispatchSummary = {
    executedAt: nowIso,
    mode: 'local',
    claimedCount: 0,
    sentCount: 0,
    failedCount: 0,
    expiredCount: 0,
    cancelledCount: 0,
    recurringGeneratedCount: 0,
    details: [],
  };

  // Atomic claim step in local store
  const dueSchedules: ReminderSchedule[] = [];
  for (const sch of store.reminder_schedules) {
    if (ownerIdFilter && sch.owner_id !== ownerIdFilter) continue;
    const isEligible =
      (sch.status === 'Pending' ||
        (sch.status === 'Failed' && sch.retry_count < sch.max_retries)) &&
      new Date(sch.scheduled_at_utc).getTime() <= now.getTime();
    if (!isEligible) continue;

    sch.status = 'Processing';
    sch.claimed_at = nowIso;
    sch.updated_at = nowIso;
    dueSchedules.push(sch);
    if (dueSchedules.length >= 50) break;
  }

  summary.claimedCount = dueSchedules.length;
  // Persist Processing state immediately to prevent overlapping ticks claiming same rows
  writeLocalStore(store);

  for (const sch of dueSchedules) {
    const reminder = store.reminders.find((r) => r.id === sch.reminder_id);
    const settings = store.app_settings.find((s) => s.owner_id === sch.owner_id);

    if (
      !reminder ||
      !reminder.is_enabled ||
      (reminder.status !== 'pending' && reminder.status !== 'snoozed') ||
      (settings && !settings.notifications_enabled)
    ) {
      sch.status = 'Cancelled';
      sch.last_error = 'Reminder disabled, completed, or notifications paused.';
      sch.updated_at = nowIso;
      summary.cancelledCount += 1;
      appendLogEntry(store, {
        owner_id: sch.owner_id,
        reminder_id: sch.reminder_id,
        schedule_id: sch.id,
        subscription_id: null,
        delivery_identifier: sch.delivery_identifier,
        idempotency_key: sch.idempotency_key,
        title: reminder?.title || 'Reminder',
        message: sch.last_error,
        scheduled_time_utc: sch.scheduled_at_utc,
        delivery_status: 'Cancelled',
        provider_accepted: false,
        http_status: null,
        error_info: sch.last_error,
        retry_attempt: sch.retry_count,
      });
      summary.details.push({
        scheduleId: sch.id,
        reminderTitle: reminder?.title || 'Reminder',
        status: 'Cancelled',
        error: sch.last_error,
      });
      continue;
    }

    // Prevent duplicate delivery via idempotency log check
    const alreadySent = store.notification_logs.some(
      (l) =>
        l.idempotency_key === sch.idempotency_key && l.delivery_status === 'Sent'
    );
    if (alreadySent) {
      sch.status = 'Sent';
      sch.sent_at = nowIso;
      sch.updated_at = nowIso;
      continue;
    }

    // Check Missed Reminder Recovery Policy
    const recovery = evaluateMissedRecovery({
      scheduledAtUtc: sch.scheduled_at_utc,
      now,
      policy: reminder.recovery_policy,
      windowMinutes: reminder.recovery_window_minutes,
    });

    if (recovery === 'expire') {
      sch.status = 'Expired';
      sch.last_error = 'Missed reminder exceeded recovery window.';
      sch.updated_at = nowIso;
      summary.expiredCount += 1;
      appendLogEntry(store, {
        owner_id: sch.owner_id,
        reminder_id: reminder.id,
        schedule_id: sch.id,
        subscription_id: null,
        delivery_identifier: sch.delivery_identifier,
        idempotency_key: sch.idempotency_key,
        title: reminder.title,
        message: sch.last_error,
        scheduled_time_utc: sch.scheduled_at_utc,
        delivery_status: 'Expired',
        provider_accepted: false,
        http_status: null,
        error_info: sch.last_error,
        retry_attempt: sch.retry_count,
      });
      summary.details.push({
        scheduleId: sch.id,
        reminderTitle: reminder.title,
        status: 'Expired',
        error: sch.last_error,
      });
      continue;
    }

    if (recovery === 'reschedule' && reminder.repeat_type !== 'none') {
      sch.status = 'Expired';
      sch.last_error = 'Rescheduled to next occurrence by recovery policy.';
      sch.updated_at = nowIso;
      summary.expiredCount += 1;
      const created = createNextRecurringReminderLocal(store, reminder);
      if (created) summary.recurringGeneratedCount += 1;
      continue;
    }

    const activeSubs = store.notification_subscriptions.filter(
      (sub) => sub.owner_id === sch.owner_id && sub.is_active
    );

    if (activeSubs.length === 0) {
      sch.status = 'Failed';
      sch.retry_count += 1;
      sch.last_error = 'No active Push Subscription registered for owner.';
      sch.updated_at = nowIso;
      summary.failedCount += 1;
      appendLogEntry(store, {
        owner_id: sch.owner_id,
        reminder_id: reminder.id,
        schedule_id: sch.id,
        subscription_id: null,
        delivery_identifier: sch.delivery_identifier,
        idempotency_key: sch.idempotency_key,
        title: reminder.title,
        message: reminder.description || `${reminder.due_date} ${reminder.due_time}`,
        scheduled_time_utc: sch.scheduled_at_utc,
        delivery_status: 'Failed',
        provider_accepted: false,
        http_status: null,
        error_info: sch.last_error,
        retry_attempt: sch.retry_count,
      });
      summary.details.push({
        scheduleId: sch.id,
        reminderTitle: reminder.title,
        status: 'Failed',
        error: sch.last_error,
      });
      continue;
    }

    const bodyText =
      sch.offset_minutes > 0
        ? `Upcoming in ${sch.offset_minutes}m · ${reminder.due_time} (${reminder.timezone})`
        : reminder.description || `Due now · ${reminder.due_time} (${reminder.timezone})`;

    let deliveredAny = false;
    let lastErr: string | null = null;
    let lastHttp: number | null = null;

    for (const sub of activeSubs) {
      const res = await sendWebPushToSubscription({
        subscription: sub,
        payload: {
          title: reminder.title,
          body: bodyText,
          reminderId: reminder.id,
          scheduleId: sch.id,
          deliveryIdentifier: sch.delivery_identifier,
          url: '/reminders',
          sound: reminder.sound_preference,
        },
      });

      if (res.ok) {
        deliveredAny = true;
        sub.last_success_at = nowIso;
        sub.updated_at = nowIso;
        appendLogEntry(store, {
          owner_id: sch.owner_id,
          reminder_id: reminder.id,
          schedule_id: sch.id,
          subscription_id: sub.id,
          delivery_identifier: sch.delivery_identifier,
          idempotency_key: sch.idempotency_key,
          title: reminder.title,
          message: bodyText,
          scheduled_time_utc: sch.scheduled_at_utc,
          delivery_status: 'Sent',
          provider_accepted: true,
          http_status: res.httpStatus,
          error_info: null,
          retry_attempt: sch.retry_count,
        });
      } else {
        lastErr = res.error ?? 'Delivery failed';
        lastHttp = res.httpStatus;
        sub.last_failure_at = nowIso;
        sub.failure_reason = lastErr;
        sub.updated_at = nowIso;
        if (res.expired) {
          sub.is_active = false;
        }
        appendLogEntry(store, {
          owner_id: sch.owner_id,
          reminder_id: reminder.id,
          schedule_id: sch.id,
          subscription_id: sub.id,
          delivery_identifier: sch.delivery_identifier,
          idempotency_key: sch.idempotency_key,
          title: reminder.title,
          message: bodyText,
          scheduled_time_utc: sch.scheduled_at_utc,
          delivery_status: res.expired ? 'Expired' : 'Failed',
          provider_accepted: false,
          http_status: res.httpStatus,
          error_info: lastErr,
          retry_attempt: sch.retry_count,
        });
      }
    }

    if (deliveredAny) {
      sch.status = 'Sent';
      sch.sent_at = nowIso;
      sch.last_error = null;
      sch.updated_at = nowIso;
      summary.sentCount += 1;
      summary.details.push({
        scheduleId: sch.id,
        reminderTitle: reminder.title,
        status: 'Sent',
      });

      // If this was the main occurrence (offset 0) for a recurring reminder, pre-generate next occurrence
      if (sch.offset_minutes === 0 && reminder.repeat_type !== 'none') {
        const nextRem = createNextRecurringReminderLocal(store, reminder);
        if (nextRem) summary.recurringGeneratedCount += 1;
      }
    } else {
      sch.status = 'Failed';
      sch.retry_count += 1;
      sch.last_error = lastErr || `Push failed (HTTP ${lastHttp ?? 'N/A'})`;
      sch.updated_at = nowIso;
      summary.failedCount += 1;
      summary.details.push({
        scheduleId: sch.id,
        reminderTitle: reminder.title,
        status: 'Failed',
        error: sch.last_error,
      });
    }
  }

  writeLocalStore(store);
  return summary;
}

async function runSupabaseDispatcher(
  now: Date,
  nowIso: string,
  ownerIdFilter?: string
): Promise<DispatchSummary> {
  const admin = getSupabaseAdmin();
  if (!admin) {
    throw new Error('Supabase admin client unavailable.');
  }

  const summary: DispatchSummary = {
    executedAt: nowIso,
    mode: 'supabase',
    claimedCount: 0,
    sentCount: 0,
    failedCount: 0,
    expiredCount: 0,
    cancelledCount: 0,
    recurringGeneratedCount: 0,
    details: [],
  };

  // Atomic FOR UPDATE SKIP LOCKED claim via Postgres RPC.
  // The RPC claims rows for every user, so a single-owner manual dispatch must
  // NOT use it: doing so would mark other users' due reminders as Processing
  // and delay their delivery. Single-owner runs claim their own rows
  // optimistically with a status guard instead.
  let filtered: ReminderSchedule[] = [];

  if (ownerIdFilter) {
    const staleIso = new Date(now.getTime() - 5 * 60_000).toISOString();
    const { data: candidates, error: candidateError } = await admin
      .from('reminder_schedules')
      .select('*')
      .eq('owner_id', ownerIdFilter)
      .lte('scheduled_at_utc', nowIso)
      .in('status', ['Pending', 'Failed', 'Processing'])
      .order('scheduled_at_utc', { ascending: true })
      .limit(100);

    if (candidateError) {
      throw new Error(`Schedule query failed: ${candidateError.message}`);
    }

    for (const candidate of (candidates || []) as ReminderSchedule[]) {
      const eligible =
        candidate.status === 'Pending' ||
        (candidate.status === 'Failed' &&
          candidate.retry_count < candidate.max_retries) ||
        (candidate.status === 'Processing' &&
          Boolean(candidate.claimed_at) &&
          new Date(candidate.claimed_at as string).toISOString() < staleIso);
      if (!eligible) continue;

      const { data: claimed } = await admin
        .from('reminder_schedules')
        .update({ status: 'Processing', claimed_at: nowIso, updated_at: nowIso })
        .eq('id', candidate.id)
        .eq('status', candidate.status)
        .select('*')
        .maybeSingle();

      if (claimed) filtered.push(claimed as ReminderSchedule);
      if (filtered.length >= 50) break;
    }
  } else {
    const { data: claimedRows, error: claimError } = await admin.rpc(
      'claim_due_notifications',
      { p_now: nowIso, p_limit: 50 }
    );
    if (claimError) {
      throw new Error(`Atomic claim RPC failed: ${claimError.message}`);
    }
    filtered = (claimedRows || []) as ReminderSchedule[];
  }

  summary.claimedCount = filtered.length;

  for (const sch of filtered) {
    const { data: reminderData } = await admin
      .from('reminders')
      .select('*')
      .eq('id', sch.reminder_id)
      .maybeSingle();
    const reminder = reminderData as Reminder | null;

    const { data: settingsData } = await admin
      .from('app_settings')
      .select('*')
      .eq('owner_id', sch.owner_id)
      .maybeSingle();

    if (
      !reminder ||
      !reminder.is_enabled ||
      (reminder.status !== 'pending' && reminder.status !== 'snoozed') ||
      (settingsData && settingsData.notifications_enabled === false)
    ) {
      await admin
        .from('reminder_schedules')
        .update({
          status: 'Cancelled',
          last_error: 'Reminder inactive or notifications paused.',
        })
        .eq('id', sch.id);
      summary.cancelledCount += 1;
      continue;
    }

    // Prevent duplicate delivery via idempotency log check
    const { data: existingSent } = await admin
      .from('notification_logs')
      .select('id')
      .eq('idempotency_key', sch.idempotency_key)
      .eq('delivery_status', 'Sent')
      .limit(1);

    if (existingSent && existingSent.length > 0) {
      await admin
        .from('reminder_schedules')
        .update({ status: 'Sent', sent_at: nowIso, last_error: null })
        .eq('id', sch.id);
      continue;
    }

    const recovery = evaluateMissedRecovery({
      scheduledAtUtc: sch.scheduled_at_utc,
      now,
      policy: reminder.recovery_policy,
      windowMinutes: reminder.recovery_window_minutes,
    });

    if (recovery === 'expire') {
      await admin
        .from('reminder_schedules')
        .update({
          status: 'Expired',
          last_error: 'Missed reminder exceeded recovery window.',
        })
        .eq('id', sch.id);
      await admin.from('notification_logs').insert({
        owner_id: sch.owner_id,
        reminder_id: reminder.id,
        schedule_id: sch.id,
        delivery_identifier: sch.delivery_identifier,
        idempotency_key: sch.idempotency_key,
        title: reminder.title,
        message: 'Missed reminder exceeded recovery window.',
        scheduled_time_utc: sch.scheduled_at_utc,
        delivery_status: 'Expired',
        provider_accepted: false,
        error_info: 'Missed reminder exceeded recovery window.',
        retry_attempt: sch.retry_count,
      });
      summary.expiredCount += 1;
      continue;
    }

    if (recovery === 'reschedule' && reminder.repeat_type !== 'none') {
      await admin
        .from('reminder_schedules')
        .update({
          status: 'Expired',
          last_error: 'Rescheduled to next occurrence by recovery policy.',
        })
        .eq('id', sch.id);
      summary.expiredCount += 1;
      const created = await createNextSupabaseRecurringReminder(admin, reminder);
      if (created) summary.recurringGeneratedCount += 1;
      continue;
    }

    const { data: subsData } = await admin
      .from('notification_subscriptions')
      .select('*')
      .eq('owner_id', sch.owner_id)
      .eq('is_active', true);

    const activeSubs = (subsData || []) as NotificationSubscription[];
    if (activeSubs.length === 0) {
      const msg = 'No active Push Subscription registered for owner.';
      await admin
        .from('reminder_schedules')
        .update({
          status: 'Failed',
          retry_count: sch.retry_count + 1,
          last_error: msg,
        })
        .eq('id', sch.id);
      await admin.from('notification_logs').insert({
        owner_id: sch.owner_id,
        reminder_id: reminder.id,
        schedule_id: sch.id,
        delivery_identifier: sch.delivery_identifier,
        idempotency_key: sch.idempotency_key,
        title: reminder.title,
        message: msg,
        scheduled_time_utc: sch.scheduled_at_utc,
        delivery_status: 'Failed',
        provider_accepted: false,
        error_info: msg,
        retry_attempt: sch.retry_count + 1,
      });
      summary.failedCount += 1;
      continue;
    }

    const bodyText =
      sch.offset_minutes > 0
        ? `Upcoming in ${sch.offset_minutes}m · ${reminder.due_time} (${reminder.timezone})`
        : reminder.description || `Due now · ${reminder.due_time} (${reminder.timezone})`;

    let deliveredAny = false;
    let lastError = '';

    for (const sub of activeSubs) {
      const res = await sendWebPushToSubscription({
        subscription: sub,
        payload: {
          title: reminder.title,
          body: bodyText,
          reminderId: reminder.id,
          scheduleId: sch.id,
          deliveryIdentifier: sch.delivery_identifier,
          url: '/reminders',
          sound: reminder.sound_preference,
        },
      });

      if (res.ok) {
        deliveredAny = true;
        await admin
          .from('notification_subscriptions')
          .update({ last_success_at: nowIso })
          .eq('id', sub.id);
        await admin.from('notification_logs').insert({
          owner_id: sch.owner_id,
          reminder_id: reminder.id,
          schedule_id: sch.id,
          subscription_id: sub.id,
          delivery_identifier: sch.delivery_identifier,
          idempotency_key: sch.idempotency_key,
          title: reminder.title,
          message: bodyText,
          scheduled_time_utc: sch.scheduled_at_utc,
          delivery_status: 'Sent',
          provider_accepted: true,
          http_status: res.httpStatus,
          retry_attempt: sch.retry_count,
        });
      } else {
        lastError = res.error ?? 'Push failed';
        await admin
          .from('notification_subscriptions')
          .update({
            last_failure_at: nowIso,
            failure_reason: lastError,
            is_active: res.expired ? false : sub.is_active,
          })
          .eq('id', sub.id);
        await admin.from('notification_logs').insert({
          owner_id: sch.owner_id,
          reminder_id: reminder.id,
          schedule_id: sch.id,
          subscription_id: sub.id,
          delivery_identifier: sch.delivery_identifier,
          idempotency_key: sch.idempotency_key,
          title: reminder.title,
          message: bodyText,
          scheduled_time_utc: sch.scheduled_at_utc,
          delivery_status: res.expired ? 'Expired' : 'Failed',
          provider_accepted: false,
          http_status: res.httpStatus,
          error_info: lastError,
          retry_attempt: sch.retry_count,
        });
      }
    }

    if (deliveredAny) {
      await admin
        .from('reminder_schedules')
        .update({ status: 'Sent', sent_at: nowIso, last_error: null })
        .eq('id', sch.id);
      summary.sentCount += 1;
      summary.details.push({
        scheduleId: sch.id,
        reminderTitle: reminder.title,
        status: 'Sent',
      });

      if (sch.offset_minutes === 0 && reminder.repeat_type !== 'none') {
        const nextRem = await createNextSupabaseRecurringReminder(admin, reminder);
        if (nextRem) summary.recurringGeneratedCount += 1;
      }
    } else {
      await admin
        .from('reminder_schedules')
        .update({
          status: 'Failed',
          retry_count: sch.retry_count + 1,
          last_error: lastError,
        })
        .eq('id', sch.id);
      summary.failedCount += 1;
      summary.details.push({
        scheduleId: sch.id,
        reminderTitle: reminder.title,
        status: 'Failed',
        error: lastError,
      });
    }
  }

  return summary;
}

export function verifyCronAuthorization(authHeader?: string): boolean {
  const secret = process.env.CRON_SECRET || '';
  if (!secret || !authHeader) return false;
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(authHeader);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
