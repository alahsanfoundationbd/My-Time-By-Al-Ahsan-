import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { validateBackupJson, buildBackupPayload } from '../utils/backup.js';
import { getTodayDateInTimezone, isValidTimeZone, localDateTimeToUtcIso, } from '../utils/timezone.js';
import { runNotificationDispatcher, sendWebPushToSubscription, verifyCronAuthorization, } from './dispatcher.js';
import { appendLogEntry, buildPrayerReminderSchedules, createNextRecurringReminderLocal, ensureSupabaseOwnerProfile, getSupabaseAdmin, getSupabasePublicClient, getSystemCapabilities, hashPassword, readLocalStore, regenerateSchedulesForReminder, seedOwnerDefaultsInStore, signSessionToken, syncPrayerLogsForDate, verifyPassword, verifySessionToken, writeLocalStore, } from './store.js';
// In-memory rate limiter for auth endpoints
const authAttempts = new Map();
function checkAuthRateLimit(ip) {
    const now = Date.now();
    const entry = authAttempts.get(ip);
    if (!entry || now > entry.resetAt) {
        authAttempts.set(ip, { count: 1, resetAt: now + 15 * 60_000 });
        return true;
    }
    if (entry.count >= 15)
        return false;
    entry.count += 1;
    return true;
}
async function requireOwner(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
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
        const { data, error } = await admin.auth.getUser(token);
        if (error || !data.user) {
            res.status(401).json({ error: 'Invalid or expired session.' });
            return;
        }
        const configuredOwnerEmail = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
        if (configuredOwnerEmail &&
            (data.user.email || '').toLowerCase() !== configuredOwnerEmail) {
            res.status(403).json({ error: 'Access restricted to designated Owner.' });
            return;
        }
        req.owner = { id: data.user.id, email: data.user.email || 'owner@mytime' };
        next();
        return;
    }
    const verified = verifySessionToken(token);
    if (!verified) {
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
export function createApiRouter() {
    const router = express.Router();
    router.use(express.json({ limit: '2mb' }));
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
    // 2. Auth Status & Owner Setup Check
    router.get('/auth/status', (_req, res) => {
        const caps = getSystemCapabilities();
        const store = readLocalStore();
        const envOwnerConfigured = Boolean(process.env.OWNER_EMAIL && process.env.OWNER_PASSWORD);
        res.json({
            ...caps,
            ownerClaimed: Boolean(store.ownerAuth),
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
    // 4. Owner Login (Supabase Auth or Local / Preview mode)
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
        const envEmail = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
        const envPass = process.env.OWNER_PASSWORD || '';
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            if (envEmail && email !== envEmail) {
                res.status(403).json({ error: 'Access restricted to designated Owner.' });
                return;
            }
            const pubClient = getSupabasePublicClient();
            const admin = getSupabaseAdmin();
            if (!pubClient || !admin) {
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
            // If OWNER_EMAIL & OWNER_PASSWORD are configured in Secrets and match via timingSafeEqual,
            // ensure the sole Owner account exists in Supabase Auth so login works seamlessly.
            if (envEmail && envPass) {
                const emailOk = email === envEmail;
                const a = Buffer.from(password);
                const b = Buffer.from(envPass);
                const passOk = a.length === b.length && crypto.timingSafeEqual(a, b);
                if (!emailOk || !passOk) {
                    res.status(401).json({ error: 'Invalid owner credentials.' });
                    return;
                }
                const { error: createErr } = await admin.auth.admin.createUser({
                    email: envEmail,
                    password: envPass,
                    email_confirm: true,
                });
                if (createErr && !createErr.message.toLowerCase().includes('already')) {
                    res.status(500).json({ error: createErr.message });
                    return;
                }
                const retry = await pubClient.auth.signInWithPassword({
                    email: envEmail,
                    password: envPass,
                });
                if (retry.error || !retry.data.session?.access_token) {
                    res.status(401).json({
                        error: retry.error?.message || 'Supabase sign-in failed.',
                    });
                    return;
                }
                res.json({
                    token: retry.data.session.access_token,
                    refreshToken: retry.data.session.refresh_token,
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
        if (envEmail && envPass) {
            const emailOk = email === envEmail;
            const a = Buffer.from(password);
            const b = Buffer.from(envPass);
            const passOk = a.length === b.length && crypto.timingSafeEqual(a, b);
            if (!emailOk || !passOk) {
                res.status(401).json({ error: 'Invalid owner credentials.' });
                return;
            }
            const ownerId = store.ownerAuth?.id ||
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
        if (!store.ownerAuth) {
            res.status(400).json({ error: 'Owner account not initialized yet.' });
            return;
        }
        if (store.ownerAuth.email !== email ||
            !verifyPassword(password, store.ownerAuth.passwordHash)) {
            res.status(401).json({ error: 'Invalid email or password.' });
            return;
        }
        const token = signSessionToken({
            ownerId: store.ownerAuth.id,
            email: store.ownerAuth.email,
            exp: Date.now() + 7 * 24 * 60 * 60_000,
        });
        const profile = store.profiles.find((p) => p.id === store.ownerAuth.id);
        res.json({ token, profile });
    });
    router.post('/auth/logout', (_req, res) => {
        res.json({ ok: true });
    });
    // 5. Cron Dispatch Endpoint (Secured by CRON_SECRET)
    const handleCronDispatch = async (req, res) => {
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
        }
        catch (err) {
            res.status(500).json({
                error: err instanceof Error ? err.message : 'Dispatcher failure.',
            });
        }
    };
    router.get('/cron/dispatch', handleCronDispatch);
    router.post('/cron/dispatch', handleCronDispatch);
    // All routes below require authenticated Owner
    router.use(requireOwner);
    // 6. Dashboard Aggregate
    router.get('/dashboard', async (req, res) => {
        const owner = req.owner;
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            const admin = getSupabaseAdmin();
            try {
                const profile = await ensureSupabaseOwnerProfile(admin, owner.id, owner.email);
                const tz = profile.timezone || 'Asia/Dhaka';
                const today = getTodayDateInTimezone(tz);
                const [{ data: reminders }, { data: schedules }, { data: categories }, { data: prayerSettings }, { data: prayerTimes }, { data: habits }, { data: habitLogs }, { data: subscriptions }, { data: logs }, { data: appSettings },] = await Promise.all([
                    admin
                        .from('reminders')
                        .select('*')
                        .eq('owner_id', owner.id)
                        .order('due_at_utc', { ascending: true }),
                    admin
                        .from('reminder_schedules')
                        .select('*')
                        .eq('owner_id', owner.id)
                        .order('scheduled_at_utc', { ascending: true }),
                    admin.from('categories').select('*').eq('owner_id', owner.id),
                    admin
                        .from('prayer_settings')
                        .select('*')
                        .eq('owner_id', owner.id)
                        .maybeSingle(),
                    admin
                        .from('prayer_times')
                        .select('*')
                        .eq('owner_id', owner.id)
                        .order('prayer_date', { ascending: false })
                        .limit(35),
                    admin.from('habits').select('*').eq('owner_id', owner.id),
                    admin
                        .from('habit_logs')
                        .select('*')
                        .eq('owner_id', owner.id)
                        .gte('log_date', today),
                    admin
                        .from('notification_subscriptions')
                        .select('*')
                        .eq('owner_id', owner.id),
                    admin
                        .from('notification_logs')
                        .select('*')
                        .eq('owner_id', owner.id)
                        .order('created_at', { ascending: false })
                        .limit(100),
                    admin
                        .from('app_settings')
                        .select('*')
                        .eq('owner_id', owner.id)
                        .maybeSingle(),
                ]);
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
                    capabilities: caps,
                    todayInTimezone: today,
                });
                return;
            }
            catch (err) {
                res.status(500).json({
                    error: err instanceof Error ? err.message : 'Database load error.',
                });
                return;
            }
        }
        const store = readLocalStore();
        seedOwnerDefaultsInStore(store, owner.id, owner.email, 'MyTime Owner');
        const profile = store.profiles.find((p) => p.id === owner.id);
        const appSettings = store.app_settings.find((s) => s.owner_id === owner.id);
        const prayerSettings = store.prayer_settings.find((p) => p.owner_id === owner.id);
        const tz = appSettings.timezone || profile.timezone || 'Asia/Dhaka';
        const today = getTodayDateInTimezone(tz);
        syncPrayerLogsForDate(store, owner.id, today, prayerSettings);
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
            subscriptions: store.notification_subscriptions.filter((s) => s.owner_id === owner.id),
            notificationLogs: store.notification_logs.filter((l) => l.owner_id === owner.id),
            capabilities: caps,
            todayInTimezone: today,
        });
    });
    // 7. Profile & Settings
    router.patch('/me', async (req, res) => {
        const owner = req.owner;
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
            const admin = getSupabaseAdmin();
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
            if (parsed.data.timezone)
                appSet.timezone = parsed.data.timezone;
            if (parsed.data.language)
                appSet.language = parsed.data.language;
            appSet.updated_at = new Date().toISOString();
        }
        writeLocalStore(store);
        res.json(prof);
    });
    router.put('/settings', async (req, res) => {
        const owner = req.owner;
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
            const admin = getSupabaseAdmin();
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
            if (parsed.data.timezone)
                prof.timezone = parsed.data.timezone;
            if (parsed.data.language)
                prof.language = parsed.data.language;
            prof.updated_at = new Date().toISOString();
        }
        writeLocalStore(store);
        res.json(appSet);
    });
    // 8. Reminders CRUD + Complete + Snooze
    router.post('/reminders', async (req, res) => {
        const owner = req.owner;
        const parsed = reminderInputSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reminder' });
            return;
        }
        const input = parsed.data;
        let dueAtUtc;
        try {
            dueAtUtc = localDateTimeToUtcIso(input.due_date, input.due_time, input.timezone);
        }
        catch (err) {
            res.status(400).json({
                error: err instanceof Error ? err.message : 'Invalid date or time.',
            });
            return;
        }
        const nowIso = new Date().toISOString();
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            const admin = getSupabaseAdmin();
            const { data: created, error } = await admin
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
            // Build schedule slots in Supabase
            const dummyStore = readLocalStore();
            regenerateSchedulesForReminder(dummyStore, created);
            const createdSlots = dummyStore.reminder_schedules.filter((s) => s.reminder_id === created.id);
            if (createdSlots.length > 0) {
                await admin.from('reminder_schedules').insert(createdSlots.map((s) => ({
                    owner_id: owner.id,
                    reminder_id: created.id,
                    offset_minutes: s.offset_minutes,
                    scheduled_at_utc: s.scheduled_at_utc,
                    idempotency_key: s.idempotency_key,
                    status: 'Pending',
                })));
            }
            res.status(201).json(created);
            return;
        }
        const store = readLocalStore();
        const newReminder = {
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
    router.patch('/reminders/:id', async (req, res) => {
        const owner = req.owner;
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
            const admin = getSupabaseAdmin();
            const { data: existing } = await admin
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
            const dueAtUtc = localDateTimeToUtcIso(nextDate, nextTime, nextTz);
            const { data: updated, error } = await admin
                .from('reminders')
                .update({
                ...parsed.data,
                due_time: nextTime,
                due_at_utc: dueAtUtc,
            })
                .eq('id', id)
                .eq('owner_id', owner.id)
                .select('*')
                .single();
            if (error) {
                res.status(500).json({ error: error.message });
                return;
            }
            res.json(updated);
            return;
        }
        const store = readLocalStore();
        const existing = store.reminders.find((r) => r.id === id && r.owner_id === owner.id);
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
        }
        catch (err) {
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
    router.delete('/reminders/:id', async (req, res) => {
        const owner = req.owner;
        const { id } = req.params;
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            const admin = getSupabaseAdmin();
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
        store.reminders = store.reminders.filter((r) => !(r.id === id && r.owner_id === owner.id));
        store.reminder_schedules = store.reminder_schedules.filter((s) => s.reminder_id !== id);
        if (store.reminders.length === before) {
            res.status(404).json({ error: 'Reminder not found.' });
            return;
        }
        writeLocalStore(store);
        res.json({ deleted: true });
    });
    router.post('/reminders/:id/complete', async (req, res) => {
        const owner = req.owner;
        const { id } = req.params;
        const nowIso = new Date().toISOString();
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            const admin = getSupabaseAdmin();
            const { data: existing } = await admin
                .from('reminders')
                .select('*')
                .eq('id', id)
                .eq('owner_id', owner.id)
                .maybeSingle();
            if (!existing) {
                res.status(404).json({ error: 'Reminder not found.' });
                return;
            }
            const { data: completed, error } = await admin
                .from('reminders')
                .update({ status: 'completed', completed_at: nowIso })
                .eq('id', id)
                .eq('owner_id', owner.id)
                .select('*')
                .single();
            if (error) {
                res.status(500).json({ error: error.message });
                return;
            }
            await admin
                .from('reminder_schedules')
                .update({ status: 'Cancelled' })
                .eq('reminder_id', id)
                .in('status', ['Pending', 'Failed']);
            res.json({ completed, nextOccurrence: null });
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
    router.post('/reminders/:id/snooze', async (req, res) => {
        const owner = req.owner;
        const { id } = req.params;
        const parsed = z
            .object({ minutes: z.number().int().min(1).max(1440).default(10) })
            .safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Invalid snooze minutes.' });
            return;
        }
        const snoozeUntil = new Date(Date.now() + parsed.data.minutes * 60_000).toISOString();
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            const admin = getSupabaseAdmin();
            const { data: updated, error } = await admin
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
    router.put('/prayers/settings', async (req, res) => {
        const owner = req.owner;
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
            const admin = getSupabaseAdmin();
            const { data, error } = await admin
                .from('prayer_settings')
                .upsert({ owner_id: owner.id, ...parsed.data }, { onConflict: 'owner_id' })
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
        }
        else {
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
    router.post('/prayers/toggle', async (req, res) => {
        const owner = req.owner;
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
            const admin = getSupabaseAdmin();
            const { data: settings } = await admin
                .from('prayer_settings')
                .select('*')
                .eq('owner_id', owner.id)
                .single();
            const mapTimes = {
                Fajr: { azan: settings.fajr_time, jamaat: settings.fajr_jamaat },
                Dhuhr: { azan: settings.dhuhr_time, jamaat: settings.dhuhr_jamaat },
                Asr: { azan: settings.asr_time, jamaat: settings.asr_jamaat },
                Maghrib: { azan: settings.maghrib_time, jamaat: settings.maghrib_jamaat },
                Isha: { azan: settings.isha_time, jamaat: settings.isha_jamaat },
            };
            const t = mapTimes[parsed.data.prayer_name];
            const { data, error } = await admin
                .from('prayer_times')
                .upsert({
                owner_id: owner.id,
                prayer_date: parsed.data.prayer_date,
                prayer_name: parsed.data.prayer_name,
                azan_time: t.azan,
                jamaat_time: t.jamaat,
                completed: parsed.data.completed,
                completed_at: parsed.data.completed ? nowIso : null,
                notes: parsed.data.notes || '',
            }, { onConflict: 'owner_id,prayer_date,prayer_name' })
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
        const row = store.prayer_times.find((pt) => pt.owner_id === owner.id &&
            pt.prayer_date === parsed.data.prayer_date &&
            pt.prayer_name === parsed.data.prayer_name);
        if (!row) {
            res.status(404).json({ error: 'Prayer entry not found.' });
            return;
        }
        row.completed = parsed.data.completed;
        row.completed_at = parsed.data.completed ? nowIso : null;
        if (parsed.data.notes !== undefined)
            row.notes = parsed.data.notes;
        row.updated_at = nowIso;
        writeLocalStore(store);
        res.json(row);
    });
    // 10. Habits & Routine Tracker
    router.post('/habits', async (req, res) => {
        const owner = req.owner;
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
            const admin = getSupabaseAdmin();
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
        const habit = {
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
    router.delete('/habits/:id', async (req, res) => {
        const owner = req.owner;
        const { id } = req.params;
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            const admin = getSupabaseAdmin();
            await admin.from('habits').delete().eq('id', id).eq('owner_id', owner.id);
            res.json({ deleted: true });
            return;
        }
        const store = readLocalStore();
        store.habits = store.habits.filter((h) => !(h.id === id && h.owner_id === owner.id));
        store.habit_logs = store.habit_logs.filter((l) => l.habit_id !== id);
        writeLocalStore(store);
        res.json({ deleted: true });
    });
    router.post('/habits/:id/toggle', async (req, res) => {
        const owner = req.owner;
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
            const admin = getSupabaseAdmin();
            const { data, error } = await admin
                .from('habit_logs')
                .upsert({
                owner_id: owner.id,
                habit_id: id,
                log_date: parsed.data.log_date,
                completed: parsed.data.completed,
            }, { onConflict: 'habit_id,log_date' })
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
        let log = store.habit_logs.find((l) => l.owner_id === owner.id &&
            l.habit_id === id &&
            l.log_date === parsed.data.log_date);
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
        }
        else {
            log.completed = parsed.data.completed;
            log.updated_at = nowIso;
        }
        writeLocalStore(store);
        res.json(log);
    });
    // 11. Web Push Subscriptions & Test Delivery
    router.post('/push/subscribe', async (req, res) => {
        const owner = req.owner;
        const parsed = pushSubscriptionSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Invalid PushSubscription object.' });
            return;
        }
        const userAgent = String(req.headers['user-agent'] || '').slice(0, 300);
        const nowIso = new Date().toISOString();
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            const admin = getSupabaseAdmin();
            const { data, error } = await admin
                .from('notification_subscriptions')
                .upsert({
                owner_id: owner.id,
                endpoint: parsed.data.endpoint,
                p256dh: parsed.data.keys.p256dh,
                auth: parsed.data.keys.auth,
                device_label: parsed.data.device_label,
                user_agent: userAgent,
                is_active: true,
                failure_reason: null,
            }, { onConflict: 'endpoint' })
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
        let existing = store.notification_subscriptions.find((s) => s.owner_id === owner.id && s.endpoint === parsed.data.endpoint);
        if (existing) {
            existing.p256dh = parsed.data.keys.p256dh;
            existing.auth = parsed.data.keys.auth;
            existing.device_label = parsed.data.device_label;
            existing.user_agent = userAgent;
            existing.is_active = true;
            existing.failure_reason = null;
            existing.updated_at = nowIso;
        }
        else {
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
    router.delete('/push/unsubscribe', async (req, res) => {
        const owner = req.owner;
        const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            const admin = getSupabaseAdmin();
            const query = admin
                .from('notification_subscriptions')
                .delete()
                .eq('owner_id', owner.id);
            if (endpoint)
                query.eq('endpoint', endpoint);
            await query;
            res.json({ ok: true });
            return;
        }
        const store = readLocalStore();
        store.notification_subscriptions = store.notification_subscriptions.filter((s) => !(s.owner_id === owner.id && (!endpoint || s.endpoint === endpoint)));
        writeLocalStore(store);
        res.json({ ok: true });
    });
    router.post('/push/test', async (req, res) => {
        const owner = req.owner;
        const caps = getSystemCapabilities();
        const nowIso = new Date().toISOString();
        const title = 'MyTime Test Notification';
        const message = 'Web Push server-side delivery check from MyTime.';
        if (!caps.vapidConfigured) {
            const errMsg = 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not configured on the server. Configure them in Environment Variables to send Web Push notifications.';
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
            const admin = getSupabaseAdmin();
            const { data: subs } = await admin
                .from('notification_subscriptions')
                .select('*')
                .eq('owner_id', owner.id)
                .eq('is_active', true);
            const list = (subs || []);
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
                if (result.ok)
                    sent += 1;
                else
                    lastError = result.error || 'Push delivery failed';
                await admin.from('notification_logs').insert({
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
        const activeSubs = store.notification_subscriptions.filter((s) => s.owner_id === owner.id && s.is_active);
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
            }
            else {
                lastError = result.error || 'Push failed';
                sub.last_failure_at = nowIso;
                sub.failure_reason = lastError;
                if (result.expired)
                    sub.is_active = false;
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
    // 12. Notification Center Operations
    router.post('/notifications/dispatch-now', async (req, res) => {
        const owner = req.owner;
        try {
            const summary = await runNotificationDispatcher({
                ownerIdFilter: owner.id,
            });
            res.json(summary);
        }
        catch (err) {
            res.status(500).json({
                error: err instanceof Error ? err.message : 'Manual dispatch failed.',
            });
        }
    });
    router.post('/notifications/retry/:scheduleId', async (req, res) => {
        const owner = req.owner;
        const { scheduleId } = req.params;
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            const admin = getSupabaseAdmin();
            await admin
                .from('reminder_schedules')
                .update({ status: 'Pending', retry_count: 0, last_error: null })
                .eq('id', scheduleId)
                .eq('owner_id', owner.id);
            const summary = await runNotificationDispatcher({ ownerIdFilter: owner.id });
            res.json(summary);
            return;
        }
        const store = readLocalStore();
        const sch = store.reminder_schedules.find((s) => s.id === scheduleId && s.owner_id === owner.id);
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
    router.delete('/notifications/history', async (req, res) => {
        const owner = req.owner;
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            const admin = getSupabaseAdmin();
            await admin.from('notification_logs').delete().eq('owner_id', owner.id);
            res.json({ cleared: true });
            return;
        }
        const store = readLocalStore();
        store.notification_logs = store.notification_logs.filter((l) => l.owner_id !== owner.id);
        writeLocalStore(store);
        res.json({ cleared: true });
    });
    // 13. Backup Export & Validated Restore
    router.get('/backup/export', async (req, res) => {
        const owner = req.owner;
        const caps = getSystemCapabilities();
        if (caps.supabaseConfigured) {
            const admin = getSupabaseAdmin();
            const [{ data: profile }, { data: categories }, { data: reminders }, { data: prayerSettings }, { data: prayerTimes }, { data: habits }, { data: habitLogs }, { data: appSettings },] = await Promise.all([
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
                profile: profile || {},
                categories: categories || [],
                reminders: reminders || [],
                prayer_settings: prayerSettings || null,
                prayer_times: prayerTimes || [],
                habits: habits || [],
                habit_logs: habitLogs || [],
                app_settings: appSettings || null,
            });
            res.json(payload);
            return;
        }
        const store = readLocalStore();
        const payload = buildBackupPayload({
            profile: store.profiles.find((p) => p.id === owner.id) || {},
            categories: store.categories.filter((c) => c.owner_id === owner.id),
            reminders: store.reminders.filter((r) => r.owner_id === owner.id),
            prayer_settings: store.prayer_settings.find((p) => p.owner_id === owner.id) || null,
            prayer_times: store.prayer_times.filter((pt) => pt.owner_id === owner.id),
            habits: store.habits.filter((h) => h.owner_id === owner.id),
            habit_logs: store.habit_logs.filter((hl) => hl.owner_id === owner.id),
            app_settings: store.app_settings.find((s) => s.owner_id === owner.id) || null,
        });
        res.json(payload);
    });
    router.post('/backup/restore', async (req, res) => {
        const owner = req.owner;
        const raw = typeof req.body?.raw === 'string'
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
            const admin = getSupabaseAdmin();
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
                await admin.from('reminders').upsert(backup.reminders.map((r) => ({
                    ...r,
                    owner_id: owner.id,
                    updated_at: nowIso,
                })));
            }
            if (backup.habits.length > 0) {
                await admin.from('habits').upsert(backup.habits.map((h) => ({ ...h, owner_id: owner.id })));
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
        store.reminder_schedules = store.reminder_schedules.filter((s) => s.owner_id !== owner.id);
        for (const r of backup.reminders) {
            const restoredRem = {
                ...r,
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
                ...h,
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
    return router;
}
