# MyTime — GitHub OAuth & Multi-User Setup Guide

This guide walks you through setting up GitHub OAuth login, Supabase multi-user authentication, and database isolation for your **MyTime — Smart Reminder & Life Planner** application.

---

## 1. Create a GitHub OAuth App

1. Log in to your GitHub account and go to:  
   👉 **https://github.com/settings/developers**
2. In the left sidebar, click **OAuth Apps**, then click **New OAuth App**.
3. Fill in the fields:
   - **Application name**: `MyTime – Smart Reminder & Life Planner`
   - **Homepage URL**: `https://mytime-alahsan.vercel.app` (or your custom domain)
   - **Application description**: `Personal & Multi-User Smart Reminder & Life Planner`
   - **Authorization callback URL**:  
     ```
     https://<YOUR-SUPABASE-PROJECT-REF>.supabase.co/auth/v1/callback
     ```
     *(Example for your project: `https://reegwlirprspxpbwymtn.supabase.co/auth/v1/callback`)*
4. Click **Register application**.
5. On the application details page:
   - Copy your **Client ID**.
   - Click **Generate a new client secret** and copy your **Client Secret**.

---

## 2. Configure GitHub Provider in Supabase

1. Open your **Supabase Dashboard**:  
   👉 **https://supabase.com/dashboard/project/<YOUR-PROJECT-ID>**
2. Navigate to **Authentication** (in left menu) → **Providers**.
3. Scroll down to **GitHub** and toggle it **Enabled**.
4. Paste your GitHub credentials:
   - **Client ID**: `<Your GitHub Client ID>`
   - **Client Secret**: `<Your GitHub Client Secret>`
5. Verify the **Callback URL** displayed matches the one you entered in GitHub:
   ```
   https://<YOUR-SUPABASE-PROJECT-REF>.supabase.co/auth/v1/callback
   ```
6. Click **Save**.

---

## 3. Configure Supabase Redirect URLs

1. In Supabase Dashboard, go to **Authentication** → **URL Configuration**.
2. Set **Site URL** to:
   ```
   https://mytime-alahsan.vercel.app
   ```
3. Under **Redirect URLs**, add the following patterns:
   - `https://mytime-alahsan.vercel.app/**`
   - `https://mytime-alahsan.vercel.app`
   - `http://localhost:3000/**`
   - `http://localhost:3000`
4. Click **Save**.

---

## 4. Execute Multi-User SQL Migration & Fix Table Permissions

If you encounter `permission denied for table profiles`:
1. Open **Supabase Dashboard** → **SQL Editor** → **New Query**.
2. Run `supabase/migrations/004_fix_permissions.sql` (or `supabase/migrations/003_multi_user_support.sql`).
3. Click **Run**.

This migration performs:
1. **Schema & Table Grants**: Grants `USAGE` on schema public and `ALL` on tables, sequences, and routines to PostgREST roles (`anon`, `authenticated`, `service_role`).
2. **Schema Update**: Adds `role: 'owner' | 'user'` support and `avatar_url` to `public.profiles`.
3. **Automated Onboarding Trigger**: Attaches `public.handle_new_user()` to `auth.users` so every new registration via GitHub OAuth or email automatically receives default categories, app settings, and prayer routines.
4. **Data Isolation (RLS)**: Enforces `auth.uid() = owner_id` on all tables, ensuring User A cannot read or modify User B's reminders, habits, or logs.
5. **Existing Data Preservation**: Retains the existing Owner account with `role: 'owner'`.
6. **Service Role Policy**: Adds explicit `service_role` full access policies so background cron and triggers are never blocked.

---

## 5. Environment Variables Checklist

Ensure these variables are set in your **Vercel Project Settings** → **Environment Variables**:

| Variable Name | Purpose | Example |
| :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | Supabase Project URL | `https://reegwlirprspxpbwymtn.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | Supabase Public / Anon Key | `sb_publishable_...` |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-Side Admin Key | `eyJhbGci...` |
| `VAPID_PUBLIC_KEY` | Web Push Public Key | `BN0t5g-...` |
| `VAPID_PRIVATE_KEY` | Web Push Private Secret | `...` |
| `CRON_SECRET` | Secret protecting `/api/cron/dispatch` | Random 32+ character hex string |
| `OWNER_EMAIL` *(Optional)* | Designates an account as Owner | `alahsanfoundation.info@gmail.com` |

---

## 6. How Multi-User Works in Production

- **GitHub OAuth Login**: Clicking "Continue with GitHub" redirects to GitHub's consent screen. On approval, Supabase creates the user, fires the `handle_new_user` PostgreSQL trigger, and redirects back to MyTime logged in.
- **Email Registration**: Users can register with email and password. If Supabase email confirmation is enabled, a verification link is sent.
- **Data Privacy**: All database queries enforce Row Level Security (`auth.uid() = owner_id`). No user can see or alter any other user's schedule or reminders.
- **Background Reminders**: The single Supabase `pg_cron` scheduler dispatches reminders every minute. Web Push deliveries are routed strictly to the browser endpoints registered by that specific user.
