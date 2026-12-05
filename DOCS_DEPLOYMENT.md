# MyTime – Production Deployment & Configuration Guide

## 1. Environment Variables (Vercel & Local)
Configure these variables in **Vercel Project Settings -> Environment Variables** (never commit `.env` to Git):

- `NEXT_PUBLIC_SUPABASE_URL` / `VITE_SUPABASE_URL` — Supabase Project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `VITE_SUPABASE_ANON_KEY` — Supabase Anon Public Key
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase Service Role Key (**Server-side only**)
- `VAPID_PUBLIC_KEY` — Web Push VAPID Public Key
- `VAPID_PRIVATE_KEY` — Web Push VAPID Private Key (**Server-side only**)
- `VAPID_SUBJECT` — e.g. `mailto:your-email@example.com`
- `CRON_SECRET` — Cryptographically random secret (`openssl rand -hex 32`)
- `NEXT_PUBLIC_APP_URL` / `APP_URL` — Production URL (e.g. `https://your-app.vercel.app`)
- `OWNER_EMAIL` / `OWNER_PASSWORD` (Optional) — Single Owner fallback/bootstrap credentials

## 2. VAPID Key Generation
Run once locally:
```bash
npx web-push generate-vapid-keys
```
Copy the Public Key to `VAPID_PUBLIC_KEY` and Private Key to `VAPID_PRIVATE_KEY`.

## 3. Supabase Database & Owner Setup
1. Create a Supabase project and run `supabase/migrations/001_initial_schema.sql` in the **Supabase SQL Editor**.
2. In **Authentication -> Providers -> Email**, create your single Owner account manually in the Supabase Dashboard (or sign in once when `OWNER_EMAIL` and `OWNER_PASSWORD` are set in server secrets).
3. Disable public signups under **Authentication -> Settings -> Allow new users to sign up (OFF)** so only the Owner can log in.
4. Confirm your Owner row exists in `public.profiles` matching the Auth User UUID (created automatically on first Owner login).

## 4. Vercel Hobby Plan Deployment
`vercel.json` deliberately omits the `"crons"` block so deployments on the **Vercel Hobby Plan** succeed without hitting Vercel's daily-cron limit.
The serverless route `/api/cron/dispatch` (`api/cron/dispatch.ts`) remains active and protected by `Authorization: Bearer <CRON_SECRET>`.

## 5. Per-Minute Scheduler via Supabase `pg_cron`, `pg_net`, and Vault
To avoid duplicate notifications, **only this single external scheduler should be active** (do not re-add `"crons"` to `vercel.json` or enable another cron service). MyTime does not run any background `setInterval` scheduler inside the web server.

### Step 1: Enable Extensions in Supabase
In **Supabase Dashboard -> Database -> Extensions** (or via SQL Editor), ensure these three extensions are enabled:
- `pg_cron`
- `pg_net`
- `supabase_vault`

### Step 2: Store `CRON_SECRET` & Dispatch URL in Supabase Vault + Schedule Cron Job
Open `supabase/migrations/002_supabase_cron_vault.sql`, replace:
- `REPLACE_WITH_YOUR_CRON_SECRET` with the exact `CRON_SECRET` configured in Vercel Environment Variables
- `https://YOUR-APP.vercel.app/api/cron/dispatch` with your live Vercel URL

Then execute the SQL in the **Supabase SQL Editor**:

```sql
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
CREATE EXTENSION IF NOT EXISTS supabase_vault;

-- 1. Store CRON_SECRET and endpoint URL safely in Supabase Vault
DO $$
DECLARE
  v_cron_secret_id UUID;
  v_dispatch_url_id UUID;
BEGIN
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

-- 2. Remove any old/duplicate cron jobs so notifications are never sent twice
SELECT cron.unschedule(jobid)
FROM cron.job
WHERE jobname IN (
  'mytime-dispatch-every-minute',
  'mytime_cron_dispatch',
  'mytime-notification-dispatcher'
);

-- 3. Schedule single per-minute job reading CRON_SECRET from Vault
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
```

> **Security note**: Storing `mytime_cron_secret` in `vault.secrets` ensures `CRON_SECRET` never appears in plaintext inside `cron.job` metadata or database logs. You can also manage or rotate secrets visually under **Supabase Dashboard -> Integrations -> Vault** (or **Project Settings -> Vault**).

### Step 3: Verify Delivery & Troubleshooting
1. **Manual Endpoint Check**:
   ```bash
   curl -i -X POST "https://YOUR-APP.vercel.app/api/cron/dispatch" \
     -H "Authorization: Bearer YOUR_CRON_SECRET" \
     -H "Content-Type: application/json"
   ```
   Expected response: `HTTP 200` with JSON summary (`claimedCount`, `sentCount`, etc.). Without the Bearer token, it must return `HTTP 401`.
2. **Check Active Job in Supabase**:
   ```sql
   SELECT jobid, jobname, schedule, active
   FROM cron.job
   WHERE jobname = 'mytime-dispatch-every-minute';
   ```
3. **Inspect Cron Runs & HTTP Responses**:
   ```sql
   SELECT runid, status, return_message, start_time, end_time
   FROM cron.job_run_details
   ORDER BY start_time DESC
   LIMIT 10;

   SELECT id, status_code, error_msg, created
   FROM net._http_response
   ORDER BY created DESC
   LIMIT 10;
   ```
4. **Pause or Remove Scheduler (if needed)**:
   ```sql
   SELECT cron.unschedule('mytime-dispatch-every-minute');
   ```

## Migration 006 – Tasks, admin control center & notification hardening

Run `supabase/migrations/006_tasks_admin_notification_hardening.sql` once in the
Supabase SQL Editor (it is additive and idempotent; no rows are deleted). It adds:

- `tasks` table with per-user RLS
- reminder `notes` and `archived_at`
- `notification_logs.displayed_at / clicked_at / log_kind` (device receipts sent by the service worker)
- dashboard management columns on `overview_settings` and `overview_slides.cta_url`
- `claim_due_notifications(p_now, p_limit, p_owner)` with owner scope and exponential retry backoff;
  executable by `service_role` only (anon/authenticated access removed)
- `get_scheduler_health()` (service_role only) for the admin panel

Verification on a scratch database (never production):
`psql -f supabase/tests/006_test.sql` after applying migrations 001, 003, 004, 005 and 006.

### Admin access
The admin control center is shown only to the profile with `role = 'owner'`.
That role is granted automatically when a user signs in with the email set in the
Vercel environment variable `OWNER_EMAIL`. Set it to the administrator's sign-in
email and redeploy, then sign in again.

### Delivery states
- **Sent to push service** – the browser vendor's push service accepted the message (HTTP 201).
- **Displayed on device** – recorded only when the service worker confirms it showed the notification.
