import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AppSettings,
  Category,
  DeliveryStatus,
  Habit,
  HabitLog,
  NotificationLog,
  NotificationSubscription,
  OverviewSettings,
  Task,
  OverviewSlide,
  PrayerName,
  PrayerSettings,
  PrayerTimeLog,
  Profile,
  Reminder,
  ReminderSchedule,
  SystemCapabilities,
} from '../types/mytime.js';
import {
  buildScheduleSlots,
  computeNextOccurrence,
  getTodayDateInTimezone,
  localDateTimeToUtcIso,
} from '../utils/timezone.js';

export interface LocalDbSchema {
  ownerAuth: {
    id: string;
    email: string;
    passwordHash: string; // salt:hash via scrypt
  } | null;
  users?: Array<{
    id: string;
    email: string;
    passwordHash: string;
    fullName: string;
    role: 'owner' | 'user';
    avatarUrl?: string | null;
  }>;
  profiles: Profile[];
  categories: Category[];
  reminders: Reminder[];
  reminder_schedules: ReminderSchedule[];
  notification_subscriptions: NotificationSubscription[];
  notification_logs: NotificationLog[];
  prayer_settings: PrayerSettings[];
  prayer_times: PrayerTimeLog[];
  habits: Habit[];
  habit_logs: HabitLog[];
  app_settings: AppSettings[];
  overview_slides: OverviewSlide[];
  overview_settings: OverviewSettings[];
  tasks?: Task[];
}

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'mytime-data')
  : path.resolve(process.cwd(), '.data');
const DATA_FILE = path.join(DATA_DIR, 'mytime-store.json');

const globalForSession = globalThis as unknown as {
  __mytimeSessionSecret?: string;
};
if (!globalForSession.__mytimeSessionSecret) {
  globalForSession.__mytimeSessionSecret =
    process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
}
const SESSION_SECRET = globalForSession.__mytimeSessionSecret;

export function getSystemCapabilities(): SystemCapabilities {
  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supabaseAnon =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '';
  const supabaseService = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const vapidPublic = process.env.VAPID_PUBLIC_KEY || '';
  const vapidPrivate = process.env.VAPID_PRIVATE_KEY || '';
  const cronSecret = process.env.CRON_SECRET || '';

  const supabaseConfigured = Boolean(
    supabaseUrl && supabaseAnon && supabaseService
  );
  const vapidConfigured = Boolean(vapidPublic && vapidPrivate);

  return {
    supabaseConfigured,
    supabaseUrl: supabaseConfigured ? supabaseUrl : null,
    supabaseAnonKey: supabaseConfigured ? supabaseAnon : null,
    vapidConfigured,
    vapidPublicKey: vapidConfigured ? vapidPublic : null,
    cronConfigured: Boolean(cronSecret),
    storageMode: supabaseConfigured ? 'supabase' : 'local',
  };
}

export function inspectJwtRole(token: string): string | null {
  try {
    const parts = token.split('.');
    if (parts.length >= 2) {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf8'));
      return typeof payload.role === 'string' ? payload.role : null;
    }
  } catch {
    // ignore malformed tokens
  }
  return null;
}

let cachedSupabaseAdmin: SupabaseClient | null = null;
export function getSupabaseAdmin(): SupabaseClient | null {
  const caps = getSystemCapabilities();
  if (!caps.supabaseConfigured) return null;
  if (cachedSupabaseAdmin) return cachedSupabaseAdmin;
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const role = inspectJwtRole(serviceKey);
  if (role === 'anon') {
    console.warn(
      '[MyTime Supabase Admin] WARNING: SUPABASE_SERVICE_ROLE_KEY is configured with role "anon"! ' +
        'Please replace it with the secret "service_role" key in Vercel Project Settings.'
    );
  }
  cachedSupabaseAdmin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedSupabaseAdmin;
}

export function getSupabaseScopedClient(userToken?: string | null): SupabaseClient | null {
  const caps = getSystemCapabilities();
  const url =
    caps.supabaseUrl ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    '';
  const anonKey =
    caps.supabaseAnonKey ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '';

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const serviceRole = inspectJwtRole(serviceKey);

  // If user token is available and serviceKey is missing or wrongly configured as anon key,
  // scope the Supabase client directly to the authenticated user's JWT.
  if (userToken && url && anonKey && (serviceRole !== 'service_role' || !caps.supabaseConfigured)) {
    return createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        headers: {
          Authorization: `Bearer ${userToken}`,
        },
      },
    });
  }

  return getSupabaseAdmin();
}

