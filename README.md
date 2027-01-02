# RTC Hardware — Hardware Store Business System

A simple business system for **RTC Hardware**: **stock, purchases, sales,
estimates, expenses, purchase history of every product, average purchasing
price, profit / loss**, with separate **Owner** and **Employee** logins.

One codebase works as both:

- **Web version** — open in any browser on PC/laptop (sidebar layout).
- **PWA (mobile app)** — open the same link on a phone and “Add to Home
  Screen” / Install App. It gets an icon and opens full-screen.

## Secure backend only — real logins

There is **no demo login** in the shipped app. It runs only against the
secure Supabase backend:

| Env vars in Vercel | Result |
|---|---|
| `VITE_SUPABASE_URL` **and** `VITE_SUPABASE_ANON_KEY` set, site redeployed | Real owner/employee logins, shared multi-device data |
| Either one missing | Plain “Backend not configured” setup screen — no login, no sample data |

**Go-live setup:** follow [`supabase/SETUP.md`](supabase/SETUP.md)
click-by-click: create Supabase project → run
`supabase/migrations/0001_secure_backend.sql` → disable public sign-ups →
run `supabase/create-real-logins.sql` (replace the two
`CHANGE_ME_..._PASSWORD` placeholders first) → deploy `manage-employee`
Edge Function → set the two Vercel variables (anon/publishable key only,
never the service-role/secret key) → redeploy without build cache →
two-device checklist.

**Login is password only** — one password field, no id/username. The
**owner password** opens the owner side; the **employee password** opens
the employee side, so the two passwords **must be different** (the SQL
script refuses identical passwords). **Employee side works on the shop
computer only, never on a phone** — entering the employee password on a
phone shows “Employee login works on the shop computer only.” Owner side
works on computer and phone equally. This design supports one owner + one
employee login; more employees later would need ids/usernames back.
Owner changes either password and switches employee login on/off in
**Users**. Never commit or share the filled-in login script.

Product categories are RTC's exact 14, in this order: Asian paints,
Birla opus, F cpvc, F upvc, K cpvc, K upvc, KING, ASTRAL, PIDILITE, LOCK,
DEEP PAINTS, AQ, BIRLA, BRUSH. New categories are added by the owner in
**Products → Manage Categories** (Add category at the top of that dialog)
and appear after these; Add/Edit Product picks an existing category or
leaves it blank. **No Add Product field is compulsory** — name, code,
category, unit, selling price, opening qty and opening price may all be
left blank so stock still goes in; whatever is not entered shows **—**
on the product card and can be filled later from Edit Product.

