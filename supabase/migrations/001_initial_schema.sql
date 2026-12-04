-- MyTime – Smart Reminder & Life Planner
-- Migration 001: Complete Relational Schema, Indexes, RLS Policies, and Atomic Notification Claiming

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper function for updated_at timestamps
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. profiles (Single Owner / Admin)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL DEFAULT 'Owner',
  role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner')),
  timezone TEXT NOT NULL DEFAULT 'Asia/Dhaka',
  language TEXT NOT NULL DEFAULT 'bn' CHECK (language IN ('bn', 'en')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. categories
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_bn TEXT,
  icon TEXT NOT NULL DEFAULT 'tag',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, name)
);

-- 3. reminders
CREATE TABLE IF NOT EXISTS public.reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category_name TEXT NOT NULL DEFAULT 'General',
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  due_date DATE NOT NULL,
  due_time TIME NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Dhaka',
  due_at_utc TIMESTAMPTZ NOT NULL,
  repeat_type TEXT NOT NULL DEFAULT 'none' CHECK (repeat_type IN ('none', 'daily', 'weekly', 'monthly', 'yearly', 'custom')),
  repeat_interval INTEGER NOT NULL DEFAULT 1 CHECK (repeat_interval >= 1),
  repeat_unit TEXT DEFAULT 'days' CHECK (repeat_unit IN ('days', 'weeks', 'months', 'years')),
  repeat_weekdays INTEGER[] DEFAULT '{}',
  advance_minutes INTEGER[] NOT NULL DEFAULT '{0}',
  sound_preference TEXT NOT NULL DEFAULT 'default',
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'snoozed', 'cancelled')),
  snoozed_until_utc TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  recovery_policy TEXT NOT NULL DEFAULT 'skip_if_stale' CHECK (recovery_policy IN ('send_within_window', 'skip_if_stale', 'reschedule_next')),
  recovery_window_minutes INTEGER NOT NULL DEFAULT 120,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. reminder_schedules (Individual UTC Trigger Slots per Reminder)
CREATE TABLE IF NOT EXISTS public.reminder_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reminder_id UUID NOT NULL REFERENCES public.reminders(id) ON DELETE CASCADE,
  offset_minutes INTEGER NOT NULL DEFAULT 0 CHECK (offset_minutes >= 0),
  scheduled_at_utc TIMESTAMPTZ NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  delivery_identifier UUID NOT NULL DEFAULT gen_random_uuid(),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Processing', 'Sent', 'Failed', 'Expired', 'Cancelled')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  last_error TEXT,
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. notification_subscriptions (Web Push Endpoints)
CREATE TABLE IF NOT EXISTS public.notification_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device_label TEXT NOT NULL DEFAULT 'Browser Device',
  user_agent TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_success_at TIMESTAMPTZ,
  last_failure_at TIMESTAMPTZ,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. notification_logs (Delivery History & Audit)
CREATE TABLE IF NOT EXISTS public.notification_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reminder_id UUID REFERENCES public.reminders(id) ON DELETE SET NULL,
  schedule_id UUID REFERENCES public.reminder_schedules(id) ON DELETE SET NULL,
  subscription_id UUID REFERENCES public.notification_subscriptions(id) ON DELETE SET NULL,
  delivery_identifier UUID NOT NULL DEFAULT gen_random_uuid(),
  idempotency_key TEXT,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  scheduled_time_utc TIMESTAMPTZ NOT NULL,
  delivery_status TEXT NOT NULL CHECK (delivery_status IN ('Pending', 'Processing', 'Sent', 'Failed', 'Expired', 'Cancelled')),
  provider_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  http_status INTEGER,
  error_info TEXT,
  retry_attempt INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. prayer_settings
CREATE TABLE IF NOT EXISTS public.prayer_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  fajr_time TIME NOT NULL DEFAULT '05:05',
  fajr_jamaat TIME NOT NULL DEFAULT '05:25',
  dhuhr_time TIME NOT NULL DEFAULT '12:05',
  dhuhr_jamaat TIME NOT NULL DEFAULT '12:30',
  asr_time TIME NOT NULL DEFAULT '15:35',
  asr_jamaat TIME NOT NULL DEFAULT '16:00',
  maghrib_time TIME NOT NULL DEFAULT '17:20',
  maghrib_jamaat TIME NOT NULL DEFAULT '17:30',
  isha_time TIME NOT NULL DEFAULT '18:45',
  isha_jamaat TIME NOT NULL DEFAULT '19:15',
  fajr_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  dhuhr_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  asr_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  maghrib_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  isha_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  advance_minutes INTEGER NOT NULL DEFAULT 10,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. prayer_times (Daily Prayer Completion & History)
CREATE TABLE IF NOT EXISTS public.prayer_times (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  prayer_date DATE NOT NULL,
  prayer_name TEXT NOT NULL CHECK (prayer_name IN ('Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha')),
  azan_time TIME NOT NULL,
  jamaat_time TIME NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, prayer_date, prayer_name)
);

