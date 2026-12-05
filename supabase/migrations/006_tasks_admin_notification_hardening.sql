-- MyTime – Migration 006
-- Tasks, dashboard management, reminder notes/archive, delivery receipts,
-- notification claim hardening (owner scope, retry backoff, locked-down grants)
-- and scheduler health. Additive and idempotent: safe to run more than once.
-- No existing rows are deleted or rewritten.

-- 1. Reminders: notes + archive
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_reminders_owner_archived
  ON public.reminders (owner_id, archived_at);

-- 2. Delivery receipts from the service worker (device display / click)
ALTER TABLE public.notification_logs ADD COLUMN IF NOT EXISTS displayed_at TIMESTAMPTZ;
ALTER TABLE public.notification_logs ADD COLUMN IF NOT EXISTS clicked_at TIMESTAMPTZ;
ALTER TABLE public.notification_logs ADD COLUMN IF NOT EXISTS log_kind TEXT NOT NULL DEFAULT 'reminder';
CREATE INDEX IF NOT EXISTS idx_notification_logs_delivery_identifier
  ON public.notification_logs (delivery_identifier);
CREATE INDEX IF NOT EXISTS idx_notification_logs_status_created
  ON public.notification_logs (delivery_status, created_at DESC);

-- 3. Overview slides: optional external/internal link
ALTER TABLE public.overview_slides ADD COLUMN IF NOT EXISTS cta_url TEXT;
ALTER TABLE public.overview_slides DROP CONSTRAINT IF EXISTS overview_slides_cta_tab_check;
ALTER TABLE public.overview_slides ADD CONSTRAINT overview_slides_cta_tab_check
  CHECK (cta_tab IN ('dashboard', 'reminders', 'prayer', 'calendar', 'notifications', 'settings', 'admin', 'tasks', 'analytics'));
ALTER TABLE public.overview_slides DROP CONSTRAINT IF EXISTS overview_slides_cta_url_check;
ALTER TABLE public.overview_slides ADD CONSTRAINT overview_slides_cta_url_check
  CHECK (cta_url IS NULL OR cta_url ~ '^(https://|/)' );

-- 4. Dashboard management (stored on the owner's overview_settings row, shown to all users)
ALTER TABLE public.overview_settings ADD COLUMN IF NOT EXISTS dashboard_widgets JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.overview_settings ADD COLUMN IF NOT EXISTS widget_order TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE public.overview_settings ADD COLUMN IF NOT EXISTS show_overview BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.overview_settings ADD COLUMN IF NOT EXISTS announcement_text TEXT NOT NULL DEFAULT '';
ALTER TABLE public.overview_settings ADD COLUMN IF NOT EXISTS announcement_enabled BOOLEAN NOT NULL DEFAULT FALSE;

-- 5. Tasks
CREATE TABLE IF NOT EXISTS public.tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 300),
  description TEXT NOT NULL DEFAULT '',
  category_name TEXT NOT NULL DEFAULT 'General',
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  due_date DATE,
  is_important BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tasks_owner_status_due ON public.tasks (owner_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_owner_completed ON public.tasks (owner_id, completed_at);

DROP TRIGGER IF EXISTS trg_tasks_updated_at ON public.tasks;
CREATE TRIGGER trg_tasks_updated_at
  BEFORE UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tasks TO authenticated, service_role;
REVOKE ALL ON TABLE public.tasks FROM anon;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "User full access tasks" ON public.tasks;
CREATE POLICY "User full access tasks" ON public.tasks
  FOR ALL TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "Service role full access tasks" ON public.tasks;
CREATE POLICY "Service role full access tasks" ON public.tasks
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

-- 6. Notification claim: owner scope + exponential retry backoff.
--    The old 2-argument version is replaced; callers using (p_now, p_limit)
--    keep working because p_owner has a default.
DROP FUNCTION IF EXISTS public.claim_due_notifications(TIMESTAMPTZ, INTEGER);
CREATE OR REPLACE FUNCTION public.claim_due_notifications(
  p_now TIMESTAMPTZ,
  p_limit INTEGER DEFAULT 50,
  p_owner UUID DEFAULT NULL
)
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
      OR (
        rs.status = 'Failed'
        AND rs.retry_count < rs.max_retries
        AND rs.updated_at <= p_now - make_interval(mins => LEAST(60, (2 ^ GREATEST(rs.retry_count, 0))::INTEGER))
      )
      OR (rs.status = 'Processing' AND rs.claimed_at IS NOT NULL AND rs.claimed_at < (p_now - INTERVAL '5 minutes'))
    )
      AND rs.scheduled_at_utc <= p_now
      AND (p_owner IS NULL OR rs.owner_id = p_owner)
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

-- Only the server (service_role) may claim notifications.
REVOKE ALL ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ, INTEGER, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ, INTEGER, UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ, INTEGER, UUID) TO service_role;

-- 7. Scheduler health (read-only summary for the admin panel; service_role only)
CREATE OR REPLACE FUNCTION public.get_scheduler_health()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result JSONB := '{}'::jsonb;
  v_job JSONB;
  v_runs JSONB;
  v_http JSONB;
BEGIN
  BEGIN
    SELECT jsonb_build_object('jobid', j.jobid, 'jobname', j.jobname, 'schedule', j.schedule, 'active', j.active)
      INTO v_job
      FROM cron.job j
      WHERE j.jobname = 'mytime-dispatch-every-minute'
      LIMIT 1;
    SELECT COALESCE(jsonb_agg(x ORDER BY x->>'start_time' DESC), '[]'::jsonb)
      INTO v_runs
      FROM (
        SELECT jsonb_build_object('status', d.status, 'start_time', d.start_time, 'end_time', d.end_time) AS x
        FROM cron.job_run_details d
        JOIN cron.job j ON j.jobid = d.jobid
        WHERE j.jobname = 'mytime-dispatch-every-minute'
        ORDER BY d.start_time DESC
        LIMIT 10
      ) s;
  EXCEPTION WHEN OTHERS THEN
    v_job := NULL;
    v_runs := '[]'::jsonb;
  END;

  BEGIN
    SELECT COALESCE(jsonb_agg(x ORDER BY x->>'created' DESC), '[]'::jsonb)
      INTO v_http
      FROM (
        SELECT jsonb_build_object('status_code', r.status_code, 'created', r.created, 'timed_out', r.timed_out) AS x
        FROM net._http_response r
        ORDER BY r.created DESC
        LIMIT 10
      ) s;
  EXCEPTION WHEN OTHERS THEN
    v_http := '[]'::jsonb;
  END;

  v_result := jsonb_build_object('job', v_job, 'recent_runs', v_runs, 'recent_http', v_http);
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_scheduler_health() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_scheduler_health() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_scheduler_health() TO service_role;
