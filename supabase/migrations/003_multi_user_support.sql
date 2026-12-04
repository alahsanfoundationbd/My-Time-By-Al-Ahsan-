-- MyTime – Smart Reminder & Life Planner
-- Migration 003: Multi-User Architecture & GitHub OAuth Support

-- 0. Grant schema usage and table privileges to all PostgREST roles
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL ROUTINES IN SCHEMA public TO postgres, anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON ROUTINES TO postgres, anon, authenticated, service_role;

-- 1. Update profiles table to support 'user' and 'owner' roles + avatar_url
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check CHECK (role IN ('owner', 'user'));
ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'user';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url TEXT;

-- 2. Automated Onboarding Trigger for New Users (GitHub OAuth & Email Signups)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT;
  v_avatar TEXT;
BEGIN
  -- Extract name from metadata or fallback to email prefix
  v_name := COALESCE(
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'name',
    NEW.raw_user_meta_data->>'user_name',
    SPLIT_PART(NEW.email, '@', 1),
    'MyTime User'
  );

  -- Extract avatar URL from GitHub or OAuth provider metadata
  v_avatar := COALESCE(
    NEW.raw_user_meta_data->>'avatar_url',
    NEW.raw_user_meta_data->>'picture',
    NULL
  );

  -- Insert profile if not exists
  INSERT INTO public.profiles (id, email, full_name, role, avatar_url, timezone, language)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, NEW.id::text || '@mytime.local'),
    v_name,
    'user',
    v_avatar,
    'Asia/Dhaka',
    'bn'
  )
  ON CONFLICT (id) DO UPDATE
  SET
    email = EXCLUDED.email,
    full_name = CASE
      WHEN public.profiles.full_name IS NULL OR public.profiles.full_name = 'Owner' OR public.profiles.full_name = 'MyTime User'
      THEN EXCLUDED.full_name
      ELSE public.profiles.full_name
    END,
    avatar_url = COALESCE(EXCLUDED.avatar_url, public.profiles.avatar_url),
    updated_at = NOW();

  -- Seed default app_settings
  INSERT INTO public.app_settings (owner_id, timezone, language)
  VALUES (NEW.id, 'Asia/Dhaka', 'bn')
  ON CONFLICT (owner_id) DO NOTHING;

  -- Seed default prayer_settings
  INSERT INTO public.prayer_settings (owner_id)
  VALUES (NEW.id)
  ON CONFLICT (owner_id) DO NOTHING;

  -- Seed default categories for this user
  INSERT INTO public.categories (owner_id, name, name_bn, icon, is_default)
  VALUES
    (NEW.id, 'General', 'সাধারণ', 'bookmark', TRUE),
    (NEW.id, 'Work', 'কাজ', 'briefcase', TRUE),
    (NEW.id, 'Prayer & Ibadah', 'নামাজ ও ইবাদত', 'moon', TRUE),
    (NEW.id, 'Health', 'স্বাস্থ্য', 'heart', TRUE),
    (NEW.id, 'Family', 'পরিবার', 'users', TRUE)
  ON CONFLICT (owner_id, name) DO NOTHING;

  RETURN NEW;
END;
$$;

-- Attach trigger to auth.users safely
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Also sync any existing auth.users who do not have a profiles record yet
DO $$
DECLARE
  u RECORD;
BEGIN
  FOR u IN SELECT * FROM auth.users LOOP
    INSERT INTO public.profiles (id, email, full_name, role, timezone, language)
    VALUES (
      u.id,
      COALESCE(u.email, u.id::text || '@mytime.local'),
      COALESCE(u.raw_user_meta_data->>'full_name', SPLIT_PART(u.email, '@', 1), 'User'),
      'user',
      'Asia/Dhaka',
      'bn'
    )
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.app_settings (owner_id, timezone, language)
    VALUES (u.id, 'Asia/Dhaka', 'bn')
    ON CONFLICT (owner_id) DO NOTHING;

    INSERT INTO public.prayer_settings (owner_id)
    VALUES (u.id)
    ON CONFLICT (owner_id) DO NOTHING;

    INSERT INTO public.categories (owner_id, name, name_bn, icon, is_default)
    VALUES
      (u.id, 'General', 'সাধারণ', 'bookmark', TRUE),
      (u.id, 'Work', 'কাজ', 'briefcase', TRUE),
      (u.id, 'Prayer & Ibadah', 'নামাজ ও ইবাদত', 'moon', TRUE),
      (u.id, 'Health', 'স্বাস্থ্য', 'heart', TRUE),
      (u.id, 'Family', 'পরিবার', 'users', TRUE)
    ON CONFLICT (owner_id, name) DO NOTHING;
  END LOOP;
