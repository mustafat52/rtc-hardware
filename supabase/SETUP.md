# RTC Hardware — secure backend setup (Supabase + Vercel)

This is the one-time setup for the **secure backend mode**: real logins,
shared data on owner PC + owner phone (employee side is shop-computer only, never on a phone), and employee cost/profit secrecy
enforced by the database itself.

There is no demo login. Until both environment variables below are set in
Vercel and the site is redeployed, the app shows a plain
“Backend not configured” setup screen.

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
> re-run 0002. Fresh projects run current 0001 only and skip 0002. If 0001 was run
before 1 Jan 2027, also run `supabase/migrations/0003_rtc_categories.sql`
once to replace the old categories with RTC's exact 14 (Asian paints,
Birla opus, F cpvc, F upvc, K cpvc, K upvc, KING, ASTRAL, PIDILITE, LOCK,
DEEP PAINTS, AQ, BIRLA, BRUSH); fresh 0001 already contains them.
> If 0001 was run before the low-stock/category-delete update, also run
> `supabase/migrations/0004_low_stock_threshold_category_delete.sql` once:
> it makes low stock one shop-wide Settings threshold (default 10,
> stock at or below warns) and lets category delete move products to
> another category first. Fresh 0001 already contains both — skip 0004.
> If 0001 was run before the order-wording update, also run
> `supabase/migrations/0005_order_prefix.sql` once (after 0003 and
> 0004): bills are called **orders** everywhere, new order numbers use
> the **ORD-** prefix (changed only if still the old INV- default; a
> custom prefix is left alone), already-issued numbers are not
> renumbered, and printed/WhatsApp bills show just **RTC Hardware**
> with **ESTIMATE** below it for both orders and estimates. Fresh
> 0001 already contains this — skip 0005.
> If 0001 was run before the add-category update, also run
> `supabase/migrations/0006_add_category_manage_categories.sql` once
> (after 0003, 0004 and 0005): adding a category moves into
> **Manage Categories** (owner only) and Add/Edit Product can no
> longer create a category — the employee login cannot create
> categories at all. Fresh 0001 already contains this — skip 0006.
> If 0001 was run before the employee opening-price update, also run
> `supabase/migrations/0007_employee_opening_stock_price.sql` once
> (after 0003, 0004, 0005 and 0006): the employee Add Product form
> gets the **Opening stock price per piece** field and the price
> typed is stored for the owner's average cost / stock value (the
> employee still cannot read average cost, profit or stock value).
> Fresh 0001 already contains this — skip 0007.
> If 0001 was run before the edit-opening-price update, also run
> `supabase/migrations/0008_edit_opening_stock_price.sql` once
> (after 0003, 0004, 0005, 0006 and 0007): the owner Edit Product
> form can correct the **Opening stock price per piece**, and the
> average price / stock value recompute on the server (past orders
> keep their cost snapshot; employee login is rejected).
> Fresh 0001 already contains this — skip 0008.
> If 0001 was run before the sales-return update, also run
> `supabase/migrations/0009_sales_returns.sql` once (after 0003, 0004,
> 0005, 0006, 0007 and 0008): **Sales Returns** (RET-0001…) — return
> part of an order, stock goes back, dues/advance/refund and profit
> update on the server; employee can create a return at the counter,
> only the owner can edit/delete one. **Run 0009 before deploying the
> new app build** (the new build reads the return tables; until 0009
> runs it will show a plain "run migration 0009" message). Fresh 0001
> already contains this — skip 0009.
> If 0001 was run before the optional-product-fields update, also run
> `supabase/migrations/0010_optional_product_fields.sql` once (after
> 0003–0009): **no Add Product field is compulsory** — name, code,
> category and selling price may be left blank (dash on the card,
> filled later from Edit). **Run 0010 before deploying the new app
> build**, or saving a blank-detail product will be rejected by the
> old database checks. Fresh 0001 already contains this — skip 0010.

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

The owner + employee logins are created by the SQL script in step 4, not by sign-up.

## 4. Create the real owner + employee logins (SQL script)

**Login is password only** — one password field, no id/username. The
owner password opens the owner side; the employee password opens the
employee side. The two passwords **must be different** (the script
refuses identical ones). Employee side works on the **shop computer
only, never on a phone**; owner side works on computer and phone.

1. Open `supabase/create-real-logins.sql` from this project.
2. Replace `CHANGE_ME_OWNER_PASSWORD` with the owner's real password
   (minimum 8 characters) and `CHANGE_ME_EMPLOYEE_PASSWORD` with the
   employee's real password (**different** from the owner's).
   Optionally change the display names
   `Shop Owner` / `Counter Staff`.