-- 9. habits
CREATE TABLE IF NOT EXISTS public.habits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  frequency TEXT NOT NULL DEFAULT 'daily' CHECK (frequency IN ('daily', 'weekly', 'monthly')),
  target_time TIME,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. habit_logs
CREATE TABLE IF NOT EXISTS public.habit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  habit_id UUID NOT NULL REFERENCES public.habits(id) ON DELETE CASCADE,
  log_date DATE NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (habit_id, log_date)
);

-- 11. app_settings
CREATE TABLE IF NOT EXISTS public.app_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sound_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  default_sound TEXT NOT NULL DEFAULT 'default',
  default_advance_minutes INTEGER NOT NULL DEFAULT 10,
  default_priority TEXT NOT NULL DEFAULT 'medium' CHECK (default_priority IN ('low', 'medium', 'high')),
  timezone TEXT NOT NULL DEFAULT 'Asia/Dhaka',
  language TEXT NOT NULL DEFAULT 'bn' CHECK (language IN ('bn', 'en')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for fast Scheduler & Dashboard queries
CREATE INDEX IF NOT EXISTS idx_reminders_owner_due ON public.reminders (owner_id, due_at_utc);
CREATE INDEX IF NOT EXISTS idx_schedules_due_status ON public.reminder_schedules (status, scheduled_at_utc);
CREATE INDEX IF NOT EXISTS idx_logs_owner_created ON public.notification_logs (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_subs_owner_active ON public.notification_subscriptions (owner_id, is_active);
CREATE INDEX IF NOT EXISTS idx_prayer_times_owner_date ON public.prayer_times (owner_id, prayer_date);
CREATE INDEX IF NOT EXISTS idx_habit_logs_owner_date ON public.habit_logs (owner_id, log_date);

-- Updated_at Triggers
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'profiles', 'categories', 'reminders', 'reminder_schedules',
    'notification_subscriptions', 'notification_logs', 'prayer_settings',
    'prayer_times', 'habits', 'habit_logs', 'app_settings'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%s', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%s FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()', t, t);
  END LOOP;
END $$;

-- Table privileges and schema grants
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL ROUTINES IN SCHEMA public TO postgres, anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON ROUTINES TO postgres, anon, authenticated, service_role;

-- Row Level Security (RLS): Owner-Only Access
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminder_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_times ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.habits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.habit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner full access profiles" ON public.profiles;
CREATE POLICY "Owner full access profiles" ON public.profiles
  FOR ALL USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Owner full access categories" ON public.categories;
CREATE POLICY "Owner full access categories" ON public.categories
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access reminders" ON public.reminders;
CREATE POLICY "Owner full access reminders" ON public.reminders
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access reminder_schedules" ON public.reminder_schedules;
CREATE POLICY "Owner full access reminder_schedules" ON public.reminder_schedules
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access notification_subscriptions" ON public.notification_subscriptions;
CREATE POLICY "Owner full access notification_subscriptions" ON public.notification_subscriptions
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access notification_logs" ON public.notification_logs;
CREATE POLICY "Owner full access notification_logs" ON public.notification_logs
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access prayer_settings" ON public.prayer_settings;
CREATE POLICY "Owner full access prayer_settings" ON public.prayer_settings
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access prayer_times" ON public.prayer_times;
CREATE POLICY "Owner full access prayer_times" ON public.prayer_times
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access habits" ON public.habits;
CREATE POLICY "Owner full access habits" ON public.habits
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access habit_logs" ON public.habit_logs;
CREATE POLICY "Owner full access habit_logs" ON public.habit_logs
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access app_settings" ON public.app_settings;
CREATE POLICY "Owner full access app_settings" ON public.app_settings
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

-- Atomic Notification Claiming RPC (Prevents Duplicate Delivery across Concurrent Cron Runs)
CREATE OR REPLACE FUNCTION public.claim_due_notifications(p_now TIMESTAMPTZ, p_limit INTEGER DEFAULT 50)
RETURNS SETOF public.reminder_schedules
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  WITH claimed AS (
    SELECT rs.id
    FROM public.reminder_schedules rs
    JOIN public.reminders r ON r.id = rs.reminder_id
    WHERE (
      rs.status = 'Pending'
      OR (rs.status = 'Failed' AND rs.retry_count < rs.max_retries)
    )
      AND rs.scheduled_at_utc <= p_now
      AND r.is_enabled = TRUE
      AND r.status IN ('pending', 'snoozed')
    ORDER BY rs.scheduled_at_utc ASC
    LIMIT p_limit
    FOR UPDATE OF rs SKIP LOCKED
  )
  UPDATE public.reminder_schedules rs
  SET status = 'Processing',
      claimed_at = p_now,
      updated_at = p_now
  FROM claimed
  WHERE rs.id = claimed.id
  RETURNING rs.*;
END;
$$;