END $$;

-- 3. Idempotent Strict RLS Policies for All Users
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
DROP POLICY IF EXISTS "User full access profiles" ON public.profiles;
CREATE POLICY "User full access profiles" ON public.profiles
  FOR ALL USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Owner full access categories" ON public.categories;
DROP POLICY IF EXISTS "User full access categories" ON public.categories;
CREATE POLICY "User full access categories" ON public.categories
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access reminders" ON public.reminders;
DROP POLICY IF EXISTS "User full access reminders" ON public.reminders;
CREATE POLICY "User full access reminders" ON public.reminders
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access reminder_schedules" ON public.reminder_schedules;
DROP POLICY IF EXISTS "User full access reminder_schedules" ON public.reminder_schedules;
CREATE POLICY "User full access reminder_schedules" ON public.reminder_schedules
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access notification_subscriptions" ON public.notification_subscriptions;
DROP POLICY IF EXISTS "User full access notification_subscriptions" ON public.notification_subscriptions;
CREATE POLICY "User full access notification_subscriptions" ON public.notification_subscriptions
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access notification_logs" ON public.notification_logs;
DROP POLICY IF EXISTS "User full access notification_logs" ON public.notification_logs;
CREATE POLICY "User full access notification_logs" ON public.notification_logs
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access prayer_settings" ON public.prayer_settings;
DROP POLICY IF EXISTS "User full access prayer_settings" ON public.prayer_settings;
CREATE POLICY "User full access prayer_settings" ON public.prayer_settings
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access prayer_times" ON public.prayer_times;
DROP POLICY IF EXISTS "User full access prayer_times" ON public.prayer_times;
CREATE POLICY "User full access prayer_times" ON public.prayer_times
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access habits" ON public.habits;
DROP POLICY IF EXISTS "User full access habits" ON public.habits;
CREATE POLICY "User full access habits" ON public.habits
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner full access habit_logs" ON public.habit_logs;
DROP POLICY IF EXISTS "User full access habit_logs" ON public.habit_logs;
CREATE POLICY "User full access habit_logs" ON public.habit_logs
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

CREATE POLICY "User full access app_settings" ON public.app_settings
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

-- Explicit service_role policies across all tables
DROP POLICY IF EXISTS "Service role full access profiles" ON public.profiles;
CREATE POLICY "Service role full access profiles" ON public.profiles
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access categories" ON public.categories;
CREATE POLICY "Service role full access categories" ON public.categories
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access reminders" ON public.reminders;
CREATE POLICY "Service role full access reminders" ON public.reminders
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access reminder_schedules" ON public.reminder_schedules;
CREATE POLICY "Service role full access reminder_schedules" ON public.reminder_schedules
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access notification_subscriptions" ON public.notification_subscriptions;
CREATE POLICY "Service role full access notification_subscriptions" ON public.notification_subscriptions
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access notification_logs" ON public.notification_logs;
CREATE POLICY "Service role full access notification_logs" ON public.notification_logs
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access prayer_settings" ON public.prayer_settings;
CREATE POLICY "Service role full access prayer_settings" ON public.prayer_settings
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access prayer_times" ON public.prayer_times;
CREATE POLICY "Service role full access prayer_times" ON public.prayer_times
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access habits" ON public.habits;
CREATE POLICY "Service role full access habits" ON public.habits
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access habit_logs" ON public.habit_logs;
CREATE POLICY "Service role full access habit_logs" ON public.habit_logs
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access app_settings" ON public.app_settings;
CREATE POLICY "Service role full access app_settings" ON public.app_settings
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 4. Multi-Tenant Notification Claiming Function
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