3. Supabase → **SQL Editor** → **New query** → paste the whole edited
   script → **Run**.
4. Success shows two verify rows: `owner` (owner, active) and `employee`
   (employee, active), both email-confirmed and not banned.
5. **Delete your filled-in copy** (or change both passwords again inside
   the app). Never commit or share the filled script.

Safe to re-run: existing logins get their password reset to the script
value, confirmed, unbanned, and re-linked. If you already ran it with
two different passwords, nothing needs re-running for password-only
login. One owner + one employee login is the design; more employees
later would need ids/usernames back. Owner changes passwords in
**Users** (keep owner and employee passwords different).

## 5. Deploy the employee-management function

This small server function lets the owner reset the employee password,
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

## 6. Get the two public keys for the app

1. Left sidebar → **Project Settings** (gear) → **API**
   (in some dashboards: **Settings → API Keys**).
2. Copy **Project URL** — looks like `https://abcdefgh.supabase.co`.
3. Copy the **anon / publishable** key. This key is safe in the browser:
   database security rules decide what each login can see.
4. **Never** copy the `service_role` / secret key into Vercel, the app,
   GitHub or chat. It bypasses all security rules.

## 7. Put the keys in Vercel and redeploy

1. Open the project in **Vercel** → **Settings** → **Environment
   Variables**.
2. Add:
   - `VITE_SUPABASE_URL` = the Project URL from step 6.
   - `VITE_SUPABASE_ANON_KEY` = the anon/publishable key from step 6.
   Apply to **Production** (and Preview too if you use it).
3. Go to **Deployments** → latest deployment → **⋯** → **Redeploy**,
   with **Use existing Build Cache unchecked**. Environment variables only
   take effect after a redeploy. Also make sure `package.json` and
   `package-lock.json` in GitHub contain `@supabase/supabase-js`
   (run `npm install` locally and commit both files) — without it the
   Vercel build fails with “Cannot find module '@supabase/supabase-js'”.
4. Open the site. The login screen should show **RTC Hardware** with just
   **one password field** — no id/username, no demo cards, no hints. If you see “Backend not
   configured”, one or both variables are missing — fix and redeploy
   without build cache.

## 8. First login and shop details

1. Type the **owner password** from step 4 → owner side opens.
   Logout, then on the shop computer type the **employee password** →
   employee side opens. On a phone, the employee password must show
   “Employee login works on the shop computer only.”
2. The shop starts empty. Go to **Settings** and fill shop name
   (RTC Hardware), phone, address and print size. Check **Products →
   Add Product**: category dropdown must show RTC's 14 categories in
   order, starting Asian paints, Birla opus, F cpvc… with no
   add-category option there. **Manage Categories** has the
   **Add category** box at the top (owner only).
3. Passwords later: **Users** → Change Owner Password / Change Employee Password (keep them different).
4. Import the product catalogue from **Products → Import Products (CSV)**
   (download the template first; plain numeric product codes are fine),
   or add products one by one.

## 9. Two-device smoke checklist (do this before real data)

Owner PC, owner phone, and the shop computer for employee, on the deployed site:

- [ ] Owner password opens owner side on PC and phone. Employee password
      opens employee side on the shop computer, and on a phone shows
      “Employee login works on the shop computer only.”
- [ ] Employee makes a sale by product code with a customer mobile number;
      it appears on the owner's screen without manual reload (or after
      switching back to the app tab).
- [ ] Employee screens show **no** average/cost price, profit, reports,
      users or settings.
- [ ] Owner creates an estimate, converts it to an order, and stock
      changes only after conversion.
- [ ] Owner switches the employee **Login OFF** in Users; the employee
      cannot log in again and their open session stops working. Switch
      **ON** and they can log in again.
- [ ] Owner changes the employee password in Users; old password fails, new works (and differs from owner password).
- [ ] Print one A4 order and one thermal receipt if a printer is used.
- [ ] Settings → download a backup and keep the file somewhere safe.

## Notes and limits

- **Offline:** the app shell opens offline, but saving needs internet in
  backend mode. A failed save says so plainly and keeps the form entries;
  nothing is marked saved until the server confirms.
- **No demo login:** the shipped app has no sample credentials. Without
  both Vercel variables it shows only the setup screen.
- **Backup/restore/clear** in Settings are owner-only. Restore and clear
  ask you to type `RESTORE BACKUP` / `CLEAR ALL DATA` exactly.
- **Free tier:** fine for one small shop. If Supabase pauses an inactive
  free project, open the Supabase dashboard and restore/unpause it.
