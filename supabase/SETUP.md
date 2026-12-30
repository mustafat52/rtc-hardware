# RTC Hardware — secure backend setup (Supabase + Vercel)

This is the one-time setup for the **secure backend mode**: real logins,
shared data on owner PC + employee phones, and employee cost/profit secrecy
enforced by the database itself.

Until both environment variables below are set in Vercel, the app stays in
**demo mode** (demo data on that device only). Do not enter real shop data
in demo mode.

You need: a Supabase account (free tier is fine) and the Vercel project.

---

## 1. Create the Supabase project

1. Go to <https://supabase.com> → **Sign in** → **New project**.
2. Name: `rtc-hardware`. Choose a strong database password and save it in
   your password manager (you will not need it in the app).
3. Region: choose the closest to the shop (for India, Mumbai if offered).
4. Click **Create new project** and wait until it finishes setting up.

## 2. Create all tables, security rules and functions

1. In the left sidebar open **SQL Editor**.
2. Click **New query**.
3. Open `supabase/migrations/0001_secure_backend.sql` from this project,
   copy the **whole file**, and paste it into the SQL editor.
4. Click **Run**.
5. Success looks like “Success. No rows returned”. If you see an error,
   do not continue — copy the error exactly and get it fixed first.
   Running the file again is safe; it is written to be re-runnable.

> **Already ran an earlier 0001 before 29 Dec 2026 full-test fixes?**
> Do not re-run 0001. Run `supabase/migrations/0002_full_test_fixes.sql`
> once instead. It adds duplicate-save protection, unique product codes
> and item ordering. If it fails on duplicate product codes, fix the
> duplicate codes in Products first (query is at the top of 0002), then
> re-run 0002. Fresh projects run current 0001 only and skip 0002.

This creates every table with Row Level Security, owner-only cost tables,
and the server functions that calculate stock, average price, dues and
bill numbers. Nobody can read or change shop data without a login.

## 3. Turn off public sign-ups

So strangers cannot create accounts:

1. Left sidebar → **Authentication** → **Sign In / Providers** (in some
   dashboards: **Authentication → Providers → Email**).
2. Turn **Allow new users to sign up** **OFF** (also called “Enable
   sign-ups” in older dashboards).
3. Save if asked.

Employee logins are created by the owner inside the app, not by sign-up.

## 4. Create the owner login

The app uses usernames. Behind the scenes a username becomes a synthetic
email: `owner` → `owner@hardware-store.local`. The user only ever types
the username.

1. Left sidebar → **Authentication** → **Users** → **Add user** →
   **Create new user**.
2. Email: `owner@hardware-store.local`
   (use a different username before `@` if you prefer, e.g.
   `mustafa@hardware-store.local`; that becomes the login username).
3. Password: choose the owner's real password (at least 6 characters).
4. Tick **Auto Confirm User** if shown, then **Create user**.
5. Click the new user and copy their **User UID** (a long id like
   `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`).

## 5. Link the owner login to the shop (profile)

1. Left sidebar → **SQL Editor** → **New query**.
2. Paste this, replacing the UID and username with yours:

```sql
insert into public.profiles (id, username, display_name, role, active)
values (
  'PASTE-OWNER-USER-UID-HERE',
  'owner',
  'Owner',
  'owner',
  true
)
on conflict (id) do update
set username = excluded.username,
    display_name = excluded.display_name,
    role = 'owner',
    active = true;
```

3. Click **Run**. Without this profile row the login cannot open the shop.

## 6. Deploy the employee-management function

This small server function lets the owner create employee logins, reset
their passwords, and switch an employee login OFF/ON (OFF also bans the
login in Supabase Auth, so it stops working everywhere, including outside
the shop). The powerful service key stays inside Supabase; it is never in
the app or in Vercel.

1. Left sidebar → **Edge Functions** → **Deploy a new function**
   (choose the editor option, e.g. “Via Editor”, if asked).
2. Function name: exactly `manage-employee`.
3. Delete the sample code, open
   `supabase/functions/manage-employee/index.ts` from this project, copy
   the whole file and paste it in.
4. Click **Deploy**.
5. If the dashboard shows a **Verify JWT** toggle for the function, leave
   it **ON**. The app sends the owner's login token with every call.

You do **not** need to add any secrets for this function: Supabase
provides `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` to it automatically.

## 7. Get the two public keys for the app

1. Left sidebar → **Project Settings** (gear) → **API**
   (in some dashboards: **Settings → API Keys**).
2. Copy **Project URL** — looks like `https://abcdefgh.supabase.co`.
3. Copy the **anon / publishable** key. This key is safe in the browser:
   database security rules decide what each login can see.
4. **Never** copy the `service_role` / secret key into Vercel, the app,
   GitHub or chat. It bypasses all security rules.

## 8. Put the keys in Vercel and redeploy

1. Open the project in **Vercel** → **Settings** → **Environment
   Variables**.
2. Add:
   - `VITE_SUPABASE_URL` = the Project URL from step 7.
   - `VITE_SUPABASE_ANON_KEY` = the anon/publishable key from step 7.
   Apply to **Production** (and Preview too if you use it).
3. Go to **Deployments** → latest deployment → **⋯** → **Redeploy**.
   Environment variables only take effect after a redeploy.
4. Open the site. The login screen should now show **RTC Hardware** with
   **no demo login hints**. If you see a “setup incomplete” screen, only
   one of the two variables is set — fix that and redeploy. The app will
   never silently fall back to demo data once backend mode is intended.

## 9. First login and shop details

1. Login with username `owner` (or your chosen username) and the password
   from step 4.
2. The shop starts empty (no demo data). Go to **Settings** and fill shop
   name (RTC Hardware), phone, address and print size.
3. Go to **Users → Add Employee** and create each employee login.
   The employee then logs in with just that username + password.
4. Import the product catalogue from **Products → Import Products (CSV)**
   (download the template first; plain numeric product codes are fine),
   or add products one by one.

## 10. Two-device smoke checklist (do this before real data)

Owner PC + one employee phone, both on the deployed site:

- [ ] Owner logs in; employee logs in on the phone with their own login.
- [ ] Employee makes a sale by product code with a customer mobile number;
      it appears on the owner's screen without manual reload (or after
      switching back to the app tab).
- [ ] Employee screens show **no** average/cost price, profit, reports,
      users or settings.
- [ ] Owner creates an estimate, converts it to an invoice, and stock
      changes only after conversion.
- [ ] Owner switches the employee **Login OFF** in Users; the employee
      cannot log in again and their open session stops working. Switch
      **ON** and they can log in again.
- [ ] Owner resets the employee password; old password fails, new works.
- [ ] Print one A4 invoice and one thermal receipt if a printer is used.
- [ ] Settings → download a backup and keep the file somewhere safe.

## Notes and limits

- **Offline:** the app shell opens offline, but saving needs internet in
  backend mode. A failed save says so plainly and keeps the form entries;
  nothing is marked saved until the server confirms.
- **Demo wipe:** demo data exists only in demo mode (no env vars). Once
  backend mode is live and checked, the demo build is simply not used for
  real data. Clearing browser data on a demo device removes its demo copy.
- **Backup/restore/clear** in Settings are owner-only. Restore and clear
  ask you to type `RESTORE BACKUP` / `CLEAR ALL DATA` exactly.
- **Free tier:** fine for one small shop. If Supabase pauses an inactive
  free project, open the Supabase dashboard and restore/unpause it.