export function getSupabasePublicClient(): SupabaseClient | null {
  const caps = getSystemCapabilities();
  if (!caps.supabaseConfigured || !caps.supabaseUrl || !caps.supabaseAnonKey) {
    return null;
  }
  return createClient(caps.supabaseUrl, caps.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(originalHex, 'hex');
  if (derived.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derived, originalBuf);
}

export function signSessionToken(payload: {
  ownerId: string;
  email: string;
  exp: number;
}): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifySessionToken(
  token: string
): { ownerId: string; email: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(body)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const decoded = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as { ownerId: string; email: string; exp: number };
    if (!decoded.ownerId || !decoded.email || Date.now() > decoded.exp) {
      return null;
    }
    return { ownerId: decoded.ownerId, email: decoded.email };
  } catch {
    return null;
  }
}

function emptyStore(): LocalDbSchema {
  return {
    ownerAuth: null,
    profiles: [],
    categories: [],
    reminders: [],
    reminder_schedules: [],
    notification_subscriptions: [],
    notification_logs: [],
    prayer_settings: [],
    prayer_times: [],
    habits: [],
    habit_logs: [],
    app_settings: [],
    overview_slides: [],
    overview_settings: [],
    tasks: [],
  };
}

export function readLocalStore(): LocalDbSchema {
  if (!fs.existsSync(DATA_FILE)) {
    return emptyStore();
  }
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalDbSchema>;
    return {
      ...emptyStore(),
      ...parsed,
    };
  } catch {
    return emptyStore();
  }
}

export function writeLocalStore(data: LocalDbSchema): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DATA_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, DATA_FILE);
}

export function seedUserDefaultsInStore(
  store: LocalDbSchema,
  userId: string,
  email: string,
  fullName: string,
  role: 'owner' | 'user' = 'user',
  avatarUrl?: string | null
): void {
  const now = new Date().toISOString();

  const existingProfile = store.profiles.find((p) => p.id === userId);
  if (!existingProfile) {
    store.profiles.push({
      id: userId,
      email,
      full_name: fullName,
      role,
      avatar_url: avatarUrl ?? null,
      timezone: 'Asia/Dhaka',
      language: 'bn',
      created_at: now,
      updated_at: now,
    });
  } else {
    if (avatarUrl && !existingProfile.avatar_url) {
      existingProfile.avatar_url = avatarUrl;
    }
  }

  if (!store.app_settings.some((s) => s.owner_id === userId)) {
    store.app_settings.push({
      id: crypto.randomUUID(),
      owner_id: userId,
      notifications_enabled: true,
      sound_enabled: true,
      default_sound: 'default',
      default_advance_minutes: 10,
      default_priority: 'medium',
      timezone: 'Asia/Dhaka',
      language: 'bn',
      created_at: now,
      updated_at: now,
    });
  }

  if (!store.prayer_settings.some((p) => p.owner_id === userId)) {
    store.prayer_settings.push({
      id: crypto.randomUUID(),
      owner_id: userId,
      fajr_time: '05:05',
      fajr_jamaat: '05:25',
      dhuhr_time: '12:05',
      dhuhr_jamaat: '12:30',
      asr_time: '15:35',
      asr_jamaat: '16:00',
      maghrib_time: '17:20',
      maghrib_jamaat: '17:30',
      isha_time: '18:45',
      isha_jamaat: '19:15',
      fajr_enabled: true,
      dhuhr_enabled: true,
      asr_enabled: true,
      maghrib_enabled: true,
      isha_enabled: true,
      advance_minutes: 10,
      created_at: now,
      updated_at: now,
    });
  }

  const defaultCats: Array<[string, string, string]> = [
    ['General', 'সাধারণ', 'bookmark'],
    ['Work', 'কাজ', 'briefcase'],
    ['Prayer & Ibadah', 'নামাজ ও ইবাদত', 'moon'],
    ['Health', 'স্বাস্থ্য', 'heart'],
    ['Family', 'পরিবার', 'users'],
  ];
  for (const [name, nameBn, icon] of defaultCats) {
    if (!store.categories.some((c) => c.owner_id === userId && c.name === name)) {
      store.categories.push({
        id: crypto.randomUUID(),
        owner_id: userId,
        name,
        name_bn: nameBn,
        icon,
        is_default: true,
        created_at: now,
        updated_at: now,
      });
    }
  }
}

export function seedOwnerDefaultsInStore(
  store: LocalDbSchema,
  ownerId: string,
  email: string,
  fullName: string = 'Owner'
): void {
  seedUserDefaultsInStore(store, ownerId, email, fullName, 'owner');
}


