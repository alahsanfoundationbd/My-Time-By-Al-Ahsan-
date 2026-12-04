# MyTime – Production Deployment & Configuration Guide

## 1. Environment Variables (Vercel & Local)
Configure these variables in Vercel Project Settings -> Environment Variables (never commit `.env` to Git):

- `NEXT_PUBLIC_SUPABASE_URL` / `VITE_SUPABASE_URL` — Supabase Project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `VITE_SUPABASE_ANON_KEY` — Supabase Anon Public Key
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase Service Role Key (**Server-side only**)
- `VAPID_PUBLIC_KEY` — Web Push VAPID Public Key
- `VAPID_PRIVATE_KEY` — Web Push VAPID Private Key (**Server-side only**)
- `VAPID_SUBJECT` — e.g. `mailto:your-email@example.com`
- `CRON_SECRET` — Cryptographically random secret (`openssl rand -hex 32`)
- `NEXT_PUBLIC_APP_URL` / `APP_URL` — Production URL (e.g. `https://mytime.vercel.app`)

## 2. VAPID Key Generation
Run once locally:
```bash
npx web-push generate-vapid-keys
```
Copy the Public Key to `VAPID_PUBLIC_KEY` and Private Key to `VAPID_PRIVATE_KEY`.

## 3. Supabase Database & Owner Setup
1. Create a Supabase project and run `supabase/migrations/001_initial_schema.sql` in the SQL Editor.
2. In **Authentication -> Providers -> Email**, create your single Owner account manually in the Supabase Dashboard.
3. Disable public signups under **Authentication -> Settings -> Allow new users to sign up (OFF)** so only the Owner can log in.
4. Insert your Owner row into `public.profiles` matching the created Auth User UUID.

## 4. Vercel Cron Job & Alternative Supabase Cron
`vercel.json` automatically configures Vercel Cron to invoke `GET /api/cron/dispatch` every minute (`* * * * *`) with `Authorization: Bearer <CRON_SECRET>`.

### Alternative: Supabase `pg_cron` + `pg_net` (Do NOT enable both simultaneously!)
If Vercel Cron is unavailable (e.g. Hobby plan limits to daily crons), disable `"crons"` in `vercel.json` and run this SQL in Supabase SQL Editor to call your Vercel endpoint every minute without duplicate delivery:
```sql
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

SELECT cron.schedule(
  'mytime-dispatch-every-minute',
  '* * * * *',
  $$
  SELECT net.http_get(
    url := 'https://YOUR-APP.vercel.app/api/cron/dispatch',
    headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET')
  );
  $$
);
```
