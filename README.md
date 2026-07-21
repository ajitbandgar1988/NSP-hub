# Campus Hub — deployment guide

A Slack-style workspace for your college: channels, direct messages, and per-teacher
classes/attendance/gradebook/schedule/tasks. Backed by Supabase (Postgres + Auth +
Edge Functions + realtime), deployable to Vercel or Netlify.

## 1. Create the Supabase project

1. Go to https://supabase.com, sign up free, and create a new project.
2. Open **SQL Editor** → **New query**, paste the contents of `supabase/schema.sql`,
   and click **Run**. This creates all tables, the sign-up trigger, admin roles, RLS
   policies, and turns on realtime for chat. There's no email-domain restriction —
   anyone with any email address (Gmail included) can create an account.
3. Go to **Project Settings → API**. Copy the **Project URL** and the **anon public**
   key for the next step.

## 2. Configure Supabase Auth settings

Under **Authentication** in the dashboard:

- **Providers → Email**: click into the Email row to expand it — "Confirm email" and
  related options live inside the provider's own settings now, not a separate top-level
  page. Leave "Confirm email" **on** for real use (so people can't sign up with an
  address they don't control); you can temporarily turn it off while testing locally
  if you're hitting Supabase's email sending rate limit.
- **URL Configuration**: set **Site URL** to your deployed app's URL (use
  `http://localhost:5173` for now, update it after you deploy in step 6).

## 3. Configure environment variables

```bash
cp .env.example .env
```

Fill in `.env`:

```
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-public-key
```

## 4. Install and run locally

```bash
npm install
npm run dev
```

Open the printed URL (usually http://localhost:5173). Create an account, confirm it
via email if confirmation is on, then sign in. Try two accounts in two browser windows
to see chat sync live.

## 5. Deploy the Edge Function (needed for bulk-importing teachers)

Only required if you want to use the Import feature described below — the rest of
the app works without it.

```bash
supabase login
supabase link --project-ref your-project-ref   # from your Supabase project URL
supabase functions deploy bulk-invite-teachers
```

No secrets to configure — Supabase automatically gives every Edge Function access to
your project's URL and keys.

## 6. Deploy the app

**Vercel**
1. Push this folder to a GitHub repo.
2. https://vercel.com → New Project → import the repo.
3. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as Environment Variables.
4. Deploy — you'll get a `your-project.vercel.app` URL.
5. Go back to Supabase → Authentication → URL Configuration and update **Site URL**
   to that real URL (confirmation/reset links won't work until you do this).

**Netlify**
1. Push to GitHub → https://netlify.com → Add new site → Import an existing project.
2. Build command: `npm run build`, publish directory: `dist`.
3. Add the same two environment variables.
4. Deploy, then update Supabase's Site URL as above.

You can later point a custom domain at the deployment and update Supabase's URL
settings to match.

## How access control works

- Sign-up requires a real email address (any provider) plus email confirmation
  (when enabled) — no more "type any name."
- Each teacher's classes/attendance/gradebook/tasks are private — row-level security
  only lets a user read or write their own data.
- Channels and messages require a signed-in account to read or post at all.
- A user can only ever post a message, or edit a profile, as themselves — enforced in
  the database, not just the app.

## Settings, channel management, and admin roles

Click the gear icon at the top of the sidebar to open Settings:
- **Profile tab** (everyone) — update your own display name and department.
- **Channels tab** (admins only) — create, rename, edit the topic of, or delete any
  channel. Deleting a channel also clears its message history.
- **Members tab** (admins only) — see every teacher who's signed up and promote or
  demote them as an admin.
- **Import tab** (admins only) — see the Bulk-importing teachers section below.

**Who's an admin?** The very first person to ever sign up is made an admin
automatically, so there's always at least one. Everyone after that starts as a
regular member; admins promote others from the Members tab. To hand-promote someone
via SQL (e.g. before this feature existed):

```sql
update profiles set is_admin = true where name = 'Their Name';
```

This is enforced at the database level via RLS policies that check `is_admin = true`,
not just hidden in the UI.

## Bulk-importing teachers (admin)

Settings → **Import** lets you paste a list of teachers — `name, email, department`
per line — and create real, ready-to-use accounts for all of them at once, without
sending a single confirmation email (so it won't hit Supabase's email rate limit).

This works by creating accounts with a random temporary password and
`email_confirm: true`, entirely server-side via the `bulk-invite-teachers` Edge
Function (see step 5 above to deploy it) — this has to happen server-side because it
needs your project's service role key, which must never reach the browser.

After importing, the app shows each teacher's temporary password once, plus a
"Download credentials CSV" button — copy those down, they're not stored or
retrievable again. Share each password with that teacher however you like, and tell
them to change it once they're in — via "Forgot password" on the sign-in screen
(which does send an email, subject to the same rate limit, but one at a time is far
less likely to hit it than a bulk import would).

## Departments

The department list lives in the `DEPARTMENTS` constant near the top of `src/App.jsx`.
Currently: Information Technology, Computer Engineering, Mechanical Engineering, Civil
Engineering, Electronics & Telecommunication Engineering, General Science. Edit that
array to change it — no database migration needed, it's just used to populate the
dropdowns.

## Local troubleshooting

- **"Invalid supabaseUrl" error in the browser console**: `.env` is missing, still has
  placeholder values, or you edited it without restarting `npm run dev` (Vite only
  reads `.env` at startup).
- **"email rate limit exceeded"**: Supabase's built-in email sender is capped low by
  design. Either wait it out, temporarily disable "Confirm email" while testing (see
  step 2), set up custom SMTP (Authentication → Settings → SMTP Settings) for
  production, or use the Import feature above to create test accounts without emails.
- **Confirmation/reset link goes to a broken page**: Site URL in Supabase doesn't
  match where the app is actually running — update it to match exactly.
- **Import tab: "Admins only" error**: your account isn't marked as admin — see the
  admin roles section above.
- **Import tab: function not found / network error**: the Edge Function hasn't been
  deployed yet — see step 5.
