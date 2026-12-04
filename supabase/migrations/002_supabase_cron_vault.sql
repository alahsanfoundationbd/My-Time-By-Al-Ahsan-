-- MyTime – Smart Reminder & Life Planner
-- Migration 002: External Per-Minute Scheduler via Supabase pg_cron + pg_net + Vault
-- Use this for Vercel Hobby Plan deployments (where vercel.json crons are disabled).
--
-- IMPORTANT BEFORE RUNNING:
-- Replace the two placeholder values below with your real values:
--   1. REPLACE_WITH_YOUR_CRON_SECRET   -> exact value of CRON_SECRET in Vercel Env Vars
--   2. https://YOUR-APP.vercel.app     -> your production Vercel domain (no trailing slash)

-- 1. Enable required Supabase extensions
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
CREATE EXTENSION IF NOT EXISTS supabase_vault;

-- 2. Store CRON_SECRET and Vercel Dispatch URL securely in Supabase Vault (idempotent)
--    Never embed CRON_SECRET directly inside cron.schedule SQL text.
DO $$
DECLARE
  v_cron_secret_id UUID;
  v_dispatch_url_id UUID;
BEGIN
  -- Secret 1: CRON_SECRET (matches Vercel CRON_SECRET env var)
  SELECT id INTO v_cron_secret_id
  FROM vault.secrets
  WHERE name = 'mytime_cron_secret'
  LIMIT 1;

  IF v_cron_secret_id IS NULL THEN
    PERFORM vault.create_secret(
      'REPLACE_WITH_YOUR_CRON_SECRET',
      'mytime_cron_secret',
      'Bearer secret matching Vercel CRON_SECRET for /api/cron/dispatch'
    );
  ELSE
    PERFORM vault.update_secret(
      v_cron_secret_id,
      'REPLACE_WITH_YOUR_CRON_SECRET',
      'mytime_cron_secret',
      'Bearer secret matching Vercel CRON_SECRET for /api/cron/dispatch'
    );
  END IF;

  -- Secret 2: Full Vercel /api/cron/dispatch endpoint URL
  SELECT id INTO v_dispatch_url_id
  FROM vault.secrets
  WHERE name = 'mytime_dispatch_url'
  LIMIT 1;

  IF v_dispatch_url_id IS NULL THEN
    PERFORM vault.create_secret(
      'https://YOUR-APP.vercel.app/api/cron/dispatch',
      'mytime_dispatch_url',
      'Production Vercel endpoint URL for MyTime notification dispatcher'
    );
  ELSE
    PERFORM vault.update_secret(
      v_dispatch_url_id,
      'https://YOUR-APP.vercel.app/api/cron/dispatch',
      'mytime_dispatch_url',
      'Production Vercel endpoint URL for MyTime notification dispatcher'
    );
  END IF;
END $$;

-- 3. Disable/remove any previous or legacy cron jobs to prevent duplicate notifications
SELECT cron.unschedule(jobid)
FROM cron.job
WHERE jobname IN (
  'mytime-dispatch-every-minute',
  'mytime_cron_dispatch',
  'mytime-notification-dispatcher'
);

-- 4. Schedule single per-minute dispatcher using Vault-backed Authorization Bearer header
SELECT cron.schedule(
  'mytime-dispatch-every-minute',
  '* * * * *',
  $$
  SELECT net.http_post(
    url := (
      SELECT decrypted_secret
      FROM vault.decrypted_secrets
      WHERE name = 'mytime_dispatch_url'
      LIMIT 1
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        SELECT decrypted_secret
        FROM vault.decrypted_secrets
        WHERE name = 'mytime_cron_secret'
        LIMIT 1
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  ) AS request_id;
  $$
);

-- 5. Verification queries (run separately in SQL Editor when auditing):
-- SELECT jobid, jobname, schedule, active FROM cron.job WHERE jobname = 'mytime-dispatch-every-minute';
-- SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 10;
-- SELECT id, status_code, error_msg, created FROM net._http_response ORDER BY created DESC LIMIT 10;
