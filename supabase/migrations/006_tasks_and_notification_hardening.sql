-- MyTime – Smart Reminder & Life Planner
-- Migration 006: Tasks Module + Notification Scheduler Hardening
-- Safe to re-run. Does not touch or delete existing production data.

-- ---------------------------------------------------------------------------
-- 1. Tasks (first-class task management, separate from reminders)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category_name TEXT NOT NULL DEFAULT 'General',
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  due_date DATE,
  due_time TIME,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tasks_owner_due
  ON public.tasks (owner_id, due_date, due_time);
CREATE INDEX IF NOT EXISTS idx_tasks_owner_completed
  ON public.tasks (owner_id, completed);

GRANT ALL ON TABLE public.tasks TO postgres, anon, authenticated, service_role;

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

DROP TRIGGER IF EXISTS trg_tasks_updated_at ON public.tasks;
CREATE TRIGGER trg_tasks_updated_at
  BEFORE UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Lock down the atomic claim function.
--    It runs as SECURITY DEFINER, so anonymous/authenticated callers must not
--    be able to mark other users' schedules as Processing.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ, INTEGER) FROM anon;
REVOKE ALL ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ, INTEGER) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ, INTEGER) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Scheduler status helper (read-only). Used by the admin notification
--    panel to show whether the pg_cron dispatcher is actually running.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mytime_scheduler_status()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jobs JSONB := '[]'::JSONB;
  v_runs JSONB := '[]'::JSONB;
  v_exists BOOLEAN := FALSE;
BEGIN
  SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
    INTO v_exists;

  IF v_exists THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'jobname', jobname,
        'schedule', schedule,
        'active', active
      ) ORDER BY jobname), '[]'::jsonb)
      FROM cron.job
      WHERE jobname = 'mytime-dispatch-every-minute'
    $q$ INTO v_jobs;
  END IF;

  BEGIN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'status', status,
        'start_time', start_time,
        'return_message', return_message
      ) ORDER BY start_time DESC), '[]'::jsonb)
      FROM (
        SELECT status, start_time, return_message
        FROM cron.job_run_details
        ORDER BY start_time DESC
        LIMIT 5
      ) recent
    $q$ INTO v_runs;
  EXCEPTION WHEN OTHERS THEN
    v_runs := '[]'::JSONB;
  END;

  RETURN jsonb_build_object(
    'pgCronAvailable', v_exists,
    'jobs', v_jobs,
    'recentRuns', v_runs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.mytime_scheduler_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mytime_scheduler_status() FROM anon;
REVOKE ALL ON FUNCTION public.mytime_scheduler_status() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.mytime_scheduler_status() TO service_role;

-- ---------------------------------------------------------------------------
-- 4. One-call scheduler configuration.
--    Replaces the manual "edit the placeholders in migration 002" flow.
--    Run once in the Supabase SQL Editor (runs as postgres):
--
--      SELECT public.mytime_configure_scheduler(
--        'https://mytime-alahsan.vercel.app/api/cron/dispatch',
--        'PASTE_YOUR_CRON_SECRET_HERE'
--      );
--
--    The secret is written to Supabase Vault, never into cron SQL text.
--    The function is revoked from API roles; only SQL-editor/postgres use it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mytime_configure_scheduler(
  p_dispatch_url TEXT,
  p_cron_secret TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_secret_id UUID;
  v_url_id UUID;
  v_job_id BIGINT;
BEGIN
  IF p_dispatch_url IS NULL OR p_dispatch_url !~ '^https://' THEN
    RAISE EXCEPTION 'p_dispatch_url must be a full https:// URL';
  END IF;
  IF p_cron_secret IS NULL OR length(trim(p_cron_secret)) < 8 THEN
    RAISE EXCEPTION 'p_cron_secret must be at least 8 characters';
  END IF;

  CREATE EXTENSION IF NOT EXISTS pg_cron;
  CREATE EXTENSION IF NOT EXISTS pg_net;

  -- Vault may live in the supabase_vault extension
  BEGIN
    EXECUTE 'CREATE EXTENSION IF NOT EXISTS supabase_vault';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  SELECT id INTO v_secret_id FROM vault.secrets WHERE name = 'mytime_cron_secret' LIMIT 1;
  IF v_secret_id IS NULL THEN
    PERFORM vault.create_secret(trim(p_cron_secret), 'mytime_cron_secret',
      'Bearer secret matching Vercel CRON_SECRET for /api/cron/dispatch');
  ELSE
    PERFORM vault.update_secret(v_secret_id, trim(p_cron_secret), 'mytime_cron_secret',
      'Bearer secret matching Vercel CRON_SECRET for /api/cron/dispatch');
  END IF;

  SELECT id INTO v_url_id FROM vault.secrets WHERE name = 'mytime_dispatch_url' LIMIT 1;
  IF v_url_id IS NULL THEN
    PERFORM vault.create_secret(trim(p_dispatch_url), 'mytime_dispatch_url',
      'Production endpoint URL for MyTime notification dispatcher');
  ELSE
    PERFORM vault.update_secret(v_url_id, trim(p_dispatch_url), 'mytime_dispatch_url',
      'Production endpoint URL for MyTime notification dispatcher');
  END IF;

  -- Remove every known legacy job so exactly one scheduler runs.
  FOR v_job_id IN
    SELECT jobid FROM cron.job
    WHERE jobname IN (
      'mytime-dispatch-every-minute',
      'mytime_cron_dispatch',
      'mytime-notification-dispatcher'
    )
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'mytime-dispatch-every-minute',
    '* * * * *',
    $cron$
    SELECT net.http_post(
      url := (
        SELECT decrypted_secret FROM vault.decrypted_secrets
        WHERE name = 'mytime_dispatch_url' LIMIT 1
      ),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret FROM vault.decrypted_secrets
          WHERE name = 'mytime_cron_secret' LIMIT 1
        )
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 10000
    ) AS request_id;
    $cron$
  );

  RETURN public.mytime_scheduler_status();
END;
$$;

REVOKE ALL ON FUNCTION public.mytime_configure_scheduler(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mytime_configure_scheduler(TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.mytime_configure_scheduler(TEXT, TEXT) FROM authenticated;
