# RTC Hardware — Hardware Store Business System

A simple business system for **RTC Hardware**: **stock, purchases, sales,
estimates, expenses, purchase history of every product, average purchasing
price, profit / loss**, with separate **Owner** and **Employee** logins.

One codebase works as both:

- **Web version** — open in any browser on PC/laptop (sidebar layout).
- **PWA (mobile app)** — open the same link on a phone and “Add to Home
  Screen” / Install App. It gets an icon and opens full-screen.

## Two modes — read this first

| Mode | When | Data |
|---|---|---|
| **Demo mode** | `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are **not** set | Seeded demo data stored on that device/browser only. For presentation/testing. |
| **Secure backend mode** | **Both** variables are set in Vercel and the site is redeployed | Real Supabase Auth logins, shared multi-device data, no demo data, no demo login hints. |

If only **one** variable is set, the app shows a clear setup-error screen.
It never silently falls back to demo data. If the backend cannot be reached,
saving fails plainly (“Not saved — check connection”) and the form entries
stay on screen; nothing is marked saved until the server confirms.

**Go-live setup:** follow [`supabase/SETUP.md`](supabase/SETUP.md)
click-by-click (create Supabase project → run
`supabase/migrations/0001_secure_backend.sql` → disable public sign-ups →
create owner → insert owner profile → deploy `manage-employee` Edge
Function → set the two Vercel variables → redeploy → two-device checklist).

Demo data is wiped **last**: it exists only in demo mode, and real shop data
starts empty in backend mode. Do not enter real data in demo mode.

## Demo logins (demo mode only)

| Role     | Username   | Password      |
|----------|------------|---------------|
| Owner    | `owner`    | `owner123`    |
| Employee | `employee` | `employee123` |

In backend mode there are no demo logins or hints. The owner login is created
in Supabase during setup; employee logins are created by the owner in
**Users**. Users type only a username + password (the app maps the username
to a synthetic email internally for Supabase Auth).

## Run locally

```bash
npm install
npm run dev
```

No environment variables = demo mode. To test backend mode locally, copy
`.env.example` to `.env.local` and fill the two public values (never the
service-role/secret key).

## Deploy (Vercel + Supabase free tiers)

1. Push this folder to GitHub and import it in Vercel
   (framework **Vite**, build `npm run build`, output `dist`).
2. For demo/presentation only: deploy with no environment variables.
3. For real use: complete [`supabase/SETUP.md`](supabase/SETUP.md), add
   `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` in
   **Vercel → Settings → Environment Variables**, then **Redeploy**.
4. Open the URL on the shop PC and phones → **Add to Home Screen /
   Install App**.

## Security model (plain words)

- Every database table has **Row Level Security**. Without a valid active
  login, the API returns no shop data.
- **Cost secrecy is enforced by the database, not just hidden in the UI.**
  Average/opening/last cost, sale cost snapshots and movement rates live in
  owner-only tables (`product_costs`, `sale_item_costs`, `movement_rates`).
  An employee login cannot read them from the API at all, so stock value,
  COGS and profit cannot be reconstructed from employee-visible data.
  Purchase rates an employee entered remain visible in purchase history
  (existing behaviour); the average price stays owner-only.
- Stock, average price, bill/estimate numbers, totals and dues are computed
  by **server functions (RPCs)** in one transaction. The browser's totals
  are not trusted, overselling is rejected, and direct writes to bills,
  items, payments and movements are revoked.
- Employees cannot delete/void anything, edit invoices/purchases/parties/
  categories/payments, adjust stock, or change settings/users. The server
  checks the role again on every such action.
- **Users → Login ON/OFF:** switching an employee OFF deactivates their
  profile (checked on every database request) **and** bans their Supabase
  Auth login via the `manage-employee` Edge Function, so they cannot log in
  anywhere, including outside the shop. Switching ON unbans them. This is
  owner-controlled; it is not GPS-based. The owner cannot switch self off.
- The service-role key exists only inside the Edge Function environment
  provided by Supabase. It is never in the frontend, Vercel or this repo.
- Backup export is owner-only. Restore/clear-all are owner-only and require
  typing `RESTORE BACKUP` / `CLEAR ALL DATA` exactly.

## What it does

- **Home (mobile/tablet)** — calm and glanceable: today’s sales as one big
  number, one plain sentence (bills + profit after expenses for owner;
  bills only for employee), compact Sale / Purchase / Expense / Product
  actions, a short “Needs your attention” list, today’s activity, and
  **See full report** (owner). Detail lives one tap deeper.
- **Dashboard (desktop)** — today’s sales/purchases/expenses, net profit
  with margin (owner), stock value, dues, low-stock list with one-tap
  Purchase, 7-day sales chart, recent bills, quick actions and setup
  checklist. **Day Closing is in Reports only**, not on the dashboard.
- **Products / Stock** — search by name or plain numeric code (exact code
  first), category + low-stock filters. Add/edit product with a category
  dropdown plus **“+ Add new category”** inline; owner can rename/delete
  unused categories in **Manage Categories**. Product page shows purchase
  history, sales history, stock movements, average/last purchase price
  (owner), stock adjustment and archive (owner).
- **Product CSV import (owner)** — **Products → Import Products (CSV)**:
  download the template, upload name/code/category/brand/unit/selling
  price/opening stock/opening cost/low-stock alert, preview row errors and
  duplicates, choose **Skip existing** or **Update existing**, then import
  with a result summary. This is how the numbered catalogue gets in.
- **Purchases** — supplier identified by **mobile number (required)**; name
  optional. An existing number auto-fills the name and shows dues; a new
  number creates the supplier on save. Saving increases stock and updates
  the weighted average purchase price. Owner can edit/delete a purchase
  (atomic stock + average recompute; delete is blocked if stock is sold).
- **Sales / Invoices** — customer identified by **mobile number
  (required)**; name optional; no anonymous bills. Fast entry by typing the
  plain numeric **product code + Enter**, or search by code/name. Discount
  ₹ or %, paid/due with Full/Half, payment-mode pills, sticky total on
  mobile. Cannot sell more than stock. Bill numbers are automatic.
  **Tally-style Enter navigation everywhere:** Enter moves to the next
  field in every form (Shift+Enter goes back, Ctrl+Enter saves). Billing
  flows code → Qty → Rate → next item; Enter on an empty item jumps to
  Discount. WhatsApp bill sharing uses the customer’s number; print A4 / 80mm / 58mm;
  repeat bill; receive due payments. Owner can edit an invoice (same bill
  number, “Edited” marker, stock/cost/dues recalculated atomically) or
  delete it (stock restored, dues/profit removed, number never reused).
- **Estimates** — **Invoice | Estimate** toggle on the sale form, same flow
  (phone required, code entry, discount) but an estimate deducts **no
  stock**, has **no paid/due**, and does not affect profit, dues, day
  closing or sales reports. Optional validity days (default 7), numbers
  `EST-0001…`, print/share clearly labelled **ESTIMATE**. The Estimates
  screen searches by phone/name/number, filters
  Open/Converted/Expired/Cancelled, and shows age. **Convert to Invoice**
  opens a prefilled invoice showing each line’s estimate rate vs today’s
  selling price (changed lines flagged, e.g. ₹420 → ₹450), totals on both
  bases, and a **Use estimate rates / Use current rates** choice (still
  editable per line). Saving deducts stock, marks the estimate Converted
  with the invoice number, and double-conversion is blocked. Converted
  estimates are kept so the invoice link stays intact.
- **Expenses** — categories incl. your own, filters, edit; delete is
  owner-only.
- **Customers & Suppliers** — keyed/searchable by mobile number,
  auto-created from bills/estimates or added manually. Total billed, paid
  and balance due; bills and payments history; record payments (oldest due
  first); WhatsApp due reminder. Owner can edit name/phone/address (phone
  must stay unique) and delete only when there is no bill/estimate/payment
  history.
- **Payments** — owner can edit amount/date/mode or delete a recorded
  payment; dues recalculate.
- **Profit & Loss / Reports (owner only)** — Today / Week / Month / Custom:
  sales, COGS, gross profit + margin, expenses, net profit/loss, purchases,
  stock value, 7-day chart, top products, category sales, **Day Closing**
  (collection split, net cash movement, copyable summary), CSV downloads
  and print.
- **Users (owner only)** — add employee logins, edit display name, reset
  passwords, change own password, and the **Login ON/OFF** toggle.
- **Settings (owner only)** — shop name (default **RTC Hardware**), phone,
  address, GSTIN, invoice prefix, default low-stock qty, bill print size,
  backup download/restore, and guarded clear-all.

### Owner vs Employee

Employees can make invoices, estimates and purchases, add/view expenses,
create categories while adding products, and see stock quantities and
selling prices. Employees cannot see cost/average price, stock value,
profit, reports, users or settings, and cannot delete anything or edit
bills/parties/categories/payments. In backend mode this is enforced by the
database as described above; in demo mode it is view separation on one
device.

## How average price and profit are calculated (plain words)

- **Average purchase price** is a weighted average. Example: 10 bags at
  ₹350 average, buy 10 more at ₹400 → new average =
  (10×350 + 10×400) ÷ 20 = **₹375**.
- **Profit on a sale** = selling amount − (qty × average purchase price at
  the time of sale). The cost is snapshotted on each bill, so later
  purchases never change old bills’ profit. Editing an invoice keeps the
  original cost snapshot for products already on the bill.
- **Net profit** = gross profit (sales − cost of goods sold) − expenses.
- **Stock value** = current stock × average purchase price.

## Data, backup and honest limits

- **Demo mode** data is per-device (localStorage); owner PC and employee
  phone do not sync, and clearing browser data erases that copy.
- **Backend mode** data is shared live across devices (realtime updates +
  refetch on focus/after saves). Saving needs internet; offline queueing is
  intentionally out of scope.
- Download a backup from **Settings** regularly and before major changes.
- Live Supabase Auth, the Edge Function, realtime two-device behaviour,
  real-phone PWA install and physical thermal printing must be verified
  during setup (checklist in `supabase/SETUP.md`) — they cannot be proven
  from this repo alone.

## 2-minute presentation walkthrough (demo mode)

1. Login as **owner** → Home: “Today’s sales — bills and profit after
   expenses in one glance.” Point at *Needs your attention*: low stock,
   customers owe you, you owe suppliers.
2. **Fast billing:** New Sale → type product code `101` + Enter, add another
   item, enter the customer mobile number (existing customer auto-fills),
   tap **Full** paid → Save Bill. No fast-moving grid; codes are the plain
   numbers staff know by heart.
3. **Estimate:** switch the form to **Estimate**, save one, open
   **Estimates**, then **Convert to Invoice** — show the rate-change flags
   and the estimate-rates vs current-rates choice.
4. **WhatsApp + print:** on a saved invoice, share on WhatsApp to the
   customer’s number; show A4 / 80mm / 58mm print sizes.
5. **Products → Cement**: stock, selling price, average purchase price,
   purchase history. Show **Import Products (CSV)** for the full numbered
   catalogue and **Manage Categories**.
6. **Reports:** Day Closing + Profit & Loss live here (not crowding the
   dashboard/home).
7. Logout → login as **employee**: same billing and estimates, but no cost,
   profit, reports, users or settings. Then owner **Users → Login OFF**
   shows how access is cut off anywhere.

## Tech

Vite + React + TypeScript, custom CSS, installable PWA, and
`@supabase/supabase-js` for backend mode. Pure business logic lives in
`src/store.ts` (demo mode mirrors the server rules), the Supabase data layer
in `src/backend.ts`, UI in `src/App.tsx`, schema/RPCs in
`supabase/migrations/0001_secure_backend.sql`, and employee-login management
in `supabase/functions/manage-employee/index.ts`.

```bash
npm test            # logic + backend-mapping + full-system simulation tests
# Full QA evidence: Full-System-Test-Report.md
npm run typecheck   # TypeScript
npm run build       # typecheck + production build
```