export function syncPrayerLogsForDate(
  store: LocalDbSchema,
  ownerId: string,
  dateStr: string,
  settings: PrayerSettings
): PrayerTimeLog[] {
  const now = new Date().toISOString();
  const prayers: Array<{ name: PrayerName; azan: string; jamaat: string }> = [
    { name: 'Fajr', azan: settings.fajr_time, jamaat: settings.fajr_jamaat },
    { name: 'Dhuhr', azan: settings.dhuhr_time, jamaat: settings.dhuhr_jamaat },
    { name: 'Asr', azan: settings.asr_time, jamaat: settings.asr_jamaat },
    { name: 'Maghrib', azan: settings.maghrib_time, jamaat: settings.maghrib_jamaat },
    { name: 'Isha', azan: settings.isha_time, jamaat: settings.isha_jamaat },
  ];

  for (const p of prayers) {
    const existing = store.prayer_times.find(
      (pt) =>
        pt.owner_id === ownerId &&
        pt.prayer_date === dateStr &&
        pt.prayer_name === p.name
    );
    if (!existing) {
      store.prayer_times.push({
        id: crypto.randomUUID(),
        owner_id: ownerId,
        prayer_date: dateStr,
        prayer_name: p.name,
        azan_time: p.azan,
        jamaat_time: p.jamaat,
        completed: false,
        completed_at: null,
        notes: '',
        created_at: now,
        updated_at: now,
      });
    } else {
      existing.azan_time = p.azan;
      existing.jamaat_time = p.jamaat;
      existing.updated_at = now;
    }
  }

  return store.prayer_times.filter(
    (pt) => pt.owner_id === ownerId && pt.prayer_date === dateStr
  );
}

