-- MyTime – Smart Reminder & Life Planner
-- Migration 005: Overview Slider & Settings Tables + Notification Claiming & Index Hardening

-- 1. overview_slides (Admin-controlled dynamic slides for Overview Slider)
CREATE TABLE IF NOT EXISTS public.overview_slides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  cta_label TEXT NOT NULL DEFAULT '',
  cta_tab TEXT NOT NULL DEFAULT 'dashboard' CHECK (cta_tab IN ('dashboard', 'reminders', 'prayer', 'calendar', 'notifications', 'settings', 'admin')),
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. overview_settings (Global/Admin slider rotation & display configuration)
CREATE TABLE IF NOT EXISTS public.overview_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  rotation_interval_seconds INTEGER NOT NULL DEFAULT 3 CHECK (rotation_interval_seconds >= 1 AND rotation_interval_seconds <= 60),
  auto_play BOOLEAN NOT NULL DEFAULT TRUE,
  show_metrics_overlay BOOLEAN NOT NULL DEFAULT TRUE,
  initialized BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Performance Indexes
CREATE INDEX IF NOT EXISTS idx_overview_slides_owner_order
  ON public.overview_slides (owner_id, sort_order ASC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_overview_slides_enabled_order
  ON public.overview_slides (is_enabled, sort_order ASC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_reminders_owner_status_due
  ON public.reminders (owner_id, status, due_at_utc);

CREATE INDEX IF NOT EXISTS idx_notification_logs_idempotency_status
  ON public.notification_logs (idempotency_key, delivery_status)
  WHERE idempotency_key IS NOT NULL;

-- 4. Updated_at Triggers
DROP TRIGGER IF EXISTS trg_overview_slides_updated_at ON public.overview_slides;
CREATE TRIGGER trg_overview_slides_updated_at
  BEFORE UPDATE ON public.overview_slides
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_overview_settings_updated_at ON public.overview_settings;
CREATE TRIGGER trg_overview_settings_updated_at
  BEFORE UPDATE ON public.overview_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Table Grants & RLS Policies
GRANT ALL ON TABLE public.overview_slides TO postgres, anon, authenticated, service_role;
GRANT ALL ON TABLE public.overview_settings TO postgres, anon, authenticated, service_role;

ALTER TABLE public.overview_slides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.overview_settings ENABLE ROW LEVEL SECURITY;

-- Users can read enabled slides or their own slides; owners manage their own slides
DROP POLICY IF EXISTS "Authenticated read enabled overview_slides" ON public.overview_slides;
CREATE POLICY "Authenticated read enabled overview_slides" ON public.overview_slides
  FOR SELECT TO authenticated
  USING (is_enabled = TRUE OR auth.uid() = owner_id);

DROP POLICY IF EXISTS "Owner manage overview_slides" ON public.overview_slides;
CREATE POLICY "Owner manage overview_slides" ON public.overview_slides
  FOR ALL TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Service role full access overview_slides" ON public.overview_slides;
CREATE POLICY "Service role full access overview_slides" ON public.overview_slides
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated read overview_settings" ON public.overview_settings;
CREATE POLICY "Authenticated read overview_settings" ON public.overview_settings
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Owner manage overview_settings" ON public.overview_settings;
CREATE POLICY "Owner manage overview_settings" ON public.overview_settings
  FOR ALL TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Service role full access overview_settings" ON public.overview_settings;
CREATE POLICY "Service role full access overview_settings" ON public.overview_settings
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

-- 6. Hardened Atomic Notification Claiming RPC
-- Reclaims stale 'Processing' locks older than 5 minutes and skips rows already logged as 'Sent'.
CREATE OR REPLACE FUNCTION public.claim_due_notifications(p_now TIMESTAMPTZ, p_limit INTEGER DEFAULT 50)
RETURNS SETOF public.reminder_schedules
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
      OR (rs.status = 'Processing' AND rs.claimed_at IS NOT NULL AND rs.claimed_at < (p_now - INTERVAL '5 minutes'))
    )
      AND rs.scheduled_at_utc <= p_now
      AND r.is_enabled = TRUE
      AND r.status IN ('pending', 'snoozed')
      AND NOT EXISTS (
        SELECT 1
        FROM public.notification_logs nl
        WHERE nl.idempotency_key = rs.idempotency_key
          AND nl.delivery_status = 'Sent'
      )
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
