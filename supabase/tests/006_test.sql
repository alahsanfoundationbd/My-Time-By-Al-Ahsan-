-- MyTime migration 006 verification. Run against a scratch database AFTER
-- migrations 001,003,004,005,006 (twice for idempotence). Never run on production.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local');
INSERT INTO public.profiles (id, email, full_name, role) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', 'A', 'user'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local', 'B', 'user')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.reminders (id, owner_id, title, due_date, due_time, timezone, due_at_utc, status, is_enabled)
VALUES
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'RA', '2026-12-05', '10:00', 'Asia/Dhaka', '2026-12-05T04:00:00Z', 'pending', true),
  ('10000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', 'RB', '2026-12-05', '10:00', 'Asia/Dhaka', '2026-12-05T04:00:00Z', 'pending', true);

INSERT INTO public.reminder_schedules (id, owner_id, reminder_id, offset_minutes, scheduled_at_utc, idempotency_key, delivery_identifier, status, retry_count, max_retries, updated_at)
VALUES
  ('20000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 0, '2026-12-05T04:00:00Z', 'ka', gen_random_uuid(), 'Pending', 0, 3, now()),
  ('20000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000b', 0, '2026-12-05T04:00:00Z', 'kb', gen_random_uuid(), 'Pending', 0, 3, now()),
  -- failed 1 minute ago with retry_count 2 => backoff 4 min => NOT yet eligible
  ('20000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 10, '2026-12-05T03:50:00Z', 'kc1', gen_random_uuid(), 'Failed', 2, 3, '2026-12-05T04:59:00Z'),
  -- failed 10 minutes ago with retry_count 1 => backoff 2 min => eligible
  ('20000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 5, '2026-12-05T03:55:00Z', 'kc2', gen_random_uuid(), 'Failed', 1, 3, '2026-12-05T04:50:00Z'),
  -- exhausted retries => never eligible
  ('20000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 15, '2026-12-05T03:45:00Z', 'kc3', gen_random_uuid(), 'Failed', 3, 3, '2026-12-05T04:00:00Z');

-- 1. owner-scoped claim only touches owner A
DO $$
DECLARE n INT; foreign_state TEXT;
BEGIN
  SELECT count(*) INTO n FROM public.claim_due_notifications('2026-12-05T05:00:00Z', 50, '00000000-0000-0000-0000-00000000000a');
  IF n <> 2 THEN RAISE EXCEPTION 'owner claim expected 2 (pending + backoff-elapsed failed), got %', n; END IF;
  SELECT status INTO foreign_state FROM public.reminder_schedules WHERE id = '20000000-0000-0000-0000-00000000000b';
  IF foreign_state <> 'Pending' THEN RAISE EXCEPTION 'foreign owner row was claimed: %', foreign_state; END IF;
  IF (SELECT status FROM public.reminder_schedules WHERE id = '20000000-0000-0000-0000-0000000000c1') <> 'Failed' THEN
    RAISE EXCEPTION 'backoff not respected';
  END IF;
  IF (SELECT status FROM public.reminder_schedules WHERE id = '20000000-0000-0000-0000-0000000000c3') <> 'Failed' THEN
    RAISE EXCEPTION 'exhausted retry was claimed';
  END IF;
  RAISE NOTICE 'PASS owner-scoped claim + backoff';
END $$;

-- 2. legacy 2-argument call still works (global claim) and is not re-claimable
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM public.claim_due_notifications('2026-12-05T05:00:00Z', 50);
  IF n <> 1 THEN RAISE EXCEPTION 'legacy global claim expected 1 (owner B), got %', n; END IF;
  SELECT count(*) INTO n FROM public.claim_due_notifications('2026-12-05T05:01:00Z', 50);
  IF n <> 0 THEN RAISE EXCEPTION 'double claim: %', n; END IF;
  RAISE NOTICE 'PASS legacy signature + no double claim';
END $$;

-- 3. sent idempotency: a Sent log blocks re-claim even if row reset
UPDATE public.reminder_schedules SET status = 'Pending' WHERE id = '20000000-0000-0000-0000-00000000000b';
INSERT INTO public.notification_logs (owner_id, reminder_id, schedule_id, idempotency_key, title, message, scheduled_time_utc, delivery_status, provider_accepted)
VALUES ('00000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-00000000000b', 'kb', 'RB', 'm', '2026-12-05T04:00:00Z', 'Sent', true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.claim_due_notifications('2026-12-05T05:02:00Z', 50)) THEN
    RAISE EXCEPTION 'already-sent schedule claimed again';
  END IF;
  RAISE NOTICE 'PASS sent idempotency';
END $$;

-- 4. grants: anon/authenticated cannot claim or read scheduler health
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.claim_due_notifications(timestamptz,integer,uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'anon can claim'; END IF;
  IF has_function_privilege('authenticated', 'public.claim_due_notifications(timestamptz,integer,uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'authenticated can claim'; END IF;
  IF has_function_privilege('authenticated', 'public.get_scheduler_health()', 'EXECUTE') THEN RAISE EXCEPTION 'authenticated can read health'; END IF;
  IF NOT has_function_privilege('service_role', 'public.claim_due_notifications(timestamptz,integer,uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'service_role cannot claim'; END IF;
  RAISE NOTICE 'PASS function grants';
END $$;

-- 5. scheduler health degrades gracefully without pg_cron / pg_net
DO $$
DECLARE h JSONB;
BEGIN
  h := public.get_scheduler_health();
  IF h ? 'job' AND h ? 'recent_http' THEN RAISE NOTICE 'PASS scheduler health shape: %', h; ELSE RAISE EXCEPTION 'bad health %', h; END IF;
END $$;

-- 6. tasks RLS: each user only sees their own tasks; anon has nothing
INSERT INTO public.tasks (owner_id, title) VALUES ('00000000-0000-0000-0000-00000000000a', 'task A'), ('00000000-0000-0000-0000-00000000000b', 'task B');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.tasks) <> 1 THEN RAISE EXCEPTION 'RLS leak on tasks'; END IF;
  BEGIN
    INSERT INTO public.tasks (owner_id, title) VALUES ('00000000-0000-0000-0000-00000000000b', 'spoof');
    RAISE EXCEPTION 'spoofed insert allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'PASS tasks RLS';
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$
BEGIN
  PERFORM 1 FROM public.tasks;
  RAISE EXCEPTION 'anon can read tasks';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS anon blocked from tasks';
END $$;
RESET ROLE;

-- 7. constraints
DO $$
BEGIN
  BEGIN
    INSERT INTO public.tasks (owner_id, title, progress) VALUES ('00000000-0000-0000-0000-00000000000a', 'bad', 150);
    RAISE EXCEPTION 'progress > 100 accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.overview_slides SET cta_url = 'javascript:alert(1)';
    INSERT INTO public.overview_slides (owner_id, title, cta_url) VALUES ('00000000-0000-0000-0000-00000000000a', 's', 'javascript:alert(1)');
    RAISE EXCEPTION 'unsafe cta_url accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RAISE NOTICE 'PASS constraints';
END $$;
ROLLBACK;