export function regenerateSchedulesForReminder(
  store: LocalDbSchema,
  reminder: Reminder
): void {
  const nowIso = new Date().toISOString();
  // Cancel pending/failed future schedules for this reminder before rebuilding
  for (const sch of store.reminder_schedules) {
    if (
      sch.reminder_id === reminder.id &&
      (sch.status === 'Pending' || sch.status === 'Failed')
    ) {
      sch.status = 'Cancelled';
      sch.updated_at = nowIso;
    }
  }

  if (!reminder.is_enabled || (reminder.status !== 'pending' && reminder.status !== 'snoozed')) {
    return;
  }

  const targetUtc =
    reminder.status === 'snoozed' && reminder.snoozed_until_utc
      ? reminder.snoozed_until_utc
      : reminder.due_at_utc;

  const offsets =
    reminder.status === 'snoozed' ? [0] : reminder.advance_minutes;

  const slots = buildScheduleSlots({
    reminderId: reminder.id,
    dueAtUtc: targetUtc,
    advanceMinutes: offsets,
  });

  for (const slot of slots) {
    const existingByKey = store.reminder_schedules.find(
      (s) => s.idempotency_key === slot.idempotency_key
    );
    if (existingByKey) {
      if (existingByKey.status === 'Cancelled') {
        existingByKey.status = 'Pending';
        existingByKey.scheduled_at_utc = slot.scheduled_at_utc;
        existingByKey.updated_at = nowIso;
      }
    } else {
      store.reminder_schedules.push({
        id: crypto.randomUUID(),
        owner_id: reminder.owner_id,
        reminder_id: reminder.id,
        offset_minutes: slot.offset_minutes,
        scheduled_at_utc: slot.scheduled_at_utc,
        idempotency_key: slot.idempotency_key,
        delivery_identifier: crypto.randomUUID(),
        status: 'Pending',
        retry_count: 0,
        max_retries: 3,
        last_error: null,
        claimed_at: null,
        sent_at: null,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }
  }
}

export function createNextRecurringReminderLocal(
  store: LocalDbSchema,
  completedReminder: Reminder
): Reminder | null {
  if (completedReminder.repeat_type === 'none') return null;

  const next = computeNextOccurrence({
    due_date: completedReminder.due_date,
    due_time: completedReminder.due_time,
    timezone: completedReminder.timezone,
    repeat_type: completedReminder.repeat_type,
    repeat_interval: completedReminder.repeat_interval,
    repeat_unit: completedReminder.repeat_unit,
    repeat_weekdays: completedReminder.repeat_weekdays,
    afterUtc: new Date(),
  });

  if (!next) return null;

  // Prevent duplicate recurring clone for same title + due_at_utc
  const alreadyExists = store.reminders.some(
    (r) =>
      r.owner_id === completedReminder.owner_id &&
      r.title === completedReminder.title &&
      r.due_at_utc === next.due_at_utc &&
      r.status === 'pending'
  );
  if (alreadyExists) return null;

  const nowIso = new Date().toISOString();
  const nextReminder: Reminder = {
    ...completedReminder,
    id: crypto.randomUUID(),
    due_date: next.due_date,
    due_time: next.due_time,
    due_at_utc: next.due_at_utc,
    status: 'pending',
    snoozed_until_utc: null,
    completed_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  store.reminders.push(nextReminder);
  regenerateSchedulesForReminder(store, nextReminder);
  return nextReminder;
}

export class SupabaseSchemaMissingError extends Error {
  readonly code = 'SUPABASE_SCHEMA_MISSING';
  constructor(
    message = 'Supabase database tables or permissions are not initialized. Run supabase/migrations/004_fix_permissions.sql in your Supabase SQL Editor.'
  ) {
    super(message);
    this.name = 'SupabaseSchemaMissingError';
  }
}

export function isSchemaOrPermissionError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return (
    msg.includes('does not exist') ||
    msg.includes('schema cache') ||
    msg.includes('could not find the table') ||
    msg.includes('permission denied') ||
    msg.includes('insufficient_privilege') ||
    error.code === '42P01' ||
    error.code === '42501' ||
    error.code === 'PGRST205' ||
    error.code === 'PGRST301'
  );
}
export const isMissingTableError = isSchemaOrPermissionError;

export async function ensureSupabaseUserProfile(
  admin: SupabaseClient,
  userId: string,
  email: string,
  userMetadata?: Record<string, unknown> | null
): Promise<Profile> {
  const { data: existing, error: selectError } = await admin
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (selectError) {
    if (isSchemaOrPermissionError(selectError)) {
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
      const isAnon = inspectJwtRole(serviceKey) === 'anon';
      const hint = isAnon
        ? 'SUPABASE_SERVICE_ROLE_KEY is configured with the public "anon" key. Replace it with the secret "service_role" key in Vercel Project Settings.'
        : 'Run supabase/migrations/004_fix_permissions.sql in your Supabase SQL Editor to grant table permissions.';
      throw new SupabaseSchemaMissingError(
        `Database setup or permission error: ${selectError.message}. ${hint}`
      );
    }
    throw new Error(`Failed to query user profile: ${selectError.message}`);
  }

  const configuredOwnerEmail = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
  let isOwner = Boolean(
    configuredOwnerEmail && email.toLowerCase() === configuredOwnerEmail
  );
  if (!isOwner && !existing) {
    const { data: existingOwners } = await admin
      .from('profiles')
      .select('id')
      .eq('role', 'owner')
      .limit(1);
    if (!existingOwners || existingOwners.length === 0) {
      isOwner = true;
    }
  }
  const targetRole: 'owner' | 'user' = isOwner ? 'owner' : 'user';

  const metadataName =
    (typeof userMetadata?.full_name === 'string' && userMetadata.full_name) ||
    (typeof userMetadata?.name === 'string' && userMetadata.name) ||
    (typeof userMetadata?.user_name === 'string' && userMetadata.user_name) ||
    '';
  const metadataAvatar =
    (typeof userMetadata?.avatar_url === 'string' && userMetadata.avatar_url) ||
    (typeof userMetadata?.picture === 'string' && userMetadata.picture) ||
    null;

  let profile: Profile;

  if (existing) {
    profile = existing as Profile;
    const updates: Partial<Profile> = {};
    if (metadataAvatar && !profile.avatar_url) {
      updates.avatar_url = metadataAvatar;
    }
    if (isOwner && profile.role !== 'owner') {
      updates.role = 'owner';
    }
    if (Object.keys(updates).length > 0) {
      const { data: updated } = await admin
        .from('profiles')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', userId)
        .select('*')
        .single();
      if (updated) profile = updated as Profile;
    }
  } else {
    const fallbackName = metadataName || email.split('@')[0] || (isOwner ? 'Owner' : 'User');
    const { data: created, error } = await admin
      .from('profiles')
      .insert({
        id: userId,
        email,
        full_name: fallbackName,
        role: targetRole,
        avatar_url: metadataAvatar,
        timezone: 'Asia/Dhaka',
        language: 'bn',
      })
      .select('*')
      .single();

    if (error) {
      if (isSchemaOrPermissionError(error)) {
        throw new SupabaseSchemaMissingError(
          `Database setup or permission error: ${error.message}. Run supabase/migrations/004_fix_permissions.sql in your Supabase SQL Editor.`
        );
      }
      throw new Error(`Failed to initialize user profile: ${error.message}`);
    }
    profile = created as Profile;
  }

  // Seed default app_settings & prayer_settings & categories if missing
  const [appSetRes, prayerSetRes, catRes] = await Promise.all([
    admin
      .from('app_settings')
      .upsert(
        {
          owner_id: userId,
          timezone: 'Asia/Dhaka',
          language: 'bn',
        },
        { onConflict: 'owner_id', ignoreDuplicates: true }
      ),
    admin
      .from('prayer_settings')
      .upsert({ owner_id: userId }, { onConflict: 'owner_id', ignoreDuplicates: true }),
    admin.from('categories').upsert(
      [
        { owner_id: userId, name: 'General', name_bn: 'সাধারণ', icon: 'bookmark', is_default: true },
        { owner_id: userId, name: 'Work', name_bn: 'কাজ', icon: 'briefcase', is_default: true },
        { owner_id: userId, name: 'Prayer & Ibadah', name_bn: 'নামাজ ও ইবাদত', icon: 'moon', is_default: true },
        { owner_id: userId, name: 'Health', name_bn: 'স্বাস্থ্য', icon: 'heart', is_default: true },
        { owner_id: userId, name: 'Family', name_bn: 'পরিবার', icon: 'users', is_default: true },
      ],
      { onConflict: 'owner_id,name', ignoreDuplicates: true }
    ),
  ]);

  if (
    isSchemaOrPermissionError(appSetRes.error) ||
    isSchemaOrPermissionError(prayerSetRes.error) ||
    isSchemaOrPermissionError(catRes.error)
  ) {
    throw new SupabaseSchemaMissingError(
      'Database tables or permissions missing for settings/categories. Run supabase/migrations/004_fix_permissions.sql in your Supabase SQL Editor.'
    );
  }

  return profile;
}

export const ensureSupabaseOwnerProfile = ensureSupabaseUserProfile;

export function buildPrayerReminderSchedules(
  store: LocalDbSchema,
  ownerId: string,
  settings: PrayerSettings,
  timezone: string
): void {
  const today = getTodayDateInTimezone(timezone);
  const prayerDefs: Array<{ name: PrayerName; time: string; enabled: boolean }> = [
    { name: 'Fajr', time: settings.fajr_time, enabled: settings.fajr_enabled },
    { name: 'Dhuhr', time: settings.dhuhr_time, enabled: settings.dhuhr_enabled },
    { name: 'Asr', time: settings.asr_time, enabled: settings.asr_enabled },
    { name: 'Maghrib', time: settings.maghrib_time, enabled: settings.maghrib_enabled },
    { name: 'Isha', time: settings.isha_time, enabled: settings.isha_enabled },
  ];

  for (const p of prayerDefs) {
    const tagTitle = `Prayer: ${p.name}`;
    const existing = store.reminders.find(
      (r) => r.owner_id === ownerId && r.category_name === 'Prayer & Ibadah' && r.title === tagTitle
    );
    const dueUtc = localDateTimeToUtcIso(today, p.time.slice(0, 5), timezone);
    const nowIso = new Date().toISOString();

    if (existing) {
      existing.due_date = today;
      existing.due_time = p.time.slice(0, 5);
      existing.due_at_utc = dueUtc;
      existing.is_enabled = p.enabled;
      existing.advance_minutes =
        settings.advance_minutes > 0 ? [0, settings.advance_minutes] : [0];
      existing.updated_at = nowIso;
      regenerateSchedulesForReminder(store, existing);
    } else if (p.enabled) {
      const rem: Reminder = {
        id: crypto.randomUUID(),
        owner_id: ownerId,
        category_id: null,
        title: tagTitle,
        description: `${p.name} prayer reminder (Azan ${p.time.slice(0, 5)})`,
        category_name: 'Prayer & Ibadah',
        priority: 'high',
        due_date: today,
        due_time: p.time.slice(0, 5),
        timezone,
        due_at_utc: dueUtc,
        repeat_type: 'daily',
        repeat_interval: 1,
        repeat_unit: 'days',
        repeat_weekdays: [],
        advance_minutes:
          settings.advance_minutes > 0 ? [0, settings.advance_minutes] : [0],
        sound_preference: 'default',
        is_enabled: true,
        status: 'pending',
        snoozed_until_utc: null,
        completed_at: null,
        recovery_policy: 'skip_if_stale',
        recovery_window_minutes: 30,
        created_at: nowIso,
        updated_at: nowIso,
      };
      store.reminders.push(rem);
      regenerateSchedulesForReminder(store, rem);
    }
  }
}

export function appendLogEntry(
  store: LocalDbSchema,
  entry: Omit<NotificationLog, 'id' | 'created_at' | 'updated_at'>
): NotificationLog {
  const nowIso = new Date().toISOString();
  const log: NotificationLog = {
    ...entry,
    id: crypto.randomUUID(),
    created_at: nowIso,
    updated_at: nowIso,
  };
  store.notification_logs.unshift(log);
  // Keep latest 500 logs in local store
  if (store.notification_logs.length > 500) {
    store.notification_logs = store.notification_logs.slice(0, 500);
  }
  return log;
}

export function updateScheduleStatusLocal(
  store: LocalDbSchema,
  scheduleId: string,
  status: DeliveryStatus,
  error?: string | null
): void {
  const sch = store.reminder_schedules.find((s) => s.id === scheduleId);
  if (!sch) return;
  const nowIso = new Date().toISOString();
  sch.status = status;
  sch.last_error = error ?? null;
  sch.updated_at = nowIso;
  if (status === 'Sent') {
    sch.sent_at = nowIso;
  }
  if (status === 'Failed') {
    sch.retry_count += 1;
  }
}

export function isSafeSlideImageUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  if (/^https?:\/\//i.test(trimmed)) return trimmed.length <= 2048;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed.length <= 2_600_000;
  }
  return false;
}

const DEFAULT_SLIDE_TEMPLATES: Array<
  Pick<OverviewSlide, 'title' | 'description' | 'cta_label' | 'cta_tab' | 'image_url'>
> = [
  {
    title: 'MyTime Smart Planner & Daily Focus',
    description:
      'Organize tasks, prayer times, and daily routines across Bangladesh and global timezones with real-time progress tracking.',
    cta_label: 'View Reminders',
    cta_tab: 'reminders',
    image_url: null,
  },
  {
    title: 'Reliable Background Web Push Alerts',
    description:
      'Advance notifications, snooze scheduling, and recurring reminders delivered to mobile & desktop devices via Service Worker.',
    cta_label: 'Notification Center',
    cta_tab: 'notifications',
    image_url: null,
  },
  {
    title: 'Prayer Times & Habit Consistency',
    description:
      'Track all five daily prayers with Azan and Jamaat alerts alongside your daily, weekly, and monthly personal habits.',
    cta_label: 'Open Prayer Schedule',
    cta_tab: 'prayer',
    image_url: null,
  },
];

export function ensureLocalOverviewDefaults(
  store: LocalDbSchema,
  ownerId: string
): {
  publishedSlides: OverviewSlide[];
  allSlides: OverviewSlide[];
  settings: OverviewSettings;
} {
  if (!Array.isArray(store.overview_slides)) store.overview_slides = [];
  if (!Array.isArray(store.overview_settings)) store.overview_settings = [];

  const nowIso = new Date().toISOString();
  let settings = store.overview_settings[0] || null;
  if (!settings) {
    settings = {
      id: crypto.randomUUID(),
      owner_id: ownerId,
      rotation_interval_seconds: 3,
      auto_play: true,
      show_metrics_overlay: true,
      initialized: true,
      created_at: nowIso,
      updated_at: nowIso,
    };
    store.overview_settings.push(settings);

    if (store.overview_slides.length === 0) {
      DEFAULT_SLIDE_TEMPLATES.forEach((tpl, index) => {
        store.overview_slides.push({
          id: crypto.randomUUID(),
          owner_id: ownerId,
          title: tpl.title,
          description: tpl.description,
          image_url: tpl.image_url,
          cta_label: tpl.cta_label,
          cta_tab: tpl.cta_tab,
          is_enabled: true,
          sort_order: index,
          created_at: nowIso,
          updated_at: nowIso,
        });
      });
    }
  }

  const allSlides = [...store.overview_slides].sort(
    (a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at)
  );
  const publishedSlides = allSlides.filter((s) => s.is_enabled);
  return { publishedSlides, allSlides, settings };
}

export async function syncSupabaseReminderSchedules(
  client: SupabaseClient,
  reminder: Reminder
): Promise<void> {
  const nowIso = new Date().toISOString();
  await client
    .from('reminder_schedules')
    .update({ status: 'Cancelled', updated_at: nowIso })
    .eq('reminder_id', reminder.id)
    .in('status', ['Pending', 'Failed']);

  if (
    !reminder.is_enabled ||
    (reminder.status !== 'pending' && reminder.status !== 'snoozed')
  ) {
    return;
  }

  const targetUtc =
    reminder.status === 'snoozed' && reminder.snoozed_until_utc
      ? reminder.snoozed_until_utc
      : reminder.due_at_utc;

  const offsets =
    reminder.status === 'snoozed' ? [0] : reminder.advance_minutes || [0];

  const slots = buildScheduleSlots({
    reminderId: reminder.id,
    dueAtUtc: targetUtc,
    advanceMinutes: offsets,
  });

  if (slots.length === 0) return;

  await client.from('reminder_schedules').upsert(
    slots.map((s) => ({
      owner_id: reminder.owner_id,
      reminder_id: reminder.id,
      offset_minutes: s.offset_minutes,
      scheduled_at_utc: s.scheduled_at_utc,
      idempotency_key: s.idempotency_key,
      status: 'Pending',
      retry_count: 0,
      last_error: null,
      updated_at: nowIso,
    })),
    { onConflict: 'idempotency_key' }
  );
}

export async function createNextSupabaseRecurringReminder(
  client: SupabaseClient,
  completedReminder: Reminder
): Promise<Reminder | null> {
  if (completedReminder.repeat_type === 'none') return null;

  const next = computeNextOccurrence({
    due_date: completedReminder.due_date,
    due_time: completedReminder.due_time.slice(0, 5),
    timezone: completedReminder.timezone,
    repeat_type: completedReminder.repeat_type,
    repeat_interval: completedReminder.repeat_interval,
    repeat_unit: completedReminder.repeat_unit,
    repeat_weekdays: completedReminder.repeat_weekdays || [],
    afterUtc: new Date(),
  });

  if (!next) return null;

  const { data: existingDup } = await client
    .from('reminders')
    .select('id')
    .eq('owner_id', completedReminder.owner_id)
    .eq('title', completedReminder.title)
    .eq('due_at_utc', next.due_at_utc)
    .eq('status', 'pending')
    .limit(1);

  if (existingDup && existingDup.length > 0) {
    return null;
  }

  const { data: created, error } = await client
    .from('reminders')
    .insert({
      owner_id: completedReminder.owner_id,
      category_id: completedReminder.category_id,
      title: completedReminder.title,
      description: completedReminder.description,
      category_name: completedReminder.category_name,
      priority: completedReminder.priority,
      due_date: next.due_date,
      due_time: next.due_time,
      timezone: completedReminder.timezone,
      due_at_utc: next.due_at_utc,
      repeat_type: completedReminder.repeat_type,
      repeat_interval: completedReminder.repeat_interval,
      repeat_unit: completedReminder.repeat_unit,
      repeat_weekdays: completedReminder.repeat_weekdays || [],
      advance_minutes: completedReminder.advance_minutes || [0],
      sound_preference: completedReminder.sound_preference,
      is_enabled: completedReminder.is_enabled,
      status: 'pending',
      snoozed_until_utc: null,
      completed_at: null,
      recovery_policy: completedReminder.recovery_policy,
      recovery_window_minutes: completedReminder.recovery_window_minutes,
    })
    .select('*')
    .single();

  if (error || !created) return null;
  await syncSupabaseReminderSchedules(client, created as Reminder);
  return created as Reminder;
}

export async function syncSupabasePrayerSchedulesAndLogs(
  client: SupabaseClient,
  ownerId: string,
  settings: PrayerSettings,
  timezone: string
): Promise<PrayerTimeLog[]> {
  const today = getTodayDateInTimezone(timezone);
  const prayers: Array<{
    name: PrayerName;
    azan: string;
    jamaat: string;
    enabled: boolean;
  }> = [
    { name: 'Fajr', azan: settings.fajr_time, jamaat: settings.fajr_jamaat, enabled: settings.fajr_enabled },
    { name: 'Dhuhr', azan: settings.dhuhr_time, jamaat: settings.dhuhr_jamaat, enabled: settings.dhuhr_enabled },
    { name: 'Asr', azan: settings.asr_time, jamaat: settings.asr_jamaat, enabled: settings.asr_enabled },
    { name: 'Maghrib', azan: settings.maghrib_time, jamaat: settings.maghrib_jamaat, enabled: settings.maghrib_enabled },
    { name: 'Isha', azan: settings.isha_time, jamaat: settings.isha_jamaat, enabled: settings.isha_enabled },
  ];

  // Fetch existing today's prayer logs
  const { data: existingLogs } = await client
    .from('prayer_times')
    .select('*')
    .eq('owner_id', ownerId)
    .eq('prayer_date', today);

  const existingLogMap = new Map(
    (existingLogs || []).map((row) => [row.prayer_name as PrayerName, row as PrayerTimeLog])
  );

  for (const p of prayers) {
    const existingLog = existingLogMap.get(p.name);
    if (!existingLog) {
      await client.from('prayer_times').upsert(
        {
          owner_id: ownerId,
          prayer_date: today,
          prayer_name: p.name,
          azan_time: p.azan.slice(0, 5),
          jamaat_time: p.jamaat.slice(0, 5),
          completed: false,
          completed_at: null,
          notes: '',
        },
        { onConflict: 'owner_id,prayer_date,prayer_name' }
      );
    } else {
      await client
        .from('prayer_times')
        .update({
          azan_time: p.azan.slice(0, 5),
          jamaat_time: p.jamaat.slice(0, 5),
        })
        .eq('id', existingLog.id);
    }

    const tagTitle = `Prayer: ${p.name}`;
    const dueTime = p.azan.slice(0, 5);
    const dueUtc = localDateTimeToUtcIso(today, dueTime, timezone);
    const adv = settings.advance_minutes > 0 ? [0, settings.advance_minutes] : [0];

    const { data: existingRem } = await client
      .from('reminders')
      .select('*')
      .eq('owner_id', ownerId)
      .eq('category_name', 'Prayer & Ibadah')
      .eq('title', tagTitle)
      .limit(1)
      .maybeSingle();

    if (existingRem) {
      const { data: updatedRem } = await client
        .from('reminders')
        .update({
          due_date: today,
          due_time: dueTime,
          timezone,
          due_at_utc: dueUtc,
          is_enabled: p.enabled,
          advance_minutes: adv,
          status: 'pending',
        })
        .eq('id', existingRem.id)
        .select('*')
        .single();
      if (updatedRem) {
        await syncSupabaseReminderSchedules(client, updatedRem as Reminder);
      }
    } else if (p.enabled) {
      const { data: createdRem } = await client
        .from('reminders')
        .insert({
          owner_id: ownerId,
          category_id: null,
          title: tagTitle,
          description: `${p.name} prayer reminder (Azan ${dueTime})`,
          category_name: 'Prayer & Ibadah',
          priority: 'high',
          due_date: today,
          due_time: dueTime,
          timezone,
          due_at_utc: dueUtc,
          repeat_type: 'daily',
          repeat_interval: 1,
          repeat_unit: 'days',
          repeat_weekdays: [],
          advance_minutes: adv,
          sound_preference: 'default',
          is_enabled: true,
          status: 'pending',
          recovery_policy: 'skip_if_stale',
          recovery_window_minutes: 30,
        })
        .select('*')
        .single();
      if (createdRem) {
        await syncSupabaseReminderSchedules(client, createdRem as Reminder);
      }
    }
  }

  const { data: refreshedLogs } = await client
    .from('prayer_times')
    .select('*')
    .eq('owner_id', ownerId)
    .eq('prayer_date', today);

  return (refreshedLogs || []) as PrayerTimeLog[];
}

export async function ensureSupabaseOverviewDefaults(
  client: SupabaseClient,
  ownerId: string,
  canSeed: boolean
): Promise<{
  publishedSlides: OverviewSlide[];
  allSlides: OverviewSlide[];
  settings: OverviewSettings;
  schemaMissing?: boolean;
}> {
  const { data: settingsRows, error: setErr } = await client
    .from('overview_settings')
    .select('*')
    .order('created_at', { ascending: true })
    .limit(1);

  if (setErr && isSchemaOrPermissionError(setErr)) {
    const nowIso = new Date().toISOString();
    return {
      publishedSlides: [],
      allSlides: [],
      settings: {
        id: ownerId,
        owner_id: ownerId,
        rotation_interval_seconds: 3,
        auto_play: true,
        show_metrics_overlay: true,
        initialized: false,
        created_at: nowIso,
        updated_at: nowIso,
      },
      schemaMissing: true,
    };
  }

  let settings = (settingsRows?.[0] as OverviewSettings | undefined) || null;
  if (!settings && canSeed) {
    const { data: insertedSettings, error: insSetErr } = await client
      .from('overview_settings')
      .upsert(
        {
          owner_id: ownerId,
          rotation_interval_seconds: 3,
          auto_play: true,
          show_metrics_overlay: true,
          initialized: true,
        },
        { onConflict: 'owner_id' }
      )
      .select('*')
      .single();

    if (!insSetErr && insertedSettings) {
      settings = insertedSettings as OverviewSettings;

      const { count } = await client
        .from('overview_slides')
        .select('id', { count: 'exact', head: true });

      if ((count ?? 0) === 0) {
        await client.from('overview_slides').insert(
          DEFAULT_SLIDE_TEMPLATES.map((tpl, index) => ({
            owner_id: ownerId,
            title: tpl.title,
            description: tpl.description,
            image_url: tpl.image_url,
            cta_label: tpl.cta_label,
            cta_tab: tpl.cta_tab,
            is_enabled: true,
            sort_order: index,
          }))
        );
      }
    }
  }

  const { data: slideRows } = await client
    .from('overview_slides')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });

  const allSlides = (slideRows || []) as OverviewSlide[];
  const publishedSlides = allSlides.filter((s) => s.is_enabled);
  const nowIso = new Date().toISOString();

  return {
    publishedSlides,
    allSlides,
    settings: settings || {
      id: ownerId,
      owner_id: ownerId,
      rotation_interval_seconds: 3,
      auto_play: true,
      show_metrics_overlay: true,
      initialized: false,
      created_at: nowIso,
      updated_at: nowIso,
    },
  };
}

