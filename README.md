# Hardware Store Business System

A simple business system for a hardware store: **stock, purchases, sales,
expenses, purchase history of every product, average purchasing price,
profit / loss**, with separate **Owner** and **Employee** logins.

One codebase works as both:

- **Web version** — open in any browser on PC/laptop (sidebar layout).
- **PWA (mobile app)** — open the same link on a phone and "Add to Home
  Screen" / Install App. It gets an icon, opens full-screen, and the app
  shell works offline.

Placeholder shop name is **"Shree Hardware Store"** — change it in
**Settings** (owner login). It comes with realistic demo data (14 hardware
products, 3 suppliers, customers, ~3 weeks of purchases/sales/expenses) so
it can be presented immediately.

## Demo logins

| Role     | Username   | Password      |
|----------|------------|---------------|
| Owner    | `owner`    | `owner123`    |
| Employee | `employee` | `employee123` |

Change passwords from **Users** (owner) before real use.

## Run locally

```bash
npm install
npm run dev
```

Open the URL Vite prints (default http://localhost:5173). On a phone on the
same Wi-Fi, use the "Network" URL Vite prints.

## Deploy (Vercel, free tier is fine)

1. Push this folder to a GitHub repo (or drag-and-drop deploy).
2. In Vercel: **Add New → Project → Import** the repo.
3. Framework preset: **Vite**. Build command `npm run build`, output `dist`.
   No environment variables needed for this build.
4. Deploy, open the URL on the shop PC and on phones → browser menu →
   **Add to Home Screen / Install App**.

## What's new in the polish pass

The first draft worked; this pass makes it feel like a premium product and
adds the extras that win clients:

- **Polished entry fields everywhere** — big touch-friendly inputs, ₹ prefix
  on money fields, unit labels on quantities, focus lift, plain inline
  errors ("Only 5 pcs in stock — reduce qty"), helper text, qty **− / +
  steppers**, searchable product picker (name, code, stock, price;
  keyboard friendly), payment mode as tap pills (Cash/UPI/Card/Credit),
  Today/Yesterday date chips, Paid **Full / Half / Clear** buttons,
  discount in **₹ or %**, and a sticky Total/Due + Save bar on mobile
  billing screens so the total is always visible.
- **Saving animations** — every save shows a spinner "Saving…" then a
  success check and a toast ("Sale saved · INV-0018"). No double-submit.
  Custom confirm dialogs (no ugly browser popups), slide-in toasts, boot
  splash, page transitions, animated dashboard numbers, count-up stats.
  All animations respect the phone's "reduce motion" setting.
- **Fast billing** — "Fast-Moving Items" tap-to-add grid on New Sale (tap
  again to increase qty), product-code quick-add (type `CEM-50`, Enter —
  works like a barcode scanner), recent-customer one-tap chips.
- **WhatsApp bill sharing** — after saving, "Share on WhatsApp" sends the
  formatted bill to the customer's number (or Copy Bill Text). Customer
  page has a one-tap **due reminder** on WhatsApp. Low-stock **reorder
  list** can be copied/shared in one tap.
- **Day Closing (owner)** — in Profit & Loss (and on the desktop
  dashboard): today's sales, collection
  split Cash/UPI/Card/Bank, expenses, purchases paid, **net cash
  movement**, with a copyable summary to send yourself at night.
- **Low-stock one-tap purchase** — "Purchase" button on low-stock items
  opens New Purchase prefilled with product, suggested qty, last supplier
  and last rate.
- **Thermal receipts** — print bills as A4 invoice, **80mm** or **58mm**
  receipt; the choice is remembered (Settings → Bill print size).
- **First-run setup checklist** — after clearing demo data, the owner
  home guides setup (shop name, password, first product/purchase/
  sale, employee login); on desktop it shows as a progress-ring card, on
  mobile as one slim "Needs your attention" row.
- **Global search** — Search button (or Ctrl+K / `/` on desktop): find any
  product, customer, supplier or bill and jump straight to it.
- **Repeat bill / repeat purchase** — one tap recreates a past bill with
  today's date.
- **Offline indicator** + polished install banner; **backup reminder**
  (Settings shows last backup date; gentle home nudge if stale).
- **Simple mobile home** — the phone home answers one question at a
  glance: *"How is my shop today?"* One big number (today's sales), one
  plain sentence ("2 bills · Profit ₹2,853 after expenses"), four compact
  action buttons, a short "Needs your attention" list in plain words
  ("2 items running low — order soon", "Customers owe you ₹62,352"), and
  today's activity. Everything else — purchases/expenses today, stock
  value, margin %, collection split, day closing, 7-day chart — moved one
  tap deeper into **See full report** (Profit & Loss), so nothing is lost.
  The desktop dashboard keeps the full rich view.

Existing device data from the first draft loads unchanged — new settings
(print size, backup date, checklist) simply get sensible defaults.

## What it does

- **Home (mobile/tablet)** — calm, glanceable: greeting, today's sales as
  one big number with a plain sentence (bills + profit/loss after expenses
  for owner; bills only for employee), compact Sale / Purchase / Expense /
  Product (employee: Stock) buttons, "Needs your attention" plain-language
  rows (low stock, customer/supplier dues for owner; setup/backup/install
  only as one slim row when the list is short), today's activity (last 4
  entries, tap to open), and **See full report** (owner).
- **Dashboard (desktop)** — the full rich view: greeting, today's sales /
  purchases / expenses, net profit today with margin % (owner), stock
  value, customer & supplier dues (tap through), low-stock list with
  one-tap Purchase, **Day Closing** card, last-7-days sales chart (tap a
  bar for its value), recent bills, quick actions, setup checklist and
  backup reminder when relevant.
- **Products / Stock** — search, category + low-stock filters; add/edit
  product (name, code, category, brand, unit, selling price, opening stock,
  low-stock alert). Tap a product for **full purchase history** (date,
  supplier, bill no, qty, rate, amount), sales history, stock movement
  ledger, average purchase price, totals. Owner can adjust stock (with
  reason) and remove products (history stays in old bills).
- **Purchases** — supplier (pick existing or type a new name), date, bill
  no, multiple items, discount, paid/due, payment mode. Saving **increases
  stock** and updates the **average purchase price**. View bills, pay
  supplier dues, void a purchase (owner; stock and average price are
  reversed).
- **Sales / Billing** — fast-moving tap-to-add grid, code quick-add, recent
  customers; customer name/phone optional (walk-in default), multiple items
  with live stock shown, rate auto-filled from selling price (editable),
  discount ₹ or %, paid/due with Full/Half buttons, Cash/UPI/Card/Credit
  tap pills. **Cannot sell more than stock.** Bill numbers are automatic
  (INV-0001…). **Share the bill on WhatsApp**, print A4/80mm/58mm, repeat a
  past bill, receive due payments, void a sale (owner; stock comes back).
- **Expenses** — rent, salary, electricity, transport, tea/food,
  maintenance, other + your own categories; month/category filters; edit,
  delete (owner).
- **Customers & Suppliers** — auto-created from bills, or add manually.
  Total billed, paid, balance due; tap to see all their bills and payments;
  record payments (oldest due settled first).
- **Profit & Loss (owner only)** — Today / This week / This month / Custom:
  sales, cost of goods, gross profit with margin %, expenses, **net profit
  or loss** (clearly labelled), purchases, stock value, last-7-days sales
  chart, top 5 products by profit, category-wise sales, **Day Closing**
  (collection split Cash/UPI/Card/Bank, net cash movement, copyable
  summary), CSV downloads (sales/purchases/expenses/stock), print report.
  This is where all the mobile-home detail lives — one tap from home.
- **Users (owner only)** — add employee logins, activate/deactivate, reset
  passwords, change owner password.
- **Settings (owner only)** — shop name, phone, address, GSTIN, invoice
  prefix, default low-stock qty, **bill print size (A4/80mm/58mm)**;
  **backup download/restore (JSON)** with last-backup date, reset to demo
  data, clear all data to start fresh (setup checklist then guides you).

### Owner vs Employee

Employees can make sales and purchases, add/view expenses, and see stock
quantities and selling prices. Employees **cannot** see purchase/cost price,
average price, stock value, profit, reports, users or settings, and cannot
void bills or delete anything. This is enforced in the navigation and in
what is rendered on every screen.

## How average price and profit are calculated (plain words)

- **Average purchase price** is a weighted average. Example: 10 bags in
  stock bought at ₹350 average, you buy 10 more at ₹400 →
  new average = (10×350 + 10×400) ÷ 20 = **₹375**. Every purchase updates it
  this way, so it always reflects what your current stock actually cost.
- **Profit on a sale** = selling amount − (qty × average purchase price at
  the time of sale). The cost is saved on each bill, so later purchases
  never change old bills' profit.
- **Net profit** = gross profit (sales − cost of goods sold) − expenses.
  If expenses are more, it shows **Net Loss** in red.
- **Stock value** = current stock × average purchase price, for all
  products.

## Data & backup — please read (honest limits)

- This build stores data **on the device/browser being used**
  (localStorage). It is instant to demo and fine for single-device use,
  but the owner's PC and an employee's phone will **not** see each other's
  entries yet, and clearing browser data erases it.
- **Download a backup** regularly from Settings → Backup, and before
  changing device. Restore from the same screen.
- Logins in this build are for separating owner/employee views on a shared
  device; they are not server-grade security.
- **Production next phase (multi-device):** `supabase/schema.sql` contains
  the full database design (users/profiles, products, suppliers, customers,
  purchases + items, sales + items, expenses, payments, stock movements,
  row-level-security notes). Moving the data layer to Supabase Auth +
  Postgres makes the same app work live across PC and phones with real
  security. The screens and calculations stay the same.

## 2-minute presentation walkthrough

1. Login as **owner** (tap the Owner card) → Home: "Today's sales
   ₹12,700 — 2 bills, profit ₹2,853 after expenses." Point at *Needs your
   attention*: low stock, customers owe you, you owe suppliers. "One
   glance and you know your shop." (On a PC the dashboard shows the full
   detailed view instead.)
