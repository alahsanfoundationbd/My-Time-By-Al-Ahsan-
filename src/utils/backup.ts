import { z } from 'zod';
import type { MyTimeBackupPayload } from '../types/mytime.js';

const reminderSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(300),
  description: z.string().max(2000).default(''),
  category_name: z.string().min(1).max(100).default('General'),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  due_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  timezone: z.string().min(1).default('Asia/Dhaka'),
  due_at_utc: z.string().min(1),
  repeat_type: z.enum(['none', 'daily', 'weekly', 'monthly', 'yearly', 'custom']).default('none'),
  repeat_interval: z.number().int().min(1).default(1),
  repeat_unit: z.enum(['days', 'weeks', 'months', 'years']).default('days'),
  repeat_weekdays: z.array(z.number().int().min(0).max(6)).default([]),
  advance_minutes: z.array(z.number().int().min(0)).default([0]),
  sound_preference: z.enum(['default', 'chime', 'bell', 'silent']).default('default'),
  is_enabled: z.boolean().default(true),
  status: z.enum(['pending', 'completed', 'snoozed', 'cancelled']).default('pending'),
  snoozed_until_utc: z.string().nullable().default(null),
  completed_at: z.string().nullable().default(null),
  recovery_policy: z.enum(['send_within_window', 'skip_if_stale', 'reschedule_next']).default('skip_if_stale'),
  recovery_window_minutes: z.number().int().min(1).default(120),
});

const categorySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(100),
  name_bn: z.string().optional(),
  icon: z.string().default('tag'),
  is_default: z.boolean().default(false),
});

const prayerSettingsSchema = z.object({
  fajr_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  fajr_jamaat: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  dhuhr_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  dhuhr_jamaat: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  asr_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  asr_jamaat: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  maghrib_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  maghrib_jamaat: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  isha_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  isha_jamaat: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  fajr_enabled: z.boolean(),
  dhuhr_enabled: z.boolean(),
  asr_enabled: z.boolean(),
  maghrib_enabled: z.boolean(),
  isha_enabled: z.boolean(),
  advance_minutes: z.number().int().min(0).max(120),
});

const habitSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  target_time: z.string().nullable().default(null),
  is_active: z.boolean().default(true),
});

const habitLogSchema = z.object({
  id: z.string().min(1),
  habit_id: z.string().min(1),
  log_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  completed: z.boolean(),
});

const prayerTimeLogSchema = z.object({
  id: z.string().min(1),
  prayer_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  prayer_name: z.enum(['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']),
  azan_time: z.string(),
  jamaat_time: z.string(),
  completed: z.boolean(),
  completed_at: z.string().nullable().default(null),
  notes: z.string().default(''),
});

const appSettingsSchema = z.object({
  notifications_enabled: z.boolean(),
  sound_enabled: z.boolean(),
  default_sound: z.enum(['default', 'chime', 'bell', 'silent']),
  default_advance_minutes: z.number().int().min(0),
  default_priority: z.enum(['low', 'medium', 'high']),
  timezone: z.string().min(1),
  language: z.enum(['bn', 'en']),
});

export const backupPayloadSchema = z.object({
  version: z.literal('1.0'),
  exported_at: z.string().min(1),
  app: z.literal('MyTime'),
  profile: z
    .object({
      full_name: z.string().optional(),
      timezone: z.string().optional(),
      language: z.enum(['bn', 'en']).optional(),
    })
    .optional()
    .default({}),
  categories: z.array(categorySchema),
  reminders: z.array(reminderSchema),
  prayer_settings: prayerSettingsSchema.nullable(),
  prayer_times: z.array(prayerTimeLogSchema).default([]),
  habits: z.array(habitSchema),
  habit_logs: z.array(habitLogSchema).default([]),
  app_settings: appSettingsSchema.nullable(),
});

export type ValidatedBackupPayload = z.infer<typeof backupPayloadSchema>;

export function validateBackupJson(rawText: string): {
  ok: true;
  data: ValidatedBackupPayload;
} | {
  ok: false;
  error: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax in backup file.' };
  }

  const result = backupPayloadSchema.safeParse(parsed);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const path = firstIssue?.path.join('.') || 'root';
    return {
      ok: false,
      error: `Backup validation failed at "${path}": ${firstIssue?.message ?? 'Invalid schema'}`,
    };
  }

  return { ok: true, data: result.data };
}

export function buildBackupPayload(input: Omit<MyTimeBackupPayload, 'version' | 'app' | 'exported_at'>): MyTimeBackupPayload {
  return {
    version: '1.0',
    app: 'MyTime',
    exported_at: new Date().toISOString(),
    ...input,
  };
}
