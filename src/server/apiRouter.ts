import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type {
  AppSettings,
  Habit,
  NotificationDiagnostics,
  NotificationLog,
  NotificationSubscription,
  OverviewSlide,
  PrayerName,
  PrayerSettings,
  Profile,
  Reminder,
  SchedulerStatus,
  Task,
} from '../types/mytime.js';
import { validateBackupJson, buildBackupPayload } from '../utils/backup.js';
import {
  addDaysToDateString,
  getTodayDateInTimezone,
  isValidTimeZone,
  localDateTimeToUtcIso,
} from '../utils/timezone.js';
import {
  runNotificationDispatcher,
  sendWebPushToSubscription,
  verifyCronAuthorization,
} from './dispatcher.js';
import {
  appendLogEntry,
  buildPrayerReminderSchedules,
  createNextRecurringReminderLocal,
  createNextSupabaseRecurringReminder,
  ensureLocalOverviewDefaults,
  ensureSupabaseOverviewDefaults,
  ensureSupabaseOwnerProfile,
  getSupabaseAdmin,
  getSupabasePublicClient,
  getSupabaseScopedClient,
  getSystemCapabilities,
  hashPassword,
  isSafeSlideImageUrl,
  isSchemaOrPermissionError,
  readLocalStore,
  regenerateSchedulesForReminder,
  seedOwnerDefaultsInStore,
  seedUserDefaultsInStore,
  signSessionToken,
  SupabaseSchemaMissingError,
  syncPrayerLogsForDate,
  syncSupabasePrayerSchedulesAndLogs,
  syncSupabaseReminderSchedules,
  verifyPassword,
  verifySessionToken,
  writeLocalStore,
} from './store.js';

interface AuthedRequest extends Request {
  owner?: {
    id: string;
    email: string;
    userMetadata?: Record<string, unknown> | null;
  };
  userToken?: string;
}

function getDbClient(req: AuthedRequest) {
  return getSupabaseScopedClient(req.userToken) || getSupabaseAdmin()!;
}

// In-memory rate limiter for auth endpoints
const authAttempts = new Map<string, { count: number; resetAt: number }>();
function checkAuthRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(ip, { count: 1, resetAt: now + 15 * 60_000 });
    return true;
  }
  if (entry.count >= 15) return false;
  entry.count += 1;
  return true;
}

async function requireOwner(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = bearerMatch ? bearerMatch[1].trim() : '';
  if (!token || token === 'null' || token === 'undefined') {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const caps = getSystemCapabilities();
  if (caps.supabaseConfigured) {
    const admin = getSupabaseAdmin();
    if (!admin) {
      res.status(503).json({ error: 'Supabase service client unavailable.' });
      return;
    }

    let user: { id: string; email?: string; user_metadata?: Record<string, unknown> } | null = null;
    let authErrorMessage: string | null = null;
    try {
      const { data, error } = await admin.auth.getUser(token);
      if (error || !data.user) {
        authErrorMessage = error?.message || 'Session user not found';
      } else {
        user = {
          id: data.user.id,
          email: data.user.email,
          user_metadata: data.user.user_metadata,
        };
      }
    } catch (err) {
      console.error('[MyTime Auth] Supabase user verification failed:', {
        path: req.path,
        message: err instanceof Error ? err.message : 'Unknown auth check error',
      });
      res.status(503).json({ error: 'Authentication verification service unavailable.' });
      return;
    }

    if (!user) {
      console.warn('[MyTime Auth] Rejected Bearer session', {
        path: req.path,
        reason: authErrorMessage || 'Invalid or expired token',
      });
      res.status(401).json({ error: 'Invalid or expired session.' });
      return;
    }

    req.owner = {
      id: user.id,
      email: user.email || 'user@mytime',
      userMetadata: user.user_metadata || null,
    };
    req.userToken = token;
    next();
    return;
  }

  const verified = verifySessionToken(token);
  if (!verified) {
    console.warn('[MyTime Auth] Rejected local session token', {
      path: req.path,
    });
    res.status(401).json({ error: 'Invalid or expired session.' });
    return;
  }
  req.owner = { id: verified.ownerId, email: verified.email };
  next();
}

const reminderInputSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(2000).optional().default(''),
  category_name: z.string().trim().min(1).max(100).optional().default('General'),
  priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  due_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  timezone: z.string().min(1).optional().default('Asia/Dhaka'),
  repeat_type: z
    .enum(['none', 'daily', 'weekly', 'monthly', 'yearly', 'custom'])
    .optional()
    .default('none'),
  repeat_interval: z.number().int().min(1).max(365).optional().default(1),
  repeat_unit: z
    .enum(['days', 'weeks', 'months', 'years'])
    .optional()
    .default('days'),
  repeat_weekdays: z
    .array(z.number().int().min(0).max(6))
    .optional()
    .default([]),
  advance_minutes: z
    .array(z.number().int().min(0).max(43200))
    .min(1)
    .optional()
    .default([0]),
  sound_preference: z
    .enum(['default', 'chime', 'bell', 'silent'])
    .optional()
    .default('default'),
  is_enabled: z.boolean().optional().default(true),
  recovery_policy: z
    .enum(['send_within_window', 'skip_if_stale', 'reschedule_next'])
    .optional()
    .default('skip_if_stale'),
  recovery_window_minutes: z.number().int().min(5).max(10080).optional().default(120),
});

const pushSubscriptionSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(10),
    auth: z.string().min(6),
  }),
  device_label: z.string().max(120).optional().default('Browser Device'),
});

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use(express.json({ limit: '4mb' }));

  // Basic security headers on API responses
  router.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // 1. Health Check
  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      capabilities: getSystemCapabilities(),
    });
  });

  // 2. Auth Status & Multi-User Capabilities Check
  router.get('/auth/status', (_req, res) => {
    const caps = getSystemCapabilities();
    const store = readLocalStore();
    const envOwnerConfigured = Boolean(
      process.env.OWNER_EMAIL && process.env.OWNER_PASSWORD
    );
    res.json({
      ...caps,
      multiUser: true,
      githubOAuthSupported: Boolean(caps.supabaseConfigured),
      ownerClaimed: Boolean(store.ownerAuth || (store.users && store.users.length > 0)),
      envOwnerConfigured,
    });
  });

  // 3. One-Time Owner Claim (Local / Preview mode only when no env passcode or owner exists)
  router.post('/auth/claim', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Too many attempts. Please wait 15 minutes.' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      res.status(403).json({
        error: 'Supabase Auth is active. Manage the Owner account in Supabase Dashboard.',
      });
      return;
    }
    if (process.env.OWNER_EMAIL && process.env.OWNER_PASSWORD) {
      res.status(403).json({
        error: 'Owner credentials are managed by environment secrets.',
      });
      return;
    }

    const schema = z.object({
      email: z.string().trim().email(),
      password: z.string().min(8).max(128),
      full_name: z.string().trim().min(1).max(120),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Provide a valid email, full name, and password (min 8 characters).',
      });
      return;
    }

    const store = readLocalStore();
    if (store.ownerAuth) {
      res.status(409).json({
        error: 'Owner account is already claimed. Public registration is disabled.',
      });
      return;
    }

    const ownerId = crypto.randomUUID();
    const email = parsed.data.email.toLowerCase();
    store.ownerAuth = {
      id: ownerId,
      email,
      passwordHash: hashPassword(parsed.data.password),
    };
    seedOwnerDefaultsInStore(store, ownerId, email, parsed.data.full_name);
    writeLocalStore(store);

    const token = signSessionToken({
      ownerId,
      email,
      exp: Date.now() + 7 * 24 * 60 * 60_000,
    });
    const profile = store.profiles.find((p) => p.id === ownerId);
    res.status(201).json({ token, profile });
  });

  // 3. User Registration (Email/Password)
  router.post('/auth/register', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Too many registration attempts. Please wait 15 minutes.' });
      return;
    }

    const schema = z.object({
      email: z.string().trim().email(),
      password: z.string().min(8).max(128),
      full_name: z.string().trim().min(1).max(120),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Provide a valid email, full name, and password (min 8 characters).',
      });
      return;
    }

    const { email, password, full_name } = parsed.data;
    const cleanEmail = email.toLowerCase();
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const pubClient = getSupabasePublicClient();
      if (!pubClient) {
        res.status(503).json({ error: 'Supabase client unavailable.' });
        return;
      }

      const { data, error } = await pubClient.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: { full_name },
        },
      });

      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }

      if (data.session?.access_token) {
        res.status(201).json({
          token: data.session.access_token,
          refreshToken: data.session.refresh_token,
          profile: null,
          user: data.user,
        });
        return;
      }

      res.status(200).json({
        requiresConfirmation: true,
        message: 'Account created! Please check your email for the verification link.',
        user: data.user,
      });
      return;
    }

    // Local / Preview storage mode registration
    const store = readLocalStore();
    if (!store.users) store.users = [];
    if (store.users.some((u) => u.email === cleanEmail) || store.ownerAuth?.email === cleanEmail) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const userId = crypto.randomUUID();
    const isFirstLocalUser = !store.ownerAuth && store.users.length === 0;
    const assignedRole: 'owner' | 'user' = isFirstLocalUser ? 'owner' : 'user';
    store.users.push({
      id: userId,
      email: cleanEmail,
      fullName: full_name,
      passwordHash: hashPassword(password),
      role: assignedRole,
    });
    seedUserDefaultsInStore(store, userId, cleanEmail, full_name, assignedRole);
    writeLocalStore(store);

    const token = signSessionToken({
      ownerId: userId,
      email: cleanEmail,
      exp: Date.now() + 7 * 24 * 60 * 60_000,
    });
    const profile = store.profiles.find((p) => p.id === userId);
    res.status(201).json({ token, profile });
  });

  // 4. User Login (Supabase Auth or Local / Preview mode)
  router.post('/auth/login', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Too many login attempts. Try again later.' });
      return;
    }

    const schema = z.object({
      email: z.string().trim().email(),
      password: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and password are required.' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const password = parsed.data.password;
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const pubClient = getSupabasePublicClient();
      if (!pubClient) {
        res.status(503).json({ error: 'Supabase client unavailable.' });
        return;
      }

      const { data, error } = await pubClient.auth.signInWithPassword({
        email,
        password,
      });

      if (!error && data.session?.access_token) {
        res.json({
          token: data.session.access_token,
          refreshToken: data.session.refresh_token,
          profile: null,
        });
        return;
      }

      res.status(401).json({
        error: error?.message || 'Invalid email or password.',
      });
      return;
    }

    const store = readLocalStore();
    const localUser = (store.users || []).find((u) => u.email === email);
    if (localUser && verifyPassword(password, localUser.passwordHash)) {
      seedUserDefaultsInStore(
        store,
        localUser.id,
        localUser.email,
        localUser.fullName,
        localUser.role
      );
      writeLocalStore(store);
      const token = signSessionToken({
        ownerId: localUser.id,
        email: localUser.email,
        exp: Date.now() + 7 * 24 * 60 * 60_000,
      });
      const profile = store.profiles.find((p) => p.id === localUser.id);
      res.json({ token, profile });
      return;
    }

    const envEmail = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
    const envPass = process.env.OWNER_PASSWORD || '';
    if (envEmail && envPass) {
      const emailOk = email === envEmail;
      const a = Buffer.from(password);
      const b = Buffer.from(envPass);
      const passOk = a.length === b.length && crypto.timingSafeEqual(a, b);
      if (emailOk && passOk) {
        const ownerId =
          store.ownerAuth?.id ||
          crypto.createHash('sha256').update(envEmail).digest('hex').slice(0, 36);
        seedOwnerDefaultsInStore(store, ownerId, envEmail, 'MyTime Owner');
        writeLocalStore(store);
        const token = signSessionToken({
          ownerId,
          email: envEmail,
          exp: Date.now() + 7 * 24 * 60 * 60_000,
        });
        const profile = store.profiles.find((p) => p.id === ownerId);
        res.json({ token, profile });
        return;
      }
    }

    const ownerAuth = store.ownerAuth;
    if (
      ownerAuth &&
      ownerAuth.email === email &&
      verifyPassword(password, ownerAuth.passwordHash)
    ) {
      const token = signSessionToken({
        ownerId: ownerAuth.id,
        email: ownerAuth.email,
        exp: Date.now() + 7 * 24 * 60 * 60_000,
      });
      const profile = store.profiles.find((p) => p.id === ownerAuth.id);
      res.json({ token, profile });
      return;
    }

    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  });

  router.post('/auth/logout', (_req, res) => {
    res.json({ ok: true });
  });

  // 5. Cron Dispatch Endpoint (Secured by CRON_SECRET)
  const handleCronDispatch = async (req: Request, res: Response) => {
    if (!process.env.CRON_SECRET) {
      res.status(503).json({
        error: 'CRON_SECRET is not configured on the server.',
      });
      return;
    }
    if (!verifyCronAuthorization(req.headers.authorization)) {
      res.status(401).json({ error: 'Unauthorized cron invocation.' });
      return;
    }

    try {
      const summary = await runNotificationDispatcher();
      res.json(summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Dispatcher failure.',
      });
    }
  };
  router.get('/cron/dispatch', handleCronDispatch);
  router.post('/cron/dispatch', handleCronDispatch);

  // 6. Dashboard Aggregate (Protected)
  router.get('/dashboard', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      try {
        const profile = await ensureSupabaseOwnerProfile(
          client,
          owner.id,
          owner.email,
          owner.userMetadata
        );
        const tz = profile.timezone || 'Asia/Dhaka';
        const today = getTodayDateInTimezone(tz);
        const thirtyDaysAgo = addDaysToDateString(today, -30);
        const canManage = profile.role === 'owner';

        const [
          { data: reminders, error: remErr },
          { data: schedules, error: schedErr },
          { data: categories, error: catErr },
          { data: prayerSettings, error: psErr },
          { data: prayerTimes, error: ptErr },
          { data: habits, error: habErr },
          { data: habitLogs, error: hlErr },
          { data: subscriptions, error: subErr },
          { data: logs, error: logErr },
          { data: appSettings, error: asErr },
          { data: tasks, error: taskErr },
          overviewData,
        ] = await Promise.all([
          client
            .from('reminders')
            .select('*')
            .eq('owner_id', owner.id)
            .order('due_at_utc', { ascending: true }),
          client
            .from('reminder_schedules')
            .select('*')
            .eq('owner_id', owner.id)
            .order('scheduled_at_utc', { ascending: true }),
          client.from('categories').select('*').eq('owner_id', owner.id),
          client
            .from('prayer_settings')
            .select('*')
            .eq('owner_id', owner.id)
            .maybeSingle(),
          client
            .from('prayer_times')
            .select('*')
            .eq('owner_id', owner.id)
            .order('prayer_date', { ascending: false })
            .limit(90),
          client.from('habits').select('*').eq('owner_id', owner.id),
          client
            .from('habit_logs')
            .select('*')
            .eq('owner_id', owner.id)
            .gte('log_date', thirtyDaysAgo),
          client
            .from('notification_subscriptions')
            .select('*')
            .eq('owner_id', owner.id),
          client
            .from('notification_logs')
            .select('*')
            .eq('owner_id', owner.id)
            .order('created_at', { ascending: false })
            .limit(100),
          client
            .from('app_settings')
            .select('*')
            .eq('owner_id', owner.id)
            .maybeSingle(),
          client
            .from('tasks')
            .select('*')
            .eq('owner_id', owner.id)
            .order('completed', { ascending: true })
            .order('due_date', { ascending: true }),
          ensureSupabaseOverviewDefaults(client, owner.id, canManage),
        ]);

        const firstErr =
          remErr ||
          schedErr ||
          catErr ||
          psErr ||
          ptErr ||
          habErr ||
          hlErr ||
          subErr ||
          logErr ||
          asErr;
        if (taskErr) {
          // Tasks are an additive module: never block the dashboard when the
          // tasks table has not been migrated yet.
          console.warn('[MyTime Dashboard] Tasks query failed:', taskErr.message);
        }
        if (firstErr) {
          if (isSchemaOrPermissionError(firstErr)) {
            throw new SupabaseSchemaMissingError(
              `Database query error: "${firstErr.message}". Run supabase/migrations/004_fix_permissions.sql and 005_overview_and_notification_fixes.sql in your Supabase SQL Editor.`
            );
          }
          console.warn('[MyTime Dashboard] Subquery error:', firstErr.message);
        }

        const resolvedAppSettings = appSettings || {
          id: owner.id,
          owner_id: owner.id,
          notifications_enabled: true,
          sound_enabled: true,
          default_sound: 'default',
          default_advance_minutes: 10,
          default_priority: 'medium',
          timezone: tz,
          language: profile.language || 'bn',
          created_at: profile.created_at,
          updated_at: profile.updated_at,
        };

        res.json({
          profile,
          appSettings: resolvedAppSettings,
          reminders: reminders || [],
          schedules: schedules || [],
          categories: categories || [],
          prayerSettings,
          prayerLogs: prayerTimes || [],
          habits: habits || [],
          habitLogs: habitLogs || [],
          subscriptions: subscriptions || [],
          notificationLogs: logs || [],
          tasks: (tasks || []) as Task[],
          capabilities: caps,
          todayInTimezone: today,
          overview: {
            publishedSlides: overviewData.publishedSlides,
            allSlides: canManage ? overviewData.allSlides : [],
            settings: overviewData.settings,
            canManage,
          },
        });
        return;
      } catch (err) {
        if (err instanceof SupabaseSchemaMissingError) {
          res.status(503).json({
            error: err.message,
            code: err.code,
          });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Database load error.',
        });
        return;
      }
    }

    const store = readLocalStore();
    const existingProfile = store.profiles.find((p) => p.id === owner.id);
    if (!existingProfile) {
      const hasOwner = store.profiles.some((p) => p.role === 'owner');
      seedUserDefaultsInStore(
        store,
        owner.id,
        owner.email,
        'MyTime Owner',
        hasOwner ? 'user' : 'owner'
      );
    }
    const profile = store.profiles.find((p) => p.id === owner.id)!;
    const appSettings = store.app_settings.find((s) => s.owner_id === owner.id)!;
    const prayerSettings = store.prayer_settings.find(
      (p) => p.owner_id === owner.id
    )!;
    const tz = appSettings.timezone || profile.timezone || 'Asia/Dhaka';
    const today = getTodayDateInTimezone(tz);
    syncPrayerLogsForDate(store, owner.id, today, prayerSettings);
    const canManage =
      profile.role === 'owner' ||
      store.ownerAuth?.id === owner.id ||
      store.profiles.length <= 1;
    const overviewData = ensureLocalOverviewDefaults(store, owner.id);
    writeLocalStore(store);

    res.json({
      profile,
      appSettings,
      reminders: store.reminders
        .filter((r) => r.owner_id === owner.id)
        .sort((a, b) => a.due_at_utc.localeCompare(b.due_at_utc)),
      schedules: store.reminder_schedules.filter((s) => s.owner_id === owner.id),
      categories: store.categories.filter((c) => c.owner_id === owner.id),
      prayerSettings,
      prayerLogs: store.prayer_times
        .filter((pt) => pt.owner_id === owner.id)
        .sort((a, b) => b.prayer_date.localeCompare(a.prayer_date)),
      habits: store.habits.filter((h) => h.owner_id === owner.id),
      habitLogs: store.habit_logs.filter((hl) => hl.owner_id === owner.id),
      subscriptions: store.notification_subscriptions.filter(
        (s) => s.owner_id === owner.id
      ),
      notificationLogs: store.notification_logs.filter(
        (l) => l.owner_id === owner.id
      ),
      tasks: (store.tasks || []).filter((t) => t.owner_id === owner.id),
      capabilities: caps,
      todayInTimezone: today,
      overview: {
        publishedSlides: overviewData.publishedSlides,
        allSlides: canManage ? overviewData.allSlides : [],
        settings: overviewData.settings,
        canManage,
      },
    });
  });

  // 7. Profile & Settings
  router.patch('/me', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const schema = z.object({
      full_name: z.string().trim().min(1).max(120).optional(),
      timezone: z.string().refine(isValidTimeZone, 'Invalid timezone').optional(),
      language: z.enum(['bn', 'en']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile data' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const admin = getDbClient(req);
      const { data, error } = await admin
        .from('profiles')
        .update(parsed.data)
        .eq('id', owner.id)
        .select('*')
        .single();
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.json(data);
      return;
    }

    const store = readLocalStore();
    const prof = store.profiles.find((p) => p.id === owner.id);
    if (!prof) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    Object.assign(prof, parsed.data, { updated_at: new Date().toISOString() });
    const appSet = store.app_settings.find((s) => s.owner_id === owner.id);
    if (appSet) {
      if (parsed.data.timezone) appSet.timezone = parsed.data.timezone;
      if (parsed.data.language) appSet.language = parsed.data.language;
      appSet.updated_at = new Date().toISOString();
    }
    writeLocalStore(store);
    res.json(prof);
  });

  router.put('/settings', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const schema = z.object({
      notifications_enabled: z.boolean().optional(),
      sound_enabled: z.boolean().optional(),
      default_sound: z.enum(['default', 'chime', 'bell', 'silent']).optional(),
      default_advance_minutes: z.number().int().min(0).max(1440).optional(),
      default_priority: z.enum(['low', 'medium', 'high']).optional(),
      timezone: z.string().refine(isValidTimeZone, 'Invalid timezone').optional(),
      language: z.enum(['bn', 'en']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const { data, error } = await admin
        .from('app_settings')
        .update(parsed.data)
        .eq('owner_id', owner.id)
        .select('*')
        .single();
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      if (parsed.data.timezone || parsed.data.language) {
        await admin
          .from('profiles')
          .update({
            ...(parsed.data.timezone ? { timezone: parsed.data.timezone } : {}),
            ...(parsed.data.language ? { language: parsed.data.language } : {}),
          })
          .eq('id', owner.id);
      }
      res.json(data);
      return;
    }

    const store = readLocalStore();
    const appSet = store.app_settings.find((s) => s.owner_id === owner.id);
    if (!appSet) {
      res.status(404).json({ error: 'Settings not found.' });
      return;
    }
    Object.assign(appSet, parsed.data, { updated_at: new Date().toISOString() });
    const prof = store.profiles.find((p) => p.id === owner.id);
    if (prof) {
      if (parsed.data.timezone) prof.timezone = parsed.data.timezone;
      if (parsed.data.language) prof.language = parsed.data.language;
      prof.updated_at = new Date().toISOString();
    }
    writeLocalStore(store);
    res.json(appSet);
  });

  // 8. Reminders CRUD + Complete + Snooze
  router.post('/reminders', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const parsed = reminderInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reminder' });
      return;
    }
    const input = parsed.data;

    let dueAtUtc: string;
    try {
      dueAtUtc = localDateTimeToUtcIso(input.due_date, input.due_time, input.timezone);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid date or time.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { data: created, error } = await client
        .from('reminders')
        .insert({
          owner_id: owner.id,
          ...input,
          due_time: input.due_time.slice(0, 5),
          due_at_utc: dueAtUtc,
          status: 'pending',
        })
        .select('*')
        .single();
      if (error || !created) {
        res.status(500).json({ error: error?.message || 'Create failed' });
        return;
      }
      await syncSupabaseReminderSchedules(client, created as Reminder);
      res.status(201).json(created);
      return;
    }

    const store = readLocalStore();
    const newReminder: Reminder = {
      id: crypto.randomUUID(),
      owner_id: owner.id,
      category_id: null,
      title: input.title,
      description: input.description,
      category_name: input.category_name,
      priority: input.priority,
      due_date: input.due_date,
      due_time: input.due_time.slice(0, 5),
      timezone: input.timezone,
      due_at_utc: dueAtUtc,
      repeat_type: input.repeat_type,
      repeat_interval: input.repeat_interval,
      repeat_unit: input.repeat_unit,
      repeat_weekdays: input.repeat_weekdays,
      advance_minutes: input.advance_minutes,
      sound_preference: input.sound_preference,
      is_enabled: input.is_enabled,
      status: 'pending',
      snoozed_until_utc: null,
      completed_at: null,
      recovery_policy: input.recovery_policy,
      recovery_window_minutes: input.recovery_window_minutes,
      created_at: nowIso,
      updated_at: nowIso,
    };
    store.reminders.push(newReminder);
    regenerateSchedulesForReminder(store, newReminder);
    writeLocalStore(store);
    res.status(201).json(newReminder);
  });

  router.patch('/reminders/:id', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const partialSchema = reminderInputSchema.partial().extend({
      status: z.enum(['pending', 'completed', 'snoozed', 'cancelled']).optional(),
    });
    const parsed = partialSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { data: existing } = await client
        .from('reminders')
        .select('*')
        .eq('id', id)
        .eq('owner_id', owner.id)
        .maybeSingle();
      if (!existing) {
        res.status(404).json({ error: 'Reminder not found.' });
        return;
      }
      const nextDate = parsed.data.due_date || existing.due_date;
      const nextTime = (parsed.data.due_time || existing.due_time).slice(0, 5);
      const nextTz = parsed.data.timezone || existing.timezone;
      if (!isValidTimeZone(nextTz)) {
        res.status(400).json({ error: 'Invalid timezone.' });
        return;
      }
      let dueAtUtc = existing.due_at_utc;
      try {
        dueAtUtc = localDateTimeToUtcIso(nextDate, nextTime, nextTz);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid date or time.',
        });
        return;
      }

      const { data: updated, error } = await client
        .from('reminders')
        .update({
          ...parsed.data,
          due_date: nextDate,
          due_time: nextTime,
          timezone: nextTz,
          due_at_utc: dueAtUtc,
        })
        .eq('id', id)
        .eq('owner_id', owner.id)
        .select('*')
        .single();
      if (error || !updated) {
        res.status(500).json({ error: error?.message || 'Update failed' });
        return;
      }
      await syncSupabaseReminderSchedules(client, updated as Reminder);
      res.json(updated);
      return;
    }

    const store = readLocalStore();
    const existing = store.reminders.find(
      (r) => r.id === id && r.owner_id === owner.id
    );
    if (!existing) {
      res.status(404).json({ error: 'Reminder not found.' });
      return;
    }

    const nextDate = parsed.data.due_date || existing.due_date;
    const nextTime = (parsed.data.due_time || existing.due_time).slice(0, 5);
    const nextTz = parsed.data.timezone || existing.timezone;
    let dueAtUtc = existing.due_at_utc;
    try {
      dueAtUtc = localDateTimeToUtcIso(nextDate, nextTime, nextTz);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid date/time' });
      return;
    }

    Object.assign(existing, parsed.data, {
      due_date: nextDate,
      due_time: nextTime,
      timezone: nextTz,
      due_at_utc: dueAtUtc,
      updated_at: new Date().toISOString(),
    });
    regenerateSchedulesForReminder(store, existing);
    writeLocalStore(store);
    res.json(existing);
  });

  router.delete('/reminders/:id', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const { error } = await admin
        .from('reminders')
        .delete()
        .eq('id', id)
        .eq('owner_id', owner.id);
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.json({ deleted: true });
      return;
    }

    const store = readLocalStore();
    const before = store.reminders.length;
    store.reminders = store.reminders.filter(
      (r) => !(r.id === id && r.owner_id === owner.id)
    );
    store.reminder_schedules = store.reminder_schedules.filter(
      (s) => s.reminder_id !== id
    );
    if (store.reminders.length === before) {
      res.status(404).json({ error: 'Reminder not found.' });
      return;
    }
    writeLocalStore(store);
    res.json({ deleted: true });
  });

  router.post('/reminders/:id/complete', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const nowIso = new Date().toISOString();
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { data: existing } = await client
        .from('reminders')
        .select('*')
        .eq('id', id)
        .eq('owner_id', owner.id)
        .maybeSingle();
      if (!existing) {
        res.status(404).json({ error: 'Reminder not found.' });
        return;
      }
      const { data: completed, error } = await client
        .from('reminders')
        .update({ status: 'completed', completed_at: nowIso })
        .eq('id', id)
        .eq('owner_id', owner.id)
        .select('*')
        .single();
      if (error || !completed) {
        res.status(500).json({ error: error?.message || 'Complete failed' });
        return;
      }
      await client
        .from('reminder_schedules')
        .update({ status: 'Cancelled' })
        .eq('reminder_id', id)
        .in('status', ['Pending', 'Failed']);
      const nextOccurrence = await createNextSupabaseRecurringReminder(
        client,
        completed as Reminder
      );
      res.json({ completed, nextOccurrence });
      return;
    }

    const store = readLocalStore();
    const rem = store.reminders.find((r) => r.id === id && r.owner_id === owner.id);
    if (!rem) {
      res.status(404).json({ error: 'Reminder not found.' });
      return;
    }
    rem.status = 'completed';
    rem.completed_at = nowIso;
    rem.updated_at = nowIso;
    regenerateSchedulesForReminder(store, rem);
    const nextOccurrence = createNextRecurringReminderLocal(store, rem);
    writeLocalStore(store);
    res.json({ completed: rem, nextOccurrence });
  });

  router.post('/reminders/:id/snooze', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const parsed = z
      .object({ minutes: z.number().int().min(1).max(1440).default(10) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid snooze minutes.' });
      return;
    }

    const snoozeUntil = new Date(
      Date.now() + parsed.data.minutes * 60_000
    ).toISOString();
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { data: updated, error } = await client
        .from('reminders')
        .update({ status: 'snoozed', snoozed_until_utc: snoozeUntil })
        .eq('id', id)
        .eq('owner_id', owner.id)
        .select('*')
        .single();
      if (error || !updated) {
        res.status(404).json({ error: 'Reminder not found.' });
        return;
      }
      await syncSupabaseReminderSchedules(client, updated as Reminder);
      res.json(updated);
      return;
    }

    const store = readLocalStore();
    const rem = store.reminders.find((r) => r.id === id && r.owner_id === owner.id);
    if (!rem) {
      res.status(404).json({ error: 'Reminder not found.' });
      return;
    }
    rem.status = 'snoozed';
    rem.snoozed_until_utc = snoozeUntil;
    rem.updated_at = new Date().toISOString();
    regenerateSchedulesForReminder(store, rem);
    writeLocalStore(store);
    res.json(rem);
  });

  // 9. Prayer Times & Settings
  router.put('/prayers/settings', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const timeRegex = /^\d{2}:\d{2}(:\d{2})?$/;
    const schema = z.object({
      fajr_time: z.string().regex(timeRegex),
      fajr_jamaat: z.string().regex(timeRegex),
      dhuhr_time: z.string().regex(timeRegex),
      dhuhr_jamaat: z.string().regex(timeRegex),
      asr_time: z.string().regex(timeRegex),
      asr_jamaat: z.string().regex(timeRegex),
      maghrib_time: z.string().regex(timeRegex),
      maghrib_jamaat: z.string().regex(timeRegex),
      isha_time: z.string().regex(timeRegex),
      isha_jamaat: z.string().regex(timeRegex),
      fajr_enabled: z.boolean(),
      dhuhr_enabled: z.boolean(),
      asr_enabled: z.boolean(),
      maghrib_enabled: z.boolean(),
      isha_enabled: z.boolean(),
      advance_minutes: z.number().int().min(0).max(120),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid prayer settings' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { data, error } = await client
        .from('prayer_settings')
        .upsert({ owner_id: owner.id, ...parsed.data }, { onConflict: 'owner_id' })
        .select('*')
        .single();
      if (error || !data) {
        res.status(500).json({ error: error?.message || 'Failed to save prayer settings' });
        return;
      }
      const { data: appSet } = await client
        .from('app_settings')
        .select('timezone')
        .eq('owner_id', owner.id)
        .maybeSingle();
      const tz = appSet?.timezone || 'Asia/Dhaka';
      const todayLogs = await syncSupabasePrayerSchedulesAndLogs(
        client,
        owner.id,
        data as PrayerSettings,
        tz
      );
      res.json({ prayerSettings: data, todayLogs });
      return;
    }

    const store = readLocalStore();
    let ps = store.prayer_settings.find((p) => p.owner_id === owner.id);
    const nowIso = new Date().toISOString();
    if (!ps) {
      ps = {
        id: crypto.randomUUID(),
        owner_id: owner.id,
        ...parsed.data,
        created_at: nowIso,
        updated_at: nowIso,
      };
      store.prayer_settings.push(ps);
    } else {
      Object.assign(ps, parsed.data, { updated_at: nowIso });
    }
    const appSet = store.app_settings.find((s) => s.owner_id === owner.id);
    const tz = appSet?.timezone || 'Asia/Dhaka';
    const today = getTodayDateInTimezone(tz);
    const logs = syncPrayerLogsForDate(store, owner.id, today, ps);
    buildPrayerReminderSchedules(store, owner.id, ps, tz);
    writeLocalStore(store);
    res.json({ prayerSettings: ps, todayLogs: logs });
  });

  router.post('/prayers/toggle', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const schema = z.object({
      prayer_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      prayer_name: z.enum(['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']),
      completed: z.boolean(),
      notes: z.string().max(500).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid prayer toggle payload.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const { data: settings } = await admin
        .from('prayer_settings')
        .select('*')
        .eq('owner_id', owner.id)
        .single();
      const mapTimes: Record<PrayerName, { azan: string; jamaat: string }> = {
        Fajr: { azan: settings.fajr_time, jamaat: settings.fajr_jamaat },
        Dhuhr: { azan: settings.dhuhr_time, jamaat: settings.dhuhr_jamaat },
        Asr: { azan: settings.asr_time, jamaat: settings.asr_jamaat },
        Maghrib: { azan: settings.maghrib_time, jamaat: settings.maghrib_jamaat },
        Isha: { azan: settings.isha_time, jamaat: settings.isha_jamaat },
      };
      const t = mapTimes[parsed.data.prayer_name];
      const { data, error } = await admin
        .from('prayer_times')
        .upsert(
          {
            owner_id: owner.id,
            prayer_date: parsed.data.prayer_date,
            prayer_name: parsed.data.prayer_name,
            azan_time: t.azan,
            jamaat_time: t.jamaat,
            completed: parsed.data.completed,
            completed_at: parsed.data.completed ? nowIso : null,
            notes: parsed.data.notes || '',
          },
          { onConflict: 'owner_id,prayer_date,prayer_name' }
        )
        .select('*')
        .single();
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.json(data);
      return;
    }

    const store = readLocalStore();
    const ps = store.prayer_settings.find((p) => p.owner_id === owner.id);
    if (ps) {
      syncPrayerLogsForDate(store, owner.id, parsed.data.prayer_date, ps);
    }
    const row = store.prayer_times.find(
      (pt) =>
        pt.owner_id === owner.id &&
        pt.prayer_date === parsed.data.prayer_date &&
        pt.prayer_name === parsed.data.prayer_name
    );
    if (!row) {
      res.status(404).json({ error: 'Prayer entry not found.' });
      return;
    }
    row.completed = parsed.data.completed;
    row.completed_at = parsed.data.completed ? nowIso : null;
    if (parsed.data.notes !== undefined) row.notes = parsed.data.notes;
    row.updated_at = nowIso;
    writeLocalStore(store);
    res.json(row);
  });

  // 10. Habits & Routine Tracker
  router.post('/habits', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const schema = z.object({
      title: z.string().trim().min(1).max(200),
      frequency: z.enum(['daily', 'weekly', 'monthly']).default('daily'),
      target_time: z
        .string()
        .regex(/^\d{2}:\d{2}$/)
        .nullable()
        .optional()
        .default(null),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid habit details.' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const { data, error } = await admin
        .from('habits')
        .insert({ owner_id: owner.id, ...parsed.data })
        .select('*')
        .single();
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.status(201).json(data);
      return;
    }

    const store = readLocalStore();
    const nowIso = new Date().toISOString();
    const habit: Habit = {
      id: crypto.randomUUID(),
      owner_id: owner.id,
      title: parsed.data.title,
      frequency: parsed.data.frequency,
      target_time: parsed.data.target_time,
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso,
    };
    store.habits.push(habit);
    writeLocalStore(store);
    res.status(201).json(habit);
  });

  router.delete('/habits/:id', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      await admin.from('habits').delete().eq('id', id).eq('owner_id', owner.id);
      res.json({ deleted: true });
      return;
    }
    const store = readLocalStore();
    store.habits = store.habits.filter(
      (h) => !(h.id === id && h.owner_id === owner.id)
    );
    store.habit_logs = store.habit_logs.filter((l) => l.habit_id !== id);
    writeLocalStore(store);
    res.json({ deleted: true });
  });

  router.post('/habits/:id/toggle', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const parsed = z
      .object({
        log_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        completed: z.boolean(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid habit log payload.' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const { data, error } = await admin
        .from('habit_logs')
        .upsert(
          {
            owner_id: owner.id,
            habit_id: id,
            log_date: parsed.data.log_date,
            completed: parsed.data.completed,
          },
          { onConflict: 'habit_id,log_date' }
        )
        .select('*')
        .single();
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.json(data);
      return;
    }

    const store = readLocalStore();
    const nowIso = new Date().toISOString();
    let log = store.habit_logs.find(
      (l) =>
        l.owner_id === owner.id &&
        l.habit_id === id &&
        l.log_date === parsed.data.log_date
    );
    if (!log) {
      log = {
        id: crypto.randomUUID(),
        owner_id: owner.id,
        habit_id: id,
        log_date: parsed.data.log_date,
        completed: parsed.data.completed,
        created_at: nowIso,
        updated_at: nowIso,
      };
      store.habit_logs.push(log);
    } else {
      log.completed = parsed.data.completed;
      log.updated_at = nowIso;
    }
    writeLocalStore(store);
    res.json(log);
  });

  // 10B. Tasks CRUD (real Supabase persistence, owner-scoped)
  const taskInputSchema = z.object({
    title: z.string().trim().min(1).max(300),
    description: z.string().max(2000).optional().default(''),
    priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
    category_name: z.string().trim().min(1).max(100).optional().default('General'),
    due_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional()
      .default(null),
    due_time: z
      .string()
      .regex(/^\d{2}:\d{2}(:\d{2})?$/)
      .nullable()
      .optional()
      .default(null),
    completed: z.boolean().optional(),
  });

  router.post('/tasks', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const parsed = taskInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const caps = getSystemCapabilities();
    const input = parsed.data;

    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { data: created, error } = await client
        .from('tasks')
        .insert({
          owner_id: owner.id,
          title: input.title,
          description: input.description,
          priority: input.priority,
          category_name: input.category_name,
          due_date: input.due_date,
          due_time: input.due_time ? input.due_time.slice(0, 5) : null,
          completed: input.completed ?? false,
        })
        .select('*')
        .single();
      if (error || !created) {
        res.status(500).json({ error: error?.message || 'Failed to create task.' });
        return;
      }
      res.status(201).json(created);
      return;
    }

    const store = readLocalStore();
    if (!store.tasks) store.tasks = [];
    const task: Task = {
      id: crypto.randomUUID(),
      owner_id: owner.id,
      title: input.title,
      description: input.description,
      priority: input.priority,
      category_name: input.category_name,
      due_date: input.due_date,
      due_time: input.due_time ? input.due_time.slice(0, 5) : null,
      completed: input.completed ?? false,
      completed_at: input.completed ? nowIso : null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    store.tasks.push(task);
    writeLocalStore(store);
    res.status(201).json(task);
  });

  router.patch('/tasks/:id', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const parsed = taskInputSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task update.' });
      return;
    }
    const patch = parsed.data;
    const nowIso = new Date().toISOString();
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const update: Record<string, unknown> = { ...patch };
      if (patch.due_time !== undefined) {
        update.due_time = patch.due_time ? patch.due_time.slice(0, 5) : null;
      }
      if (patch.completed !== undefined) {
        update.completed_at = patch.completed ? nowIso : null;
      }
      const { data: updated, error } = await client
        .from('tasks')
        .update(update)
        .eq('id', id)
        .eq('owner_id', owner.id)
        .select('*')
        .single();
      if (error || !updated) {
        res.status(404).json({ error: error?.message || 'Task not found.' });
        return;
      }
      res.json(updated);
      return;
    }

    const store = readLocalStore();
    const task = (store.tasks || []).find(
      (t) => t.id === id && t.owner_id === owner.id
    );
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    Object.assign(task, patch, { updated_at: nowIso });
    if (patch.completed !== undefined) {
      task.completed_at = patch.completed ? nowIso : null;
    }
    if (patch.due_time !== undefined) {
      task.due_time = patch.due_time ? patch.due_time.slice(0, 5) : null;
    }
    writeLocalStore(store);
    res.json(task);
  });

  router.delete('/tasks/:id', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { data: deleted, error } = await client
        .from('tasks')
        .delete()
        .eq('id', id)
        .eq('owner_id', owner.id)
        .select('id')
        .maybeSingle();
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      if (!deleted) {
        res.status(404).json({ error: 'Task not found.' });
        return;
      }
      res.json({ deleted: true });
      return;
    }

    const store = readLocalStore();
    const before = (store.tasks || []).length;
    store.tasks = (store.tasks || []).filter(
      (t) => !(t.id === id && t.owner_id === owner.id)
    );
    if (store.tasks.length === before) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    writeLocalStore(store);
    res.json({ deleted: true });
  });

  // 11. Web Push Subscriptions & Test Delivery
  router.post('/push/subscribe', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const parsed = pushSubscriptionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid PushSubscription object.' });
      return;
    }

    const userAgent = String(req.headers['user-agent'] || '').slice(0, 300);
    const nowIso = new Date().toISOString();
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const { data, error } = await admin
        .from('notification_subscriptions')
        .upsert(
          {
            owner_id: owner.id,
            endpoint: parsed.data.endpoint,
            p256dh: parsed.data.keys.p256dh,
            auth: parsed.data.keys.auth,
            device_label: parsed.data.device_label,
            user_agent: userAgent,
            is_active: true,
            failure_reason: null,
          },
          { onConflict: 'endpoint' }
        )
        .select('*')
        .single();
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.status(201).json(data);
      return;
    }

    const store = readLocalStore();
    // Deduplicate same endpoint or replace stale duplicate subscriptions from exact same user-agent
    let existing = store.notification_subscriptions.find(
      (s) => s.owner_id === owner.id && s.endpoint === parsed.data.endpoint
    );
    if (existing) {
      existing.p256dh = parsed.data.keys.p256dh;
      existing.auth = parsed.data.keys.auth;
      existing.device_label = parsed.data.device_label;
      existing.user_agent = userAgent;
      existing.is_active = true;
      existing.failure_reason = null;
      existing.updated_at = nowIso;
    } else {
      existing = {
        id: crypto.randomUUID(),
        owner_id: owner.id,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
        device_label: parsed.data.device_label,
        user_agent: userAgent,
        is_active: true,
        last_success_at: null,
        last_failure_at: null,
        failure_reason: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      store.notification_subscriptions.push(existing);
    }
    writeLocalStore(store);
    res.status(201).json(existing);
  });

  router.delete('/push/unsubscribe', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const query = admin
        .from('notification_subscriptions')
        .delete()
        .eq('owner_id', owner.id);
      if (endpoint) query.eq('endpoint', endpoint);
      await query;
      res.json({ ok: true });
      return;
    }

    const store = readLocalStore();
    store.notification_subscriptions = store.notification_subscriptions.filter(
      (s) => !(s.owner_id === owner.id && (!endpoint || s.endpoint === endpoint))
    );
    writeLocalStore(store);
    res.json({ ok: true });
  });

  router.post('/push/test', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const caps = getSystemCapabilities();
    const nowIso = new Date().toISOString();
    const title = 'MyTime Test Notification';
    const message = 'Web Push server-side delivery check from MyTime.';

    if (!caps.vapidConfigured) {
      const errMsg =
        'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not configured on the server. Configure them in Environment Variables to send Web Push notifications.';
      if (!caps.supabaseConfigured) {
        const store = readLocalStore();
        appendLogEntry(store, {
          owner_id: owner.id,
          reminder_id: null,
          schedule_id: null,
          subscription_id: null,
          delivery_identifier: crypto.randomUUID(),
          idempotency_key: null,
          title,
          message,
          scheduled_time_utc: nowIso,
          delivery_status: 'Failed',
          provider_accepted: false,
          http_status: null,
          error_info: errMsg,
          retry_attempt: 0,
        });
        writeLocalStore(store);
      }
      res.status(400).json({ ok: false, error: errMsg });
      return;
    }

    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { data: subs } = await client
        .from('notification_subscriptions')
        .select('*')
        .eq('owner_id', owner.id)
        .eq('is_active', true);
      const list = (subs || []) as NotificationSubscription[];
      if (list.length === 0) {
        res.status(400).json({
          ok: false,
          error: 'No active push subscription found. Click Enable Notifications first.',
        });
        return;
      }
      let sent = 0;
      let lastError = '';
      for (const sub of list) {
        const deliveryId = crypto.randomUUID();
        const result = await sendWebPushToSubscription({
          subscription: sub,
          payload: {
            title,
            body: message,
            deliveryIdentifier: deliveryId,
            url: '/notifications',
          },
        });
        if (result.ok) {
          sent += 1;
          await client
            .from('notification_subscriptions')
            .update({ last_success_at: nowIso, failure_reason: null })
            .eq('id', sub.id);
        } else {
          lastError = result.error || 'Push delivery failed';
          await client
            .from('notification_subscriptions')
            .update({
              last_failure_at: nowIso,
              failure_reason: lastError,
              is_active: result.expired ? false : sub.is_active,
            })
            .eq('id', sub.id);
        }

        await client.from('notification_logs').insert({
          owner_id: owner.id,
          subscription_id: sub.id,
          delivery_identifier: deliveryId,
          title,
          message,
          scheduled_time_utc: nowIso,
          delivery_status: result.ok ? 'Sent' : result.expired ? 'Expired' : 'Failed',
          provider_accepted: result.ok,
          http_status: result.httpStatus,
          error_info: result.error ?? null,
        });
      }
      res.json({ ok: sent > 0, sent, error: sent === 0 ? lastError : undefined });
      return;
    }

    const store = readLocalStore();
    const activeSubs = store.notification_subscriptions.filter(
      (s) => s.owner_id === owner.id && s.is_active
    );
    if (activeSubs.length === 0) {
      const errMsg = 'No active Push Subscription registered for this browser.';
      appendLogEntry(store, {
        owner_id: owner.id,
        reminder_id: null,
        schedule_id: null,
        subscription_id: null,
        delivery_identifier: crypto.randomUUID(),
        idempotency_key: null,
        title,
        message,
        scheduled_time_utc: nowIso,
        delivery_status: 'Failed',
        provider_accepted: false,
        http_status: null,
        error_info: errMsg,
        retry_attempt: 0,
      });
      writeLocalStore(store);
      res.status(400).json({ ok: false, error: errMsg });
      return;
    }

    let sent = 0;
    let lastError = '';
    for (const sub of activeSubs) {
      const deliveryId = crypto.randomUUID();
      const result = await sendWebPushToSubscription({
        subscription: sub,
        payload: {
          title,
          body: message,
          deliveryIdentifier: deliveryId,
          url: '/notifications',
        },
      });
      if (result.ok) {
        sent += 1;
        sub.last_success_at = nowIso;
      } else {
        lastError = result.error || 'Push failed';
        sub.last_failure_at = nowIso;
        sub.failure_reason = lastError;
        if (result.expired) sub.is_active = false;
      }
      appendLogEntry(store, {
        owner_id: owner.id,
        reminder_id: null,
        schedule_id: null,
        subscription_id: sub.id,
        delivery_identifier: deliveryId,
        idempotency_key: null,
        title,
        message,
        scheduled_time_utc: nowIso,
        delivery_status: result.ok ? 'Sent' : result.expired ? 'Expired' : 'Failed',
        provider_accepted: result.ok,
        http_status: result.httpStatus,
        error_info: result.error ?? null,
        retry_attempt: 0,
      });
    }
    writeLocalStore(store);
    res.json({ ok: sent > 0, sent, error: sent === 0 ? lastError : undefined });
  });

  // Schedule a real short-delay test reminder + schedule slot for pipeline verification
  router.post('/push/test-scheduled', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const parsed = z
      .object({
        delaySeconds: z.number().int().min(0).max(120).optional().default(10),
        title: z.string().trim().min(1).max(200).optional().default('MyTime Scheduled Test Alert'),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid test schedule parameters.' });
      return;
    }

    const delayMs = parsed.data.delaySeconds * 1000;
    const dueDateObj = new Date(Date.now() + delayMs);
    const dueAtUtc = dueDateObj.toISOString();
    const tz = 'Asia/Dhaka';
    const dueDateLocal = getTodayDateInTimezone(tz, dueDateObj);
    const dueTimeLocal = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dueDateObj);

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { data: created, error } = await client
        .from('reminders')
        .insert({
          owner_id: owner.id,
          title: parsed.data.title,
          description: `Scheduled notification test (+${parsed.data.delaySeconds}s)`,
          category_name: 'General',
          priority: 'high',
          due_date: dueDateLocal,
          due_time: dueTimeLocal,
          timezone: tz,
          due_at_utc: dueAtUtc,
          repeat_type: 'none',
          advance_minutes: [0],
          sound_preference: 'default',
          is_enabled: true,
          status: 'pending',
          recovery_policy: 'send_within_window',
          recovery_window_minutes: 60,
        })
        .select('*')
        .single();
      if (error || !created) {
        res.status(500).json({ error: error?.message || 'Failed to schedule test reminder' });
        return;
      }
      await syncSupabaseReminderSchedules(client, created as Reminder);
      res.status(201).json({ reminder: created, scheduledAtUtc: dueAtUtc });
      return;
    }

    const store = readLocalStore();
    const nowIso = new Date().toISOString();
    const rem: Reminder = {
      id: crypto.randomUUID(),
      owner_id: owner.id,
      category_id: null,
      title: parsed.data.title,
      description: `Scheduled notification test (+${parsed.data.delaySeconds}s)`,
      category_name: 'General',
      priority: 'high',
      due_date: dueDateLocal,
      due_time: dueTimeLocal,
      timezone: tz,
      due_at_utc: dueAtUtc,
      repeat_type: 'none',
      repeat_interval: 1,
      repeat_unit: 'days',
      repeat_weekdays: [],
      advance_minutes: [0],
      sound_preference: 'default',
      is_enabled: true,
      status: 'pending',
      snoozed_until_utc: null,
      completed_at: null,
      recovery_policy: 'send_within_window',
      recovery_window_minutes: 60,
      created_at: nowIso,
      updated_at: nowIso,
    };
    store.reminders.push(rem);
    regenerateSchedulesForReminder(store, rem);
    writeLocalStore(store);
    res.status(201).json({ reminder: rem, scheduledAtUtc: dueAtUtc });
  });

  // 12. Notification Center Operations & Diagnostics
  router.get('/notifications/diagnostics', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const caps = getSystemCapabilities();
    const since24h = new Date(Date.now() - 24 * 60 * 60_000).toISOString();

    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const [{ data: subs }, { data: scheds }, { data: logs }] = await Promise.all([
        client
          .from('notification_subscriptions')
          .select('id,is_active')
          .eq('owner_id', owner.id),
        client
          .from('reminder_schedules')
          .select('id,status')
          .eq('owner_id', owner.id),
        client
          .from('notification_logs')
          .select('id,title,delivery_status,error_info,created_at')
          .eq('owner_id', owner.id)
          .order('created_at', { ascending: false })
          .limit(50),
      ]);

      let scheduler: SchedulerStatus | null = null;
      const adminClient = getSupabaseAdmin();
      if (adminClient) {
        try {
          const { data: schedulerData, error: schedulerError } =
            await adminClient.rpc('mytime_scheduler_status');
          if (!schedulerError && schedulerData) {
            scheduler = schedulerData as SchedulerStatus;
          }
        } catch {
          // Scheduler helper is optional until migration 006 is applied.
        }
      }

      const diag: NotificationDiagnostics = {
        scheduler,
        storageMode: 'supabase',
        vapidConfigured: caps.vapidConfigured,
        cronConfigured: caps.cronConfigured,
        activeSubscriptionsCount: (subs || []).filter((s) => s.is_active).length,
        pendingSchedulesCount: (scheds || []).filter((s) => s.status === 'Pending').length,
        processingSchedulesCount: (scheds || []).filter((s) => s.status === 'Processing').length,
        failedSchedulesCount: (scheds || []).filter((s) => s.status === 'Failed').length,
        sentLast24hCount: (logs || []).filter(
          (l) => l.delivery_status === 'Sent' && l.created_at >= since24h
        ).length,
        recentFailures: (logs || [])
          .filter((l) => l.delivery_status === 'Failed' || l.delivery_status === 'Expired')
          .slice(0, 5)
          .map((l) => ({
            id: l.id,
            title: l.title,
            error_info: l.error_info,
            created_at: l.created_at,
          })),
      };
      res.json(diag);
      return;
    }

    const store = readLocalStore();
    const subs = store.notification_subscriptions.filter((s) => s.owner_id === owner.id);
    const scheds = store.reminder_schedules.filter((s) => s.owner_id === owner.id);
    const logs = store.notification_logs.filter((l) => l.owner_id === owner.id);

    const diag: NotificationDiagnostics = {
      scheduler: null,
      storageMode: 'local',
      vapidConfigured: caps.vapidConfigured,
      cronConfigured: caps.cronConfigured,
      activeSubscriptionsCount: subs.filter((s) => s.is_active).length,
      pendingSchedulesCount: scheds.filter((s) => s.status === 'Pending').length,
      processingSchedulesCount: scheds.filter((s) => s.status === 'Processing').length,
      failedSchedulesCount: scheds.filter((s) => s.status === 'Failed').length,
      sentLast24hCount: logs.filter(
        (l) => l.delivery_status === 'Sent' && l.created_at >= since24h
      ).length,
      recentFailures: logs
        .filter((l) => l.delivery_status === 'Failed' || l.delivery_status === 'Expired')
        .slice(0, 5)
        .map((l) => ({
          id: l.id,
          title: l.title,
          error_info: l.error_info,
          created_at: l.created_at,
        })),
    };
    res.json(diag);
  });

  router.post('/notifications/dispatch-now', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    try {
      const summary = await runNotificationDispatcher({
        ownerIdFilter: owner.id,
      });
      res.json(summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Manual dispatch failed.',
      });
    }
  });

  router.post('/notifications/retry/:scheduleId', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { scheduleId } = req.params;
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      await client
        .from('reminder_schedules')
        .update({ status: 'Pending', retry_count: 0, last_error: null })
        .eq('id', scheduleId)
        .eq('owner_id', owner.id);
      const summary = await runNotificationDispatcher({ ownerIdFilter: owner.id });
      res.json(summary);
      return;
    }

    const store = readLocalStore();
    const sch = store.reminder_schedules.find(
      (s) => s.id === scheduleId && s.owner_id === owner.id
    );
    if (!sch) {
      res.status(404).json({ error: 'Schedule not found.' });
      return;
    }
    sch.status = 'Pending';
    sch.retry_count = 0;
    sch.last_error = null;
    sch.scheduled_at_utc = new Date().toISOString();
    writeLocalStore(store);

    const summary = await runNotificationDispatcher({ ownerIdFilter: owner.id });
    res.json(summary);
  });

  router.delete('/notifications/history', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      await client.from('notification_logs').delete().eq('owner_id', owner.id);
      res.json({ cleared: true });
      return;
    }

    const store = readLocalStore();
    store.notification_logs = store.notification_logs.filter(
      (l) => l.owner_id !== owner.id
    );
    writeLocalStore(store);
    res.json({ cleared: true });
  });

  // 12B. Overview Slider & Admin Management Endpoints
  const slideInputSchema = z.object({
    title: z.string().trim().min(1).max(160),
    description: z.string().max(600).optional().default(''),
    image_url: z
      .string()
      .nullable()
      .optional()
      .default(null)
      .refine((v) => isSafeSlideImageUrl(v), 'Invalid or unsupported image URL/format.'),
    cta_label: z.string().trim().max(60).optional().default(''),
    cta_tab: z
      .enum(['dashboard', 'reminders', 'prayer', 'calendar', 'notifications', 'settings', 'admin'])
      .optional()
      .default('dashboard'),
    is_enabled: z.boolean().optional().default(true),
    sort_order: z.number().int().min(0).max(999).optional(),
  });

  const overviewSettingsSchema = z.object({
    rotation_interval_seconds: z.number().int().min(1).max(60),
    auto_play: z.boolean(),
    show_metrics_overlay: z.boolean().optional().default(true),
  });

  async function resolveCanManageOverview(
    req: AuthedRequest
  ): Promise<{ canManage: boolean }> {
    const owner = req.owner!;
    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const profile = await ensureSupabaseOwnerProfile(
        client,
        owner.id,
        owner.email,
        owner.userMetadata
      );
      return { canManage: profile.role === 'owner' };
    }
    const store = readLocalStore();
    const profile = store.profiles.find((p) => p.id === owner.id);
    const canManage =
      profile?.role === 'owner' ||
      store.ownerAuth?.id === owner.id ||
      store.profiles.length <= 1;
    return { canManage };
  }

  router.get('/overview', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const caps = getSystemCapabilities();
    const { canManage } = await resolveCanManageOverview(req);

    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const data = await ensureSupabaseOverviewDefaults(client, owner.id, canManage);
      if (data.schemaMissing) {
        res.status(503).json({
          error:
            'Overview tables not initialized. Run supabase/migrations/005_overview_and_notification_fixes.sql in Supabase SQL Editor.',
          code: 'SUPABASE_SCHEMA_MISSING',
        });
        return;
      }
      res.json({
        publishedSlides: data.publishedSlides,
        allSlides: canManage ? data.allSlides : [],
        settings: data.settings,
        canManage,
      });
      return;
    }

    const store = readLocalStore();
    const data = ensureLocalOverviewDefaults(store, owner.id);
    writeLocalStore(store);
    res.json({
      publishedSlides: data.publishedSlides,
      allSlides: canManage ? data.allSlides : [],
      settings: data.settings,
      canManage,
    });
  });

  router.post('/overview/slides', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { canManage } = await resolveCanManageOverview(req);
    if (!canManage) {
      res.status(403).json({ error: 'Only administrators can manage overview slides.' });
      return;
    }
    const parsed = slideInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid slide payload.' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { count } = await client
        .from('overview_slides')
        .select('id', { count: 'exact', head: true });
      const sortOrder = parsed.data.sort_order ?? (count ?? 0);
      const { data: created, error } = await client
        .from('overview_slides')
        .insert({
          owner_id: owner.id,
          title: parsed.data.title,
          description: parsed.data.description,
          image_url: parsed.data.image_url || null,
          cta_label: parsed.data.cta_label,
          cta_tab: parsed.data.cta_tab,
          is_enabled: parsed.data.is_enabled,
          sort_order: sortOrder,
        })
        .select('*')
        .single();
      if (error || !created) {
        res.status(500).json({ error: error?.message || 'Failed to create slide.' });
        return;
      }
      res.status(201).json(created);
      return;
    }

    const store = readLocalStore();
    ensureLocalOverviewDefaults(store, owner.id);
    const nowIso = new Date().toISOString();
    const maxSort = store.overview_slides.reduce(
      (max, s) => Math.max(max, s.sort_order),
      -1
    );
    const slide: OverviewSlide = {
      id: crypto.randomUUID(),
      owner_id: owner.id,
      title: parsed.data.title,
      description: parsed.data.description,
      image_url: parsed.data.image_url || null,
      cta_label: parsed.data.cta_label,
      cta_tab: parsed.data.cta_tab,
      is_enabled: parsed.data.is_enabled,
      sort_order: parsed.data.sort_order ?? maxSort + 1,
      created_at: nowIso,
      updated_at: nowIso,
    };
    store.overview_slides.push(slide);
    writeLocalStore(store);
    res.status(201).json(slide);
  });

  router.put('/overview/slides/reorder', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { canManage } = await resolveCanManageOverview(req);
    if (!canManage) {
      res.status(403).json({ error: 'Only administrators can reorder overview slides.' });
      return;
    }
    const parsed = z
      .object({ slideIds: z.array(z.string().min(1)).min(1) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide slideIds array.' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      await Promise.all(
        parsed.data.slideIds.map((id, idx) =>
          client
            .from('overview_slides')
            .update({ sort_order: idx })
            .eq('id', id)
            .eq('owner_id', owner.id)
        )
      );
      const { data: slides } = await client
        .from('overview_slides')
        .select('*')
        .order('sort_order', { ascending: true });
      res.json({ slides: slides || [] });
      return;
    }

    const store = readLocalStore();
    const nowIso = new Date().toISOString();
    parsed.data.slideIds.forEach((id, idx) => {
      const slide = store.overview_slides.find((s) => s.id === id);
      if (slide) {
        slide.sort_order = idx;
        slide.updated_at = nowIso;
      }
    });
    store.overview_slides.sort((a, b) => a.sort_order - b.sort_order);
    writeLocalStore(store);
    res.json({ slides: store.overview_slides });
  });

  router.patch('/overview/slides/:id', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const { canManage } = await resolveCanManageOverview(req);
    if (!canManage) {
      res.status(403).json({ error: 'Only administrators can update overview slides.' });
      return;
    }
    const parsed = slideInputSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid slide update.' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { data: updated, error } = await client
        .from('overview_slides')
        .update(parsed.data)
        .eq('id', id)
        .eq('owner_id', owner.id)
        .select('*')
        .single();
      if (error || !updated) {
        res.status(404).json({ error: error?.message || 'Slide not found.' });
        return;
      }
      res.json(updated);
      return;
    }

    const store = readLocalStore();
    const slide = store.overview_slides.find((s) => s.id === id);
    if (!slide) {
      res.status(404).json({ error: 'Slide not found.' });
      return;
    }
    Object.assign(slide, parsed.data, { updated_at: new Date().toISOString() });
    writeLocalStore(store);
    res.json(slide);
  });

  router.delete('/overview/slides/:id', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { id } = req.params;
    const { canManage } = await resolveCanManageOverview(req);
    if (!canManage) {
      res.status(403).json({ error: 'Only administrators can delete overview slides.' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { error } = await client
        .from('overview_slides')
        .delete()
        .eq('id', id)
        .eq('owner_id', owner.id);
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.json({ deleted: true });
      return;
    }

    const store = readLocalStore();
    const before = store.overview_slides.length;
    store.overview_slides = store.overview_slides.filter((s) => s.id !== id);
    if (store.overview_slides.length === before) {
      res.status(404).json({ error: 'Slide not found.' });
      return;
    }
    writeLocalStore(store);
    res.json({ deleted: true });
  });

  router.put('/overview/settings', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const { canManage } = await resolveCanManageOverview(req);
    if (!canManage) {
      res.status(403).json({ error: 'Only administrators can update overview settings.' });
      return;
    }
    const parsed = overviewSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid overview settings.' });
      return;
    }

    const caps = getSystemCapabilities();
    if (caps.supabaseConfigured) {
      const client = getDbClient(req);
      const { data, error } = await client
        .from('overview_settings')
        .upsert(
          {
            owner_id: owner.id,
            rotation_interval_seconds: parsed.data.rotation_interval_seconds,
            auto_play: parsed.data.auto_play,
            show_metrics_overlay: parsed.data.show_metrics_overlay,
            initialized: true,
          },
          { onConflict: 'owner_id' }
        )
        .select('*')
        .single();
      if (error || !data) {
        res.status(500).json({ error: error?.message || 'Failed to save overview settings.' });
        return;
      }
      res.json(data);
      return;
    }

    const store = readLocalStore();
    const { settings } = ensureLocalOverviewDefaults(store, owner.id);
    settings.rotation_interval_seconds = parsed.data.rotation_interval_seconds;
    settings.auto_play = parsed.data.auto_play;
    settings.show_metrics_overlay = parsed.data.show_metrics_overlay;
    settings.initialized = true;
    settings.updated_at = new Date().toISOString();
    writeLocalStore(store);
    res.json(settings);
  });

  // 13. Backup Export & Validated Restore
  router.get('/backup/export', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      const [
        { data: profile },
        { data: categories },
        { data: reminders },
        { data: prayerSettings },
        { data: prayerTimes },
        { data: habits },
        { data: habitLogs },
        { data: appSettings },
      ] = await Promise.all([
        admin.from('profiles').select('*').eq('id', owner.id).maybeSingle(),
        admin.from('categories').select('*').eq('owner_id', owner.id),
        admin.from('reminders').select('*').eq('owner_id', owner.id),
        admin.from('prayer_settings').select('*').eq('owner_id', owner.id).maybeSingle(),
        admin.from('prayer_times').select('*').eq('owner_id', owner.id),
        admin.from('habits').select('*').eq('owner_id', owner.id),
        admin.from('habit_logs').select('*').eq('owner_id', owner.id),
        admin.from('app_settings').select('*').eq('owner_id', owner.id).maybeSingle(),
      ]);

      const payload = buildBackupPayload({
        profile: (profile as Profile) || {},
        categories: categories || [],
        reminders: reminders || [],
        prayer_settings: (prayerSettings as PrayerSettings) || null,
        prayer_times: prayerTimes || [],
        habits: habits || [],
        habit_logs: habitLogs || [],
        app_settings: (appSettings as AppSettings) || null,
      });
      res.json(payload);
      return;
    }

    const store = readLocalStore();
    const payload = buildBackupPayload({
      profile: store.profiles.find((p) => p.id === owner.id) || {},
      categories: store.categories.filter((c) => c.owner_id === owner.id),
      reminders: store.reminders.filter((r) => r.owner_id === owner.id),
      prayer_settings:
        store.prayer_settings.find((p) => p.owner_id === owner.id) || null,
      prayer_times: store.prayer_times.filter((pt) => pt.owner_id === owner.id),
      habits: store.habits.filter((h) => h.owner_id === owner.id),
      habit_logs: store.habit_logs.filter((hl) => hl.owner_id === owner.id),
      app_settings:
        store.app_settings.find((s) => s.owner_id === owner.id) || null,
    });
    res.json(payload);
  });

  router.post('/backup/restore', requireOwner, async (req: AuthedRequest, res) => {
    const owner = req.owner!;
    const raw =
      typeof req.body?.raw === 'string'
        ? req.body.raw
        : JSON.stringify(req.body);
    const validated = validateBackupJson(raw);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const backup = validated.data;
    const nowIso = new Date().toISOString();
    const caps = getSystemCapabilities();

    if (caps.supabaseConfigured) {
      const admin = getSupabaseAdmin()!;
      if (backup.app_settings) {
        await admin
          .from('app_settings')
          .upsert({ ...backup.app_settings, owner_id: owner.id }, { onConflict: 'owner_id' });
      }
      if (backup.prayer_settings) {
        await admin
          .from('prayer_settings')
          .upsert({ ...backup.prayer_settings, owner_id: owner.id }, { onConflict: 'owner_id' });
      }
      if (backup.reminders.length > 0) {
        await admin.from('reminders').upsert(
          backup.reminders.map((r) => ({
            ...r,
            owner_id: owner.id,
            updated_at: nowIso,
          }))
        );
      }
      if (backup.habits.length > 0) {
        await admin.from('habits').upsert(
          backup.habits.map((h) => ({ ...h, owner_id: owner.id }))
        );
      }
      res.json({
        restored: true,
        counts: {
          reminders: backup.reminders.length,
          habits: backup.habits.length,
        },
      });
      return;
    }

    const store = readLocalStore();
    if (backup.app_settings) {
      const existingSet = store.app_settings.find((s) => s.owner_id === owner.id);
      if (existingSet) {
        Object.assign(existingSet, backup.app_settings, { updated_at: nowIso });
      }
    }
    if (backup.prayer_settings) {
      const existingPs = store.prayer_settings.find((p) => p.owner_id === owner.id);
      if (existingPs) {
        Object.assign(existingPs, backup.prayer_settings, { updated_at: nowIso });
      }
    }

    // Replace owner reminders/habits cleanly after validation passed
    store.reminders = store.reminders.filter((r) => r.owner_id !== owner.id);
    store.reminder_schedules = store.reminder_schedules.filter(
      (s) => s.owner_id !== owner.id
    );
    for (const r of backup.reminders) {
      const restoredRem: Reminder = {
        ...(r as Reminder),
        owner_id: owner.id,
        created_at: nowIso,
        updated_at: nowIso,
      };
      store.reminders.push(restoredRem);
      regenerateSchedulesForReminder(store, restoredRem);
    }

    store.habits = store.habits.filter((h) => h.owner_id !== owner.id);
    for (const h of backup.habits) {
      store.habits.push({
        ...(h as Habit),
        owner_id: owner.id,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }

    store.habit_logs = store.habit_logs.filter((hl) => hl.owner_id !== owner.id);
    for (const hl of backup.habit_logs) {
      store.habit_logs.push({
        ...hl,
        owner_id: owner.id,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }

    writeLocalStore(store);
    res.json({
      restored: true,
      counts: {
        reminders: backup.reminders.length,
        habits: backup.habits.length,
      },
    });
  });

  // Explicit JSON 404 handler for unknown /api/* endpoints
  router.use((req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Explicit JSON error handler so unexpected failures never fall back to Express HTML pages
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message =
      err instanceof Error ? err.message : 'Unexpected internal server error.';
    console.error('[MyTime API] Unhandled route error:', message);
    if (res.headersSent) return;
    res.status(500).json({ error: message });
  });

  return router;
}