## Run locally

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env.local` and fill the two public values (never
the service-role/secret key). Without them the app shows the setup screen.

## Deploy (Vercel + Supabase free tiers)

1. Push this folder to GitHub and import it in Vercel
   (framework **Vite**, build `npm run build`, output `dist`).
2. Complete [`supabase/SETUP.md`](supabase/SETUP.md), add
   `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` in
   **Vercel → Settings → Environment Variables**, then **Redeploy**.
3. Open the URL on the shop PC and phones → **Add to Home Screen /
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
- Stock, average price, order/estimate numbers, totals and dues are computed
  by **server functions (RPCs)** in one transaction. The browser's totals
  are not trusted, overselling is rejected, and direct writes to bills,
  items, payments and movements are revoked.
- Employees cannot delete/void anything, edit orders/purchases/parties/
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
  bills only for employee), compact Order / Purchase / Expense / Product
  actions, a short “Needs your attention” list, today’s activity, and
  **See full report** (owner). Detail lives one tap deeper.
- **Dashboard (desktop)** — today’s sales/purchases/expenses, net profit
  with margin (owner), stock value, dues, low-stock list with one-tap
  Purchase, 7-day sales chart, recent orders, quick actions and setup
  checklist. **Day Closing is in Reports only**, not on the dashboard.
- **Products / Stock** — search by name or plain numeric code (exact code
  first), category + low-stock filters. Add/edit product picks a category
  from the dropdown of existing categories, or leaves it **—** — there is
  no add-category option on that page, and no field on the form is
  compulsory (blank details show as **—** on the card, filled later). The owner adds, renames and deletes categories in
  **Manage Categories** (Add category at the top of the dialog; each row
  shows its product count; deleting a category products use asks where
  to move them first).
  **Low stock is one shop-wide rule** — Settings → **Low stock alert qty**
  (default 10): every product warns when stock is at that qty or below.
  Add/Edit Product has no per-product alert field and no Brand field
  (a brand already stored from CSV import is kept and still searchable).
  Product page shows purchase
  history, sales history, stock movements, average/last purchase price
  (owner), stock adjustment and archive (owner).
- **Product CSV import (owner)** — **Products → Import Products (CSV)**:
  download the template, upload name/code/category/brand/unit/selling
  price/opening stock/opening cost, preview row errors and
  duplicates, choose **Skip existing** or **Update existing**, then import
  with a result summary. This is how the numbered catalogue gets in. Owner import may create
  categories named in the sheet; that is the only bulk path that does.
  Blank name/code/category/price cells import as blank (dash on the
  card); in Update mode blank cells never wipe details already known.
- **Purchases** — supplier identified by **mobile number (required)**; name
  optional. An existing number auto-fills the name and shows dues; a new
  number creates the supplier on save. Each item row starts with a **Code**
  box: type the plain product code and the product name fills automatically,
  with the last purchase rate prefilled (blank if never purchased); or
  search by name in the Product box. Enter flows Code → Qty → Rate → next
  code. Saving increases stock and updates
  the weighted average purchase price. Owner can edit/delete a purchase
  (atomic stock + average recompute; delete is blocked if stock is sold).
- **Orders** — customer identified by **mobile number
  (required)**; name optional; no anonymous orders. Fast entry by typing the
  plain numeric **product code + Enter**, or search by code/name. Discount
  ₹ or %, paid/due with Full/Half, payment-mode pills, sticky total on
  mobile. Cannot sell more than stock. Order numbers are automatic (`ORD-0001…`, prefix editable in Settings).
  **Tally-style Enter navigation everywhere:** Enter moves to the next
  field in every form (Shift+Enter goes back, Ctrl+Enter saves). Billing
  flows code → Qty → Rate → next item; Enter on an empty item jumps to
  Discount. WhatsApp order sharing uses the customer’s number; print A4 / 80mm / 58mm
  (printed heading is just **RTC Hardware** with **ESTIMATE** below it,
  for orders and estimates both); repeat order; receive due payments. Owner can edit an order (same order
  number, “Edited” marker, stock/cost/dues recalculated atomically) or
  delete it (stock restored, dues/profit removed, number never reused).
- **Sales Returns** — **Return Items** on the Orders list and on any
  order (owner and employee can create one at the counter): enter return
  qty per line (rate locked to the billed rate, never more than sold
  minus already returned; multiple partial returns allowed, estimates
  cannot be returned). Return value is qty × billed rate minus the
  proportional share of the order discount. Settlement: **Adjust
  against due** (this order first, then oldest dues; any excess stays
  as the customer's **advance balance**, usable later from the customer
  page with **Use Advance**) or **Refund now** (Cash/UPI/Card/Bank
  Transfer). Default is adjust when the customer owes, refund when fully
  paid. Stock goes back (average cost unchanged), and every number
  updates: order net total + Partially/Fully Returned status, customer
  dues/advance, dashboard today sales/profit, Profit & Loss (Gross
  sales, Less: Sales returns, Net sales; COGS reversed at the original
  cost snapshot on the return date), Day Closing returns/refunds split,
  product total sold and history. **Sales Returns** screen lists/searches
  all returns (RET-0001…, never reused) with a printable return slip
  (RTC Hardware / ESTIMATE heading, against Order ORD-xxxx) and
  WhatsApp/copy text. Editing/deleting a return is owner-only and
  reverses stock, dues, advance/refund and profit; an order with a
  return cannot be edited/deleted until the return is deleted.
- **Estimates** — **Order | Estimate** toggle on the order form, same flow
  (phone required, code entry, discount) but an estimate deducts **no
  stock**, has **no paid/due**, and does not affect profit, dues, day
  closing or sales reports. Optional validity days (default 7), numbers
  `EST-0001…`, print/share clearly labelled **ESTIMATE**. The Estimates
  screen searches by phone/name/number, filters
  Open/Converted/Expired/Cancelled, and shows age. **Convert to Order**
  opens a prefilled order showing each line’s estimate rate vs today’s
  selling price (changed lines flagged, e.g. ₹420 → ₹450), totals on both
  bases, and a **Use estimate rates / Use current rates** choice (still
  editable per line). Saving deducts stock, marks the estimate Converted
  with the order number, and double-conversion is blocked. Converted
  estimates are kept so the order link stays intact.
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
  gross sales, less sales returns, net sales, COGS, gross profit + margin, expenses, net profit/loss, purchases,
  stock value, 7-day chart, top products, category sales, **Day Closing**
  (collection split, net cash movement, copyable summary), CSV downloads
  and print.
- **Users (owner only)** — change owner password, change employee
  password, edit display names, and the employee **Login ON/OFF** toggle.
  Login itself is password only (see above); employee side is
  computer-only, never on a phone.
- **Settings (owner only)** — shop name (default **RTC Hardware**), phone,
  address, GSTIN, order prefix, low-stock alert qty (shop-wide,
  default 10), bill print size,
  backup download/restore, and guarded clear-all.

### Owner vs Employee

Employees can make orders, estimates, purchases and sales returns
(at the counter), add/view expenses,
pick an existing category while adding products (only the owner can add
categories, in Manage Categories), enter the opening stock price per
piece while adding a product (stored for the owner's average cost;
the employee cannot read it back), and see stock quantities and
selling prices and purchase rates. Employees cannot see average cost price, stock value,
profit, reports, users or settings, and cannot delete anything or edit
bills/parties/categories/payments. This is enforced by the database as
described above.

## How average price and profit are calculated (plain words)

- **Average purchase price** is a weighted average. Example: 10 bags at
  ₹350 average, buy 10 more at ₹400 → new average =
  (10×350 + 10×400) ÷ 20 = **₹375**.
- **Profit on a sale** = selling amount − (qty × average purchase price at
  the time of sale). The cost is snapshotted on each bill, so later
  purchases never change old bills’ profit. Editing an order keeps the
  original cost snapshot for products already on the bill.
- **Net profit** = gross profit (sales − cost of goods sold) − expenses.
- **Stock value** = current stock × average purchase price.
- **Editing the opening stock price** (owner, Edit Product) recomputes
  the average from opening stock plus all active purchases:
  (opening qty × new opening price + Σ purchase qty × rate) ÷
  (opening qty + Σ purchase qty). Past orders keep their cost
  snapshot, so old profit does not change. The employee login has no
  opening-price field on Edit Product and is rejected by the server.

## Data, backup and honest limits

- Shop data is shared live across devices (realtime updates +
  refetch on focus/after saves). Saving needs internet; offline queueing is
  intentionally out of scope.
- Download a backup from **Settings** regularly and before major changes.
- Live Supabase Auth, the Edge Function, realtime two-device behaviour,
  real-phone PWA install and physical thermal printing must be verified
  during setup (checklist in `supabase/SETUP.md`) — they cannot be proven
  from this repo alone.

## 2-minute walkthrough (real logins, after setup)

1. Type the **owner password** (only field on the login screen) → Home: “Today’s sales — bills and profit after
   expenses in one glance.” Point at *Needs your attention*: low stock,
   customers owe you, you owe suppliers.
2. **Fast order entry:** New Order → type product code `101` + Enter, add another
   item, enter the customer mobile number (existing customer auto-fills),
   tap **Full** paid → Save Order. No fast-moving grid; codes are the plain
   numbers staff know by heart.
3. **Estimate:** switch the form to **Estimate**, save one, open
   **Estimates**, then **Convert to Order** — show the rate-change flags
   and the estimate-rates vs current-rates choice.
4. **WhatsApp + print:** on a saved order, share on WhatsApp to the
   customer’s number; show A4 / 80mm / 58mm print sizes.
5. **Products → Cement**: stock, selling price, average purchase price,
   purchase history. Show **Import Products (CSV)** for the full numbered
   catalogue and **Manage Categories**.
6. **Reports:** Day Closing + Profit & Loss live here (not crowding the
   dashboard/home).
7. Logout → on the shop computer, type the **employee password**: same billing and estimates, but no cost,
   profit, reports, users or settings. Then owner **Users → Login OFF**
   shows how access is cut off anywhere.

## Tech

Vite + React + TypeScript, custom CSS, installable PWA, and
`@supabase/supabase-js`. Pure business logic lives in
`src/store.ts` (business logic; mirrors the server rules), the Supabase data layer
in `src/backend.ts`, UI in `src/App.tsx`, schema/RPCs in
`supabase/migrations/0001_secure_backend.sql`, and employee-login management
in `supabase/functions/manage-employee/index.ts`.

```bash
npm test            # logic + backend-mapping + full-system simulation tests
# Full QA evidence: Full-System-Test-Report.md
npm run typecheck   # TypeScript
npm run build       # typecheck + production build
```