2. **Wow 1 — Fast billing:** New Sale → tap Cement twice in Fast-Moving
   Items (watch "× 2 in bill"), type `ELC-LED9` + Enter to add bulbs by
   code, tap a recent customer, tap **Full** paid → Save Bill (spinner →
   check → toast with bill number). Total stayed visible in the sticky bar
   the whole time.
3. **Wow 2 — WhatsApp bill:** on the saved bill, tap **Share on WhatsApp**
   — the customer gets a neat formatted bill. Show the print-size choice
   (A4 / 80mm / 58mm thermal) and Repeat Bill.
4. **Products → Cement 50kg Bag**: stock, selling price ₹420, **average
   purchase price**, last purchase price, full purchase history at
   different rates. On the desktop Dashboard (or Products → Low stock
   only), tap **Purchase** on a low-stock item — the purchase form opens
   prefilled with supplier, qty and rate.
5. **Wow 3 — Day Closing:** from Home tap **See full report** → Day
   Closing — sales, collection split Cash/UPI, expenses, purchases paid,
   net cash movement. Tap Copy Summary: "send this to yourself every
   night when you close the shop."
6. **Profit & Loss** (same screen): This Month — sales, gross profit with
   margin, expenses, net profit, stock value, 7-day chart, top products;
   download Sales CSV. Use **Search** (top) to jump to any bill instantly.
7. Logout → login as **employee**: same fast billing, but no cost price, no
   profit, no day closing, no reports. "Your staff can bill in seconds;
   only you see the margin."
8. Settings: change shop name live, show backup download + last-backup
   date. Mention: clear demo data and the setup checklist walks the owner
   through going live.

## Tech

Vite + React + TypeScript, custom CSS (no heavy UI framework), installable
PWA (manifest + service worker). Business logic lives in `src/store.ts` as
pure functions with unit tests in `tests/logic.test.ts`:

```bash
npm test        # logic tests: average price, stock, profit, voids, dues, P&L
npm run build   # typecheck + production build
```
