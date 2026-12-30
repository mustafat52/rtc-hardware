# RTC Hardware — Full-System Test Report

Date: 29 December 2026  
Scope: demo/local logic, UI, print CSS/DOM, throwaway local PostgreSQL backend.
Live Supabase was **not** contacted. Demo data was **not** wiped.
The parked stock-alert-settings change was **not** built.

## Headline numbers

| Area | Result |
|---|---:|
| Random shop simulation | **1,200 operations** — 4 seeds × 300 ops |
| Invariant checks | **1,200** — after every operation |
| Seeds | 11, 42, 777, 20261229 |
| Scripted exact-figure scenarios | 4 test groups covering counter sale/part-payment/day closing/P&L, estimate rate-change both bases, supplier credit/edit/phone correction/backup, WhatsApp/share/reorder/status stamps |
| Edge/regression test groups | 4 groups: invalid money/stock/phone/duplicate code/double void, decimal qty/paise/code search/category/party, CSV BOM/quoted multiline/duplicate/extra/missing/update, malformed backup/sequence |
| Unit tests | **52/52 passed** (logic 36, backend mapping 7, full-system 9) |
| UI crawl | **88 screens**, 15 scripted clicks/Enter actions, desktop 1280 + mobile 390 + mobile 360, owner + employee, wrong-password check |
| UI overflow / console errors in crawl | **0 / 0** |
| Local PostgreSQL SQL checks | **39 assertions** (19 assert + 20 expect-error), fresh 0001 and old-0001 → 0002 upgrade both passed |
| Performance seed | 2,000 products, 1,000 sales, 1,000 purchases |

Random operations covered purchases at varying rates, sales with discount/part/full/credit, estimates create/convert both bases/cancel/delete, edit/delete/void invoices and purchases, expenses CRUD, customer/supplier payments and payment edit/delete, stock adjustments, product/category create/edit, CSV import skip/update, and party phone identity. Invariants after every operation: stock never negative; stock = opening + active purchases − active sales ± adjustments; movement balance equals stock; dues = billed − paid per party; deleted/void bill due = 0; bill/estimate numbers unique; converted estimate linked at most once; P&L sales/COGS/expenses tie to raw records; day closing ties to raw sales; employee home summary contains no profit/receivable/payable.

## Performance (local, 2,000 products + 1,000 sales + 1,000 purchases)

- Exact numeric-code search: **4 ms**
- Name search: **14 ms**
- Profit & loss over 1,000 bills: **7 ms**
- Party summaries: **1 ms**
- Last-purchase-rates map: **3 ms**
- Owner home summary: **56 ms**
- Day closing: **2 ms**

Fixes behind this: backend pagination (no silent 1,000-row truncation), backend item grouping by map, one-pass party dues/last-purchase-rates, and render caps (first 100 rows/cards + Show more) on products, sales, purchases, estimates, expenses, parties, party bills/payments and product histories.

## Bugs found and fixed

### Data / money / stock
1. CSV import-update overwrote opening stock while also adding an adjustment, breaking stock identity. Now preserves opening baseline and records the delta adjustment; same in SQL.
2. Deleted bill still reported a due. Non-active bills now due ₹0 everywhere.
3. Same product twice in one sale at different rates silently merged to the first rate. Now separate lines per rate; aggregate qty checked against stock.
4. Void after delete restored stock a second time. Only active bills can void/delete.
5. Discount/paid larger than the bill were silently clamped. Now plain errors; paid-over-total tells counter to return change. Credit mode with paid amount rejected.
6. NaN/negative/zero/invalid qty, rate, expense, adjustment, product and settings values could propagate. Validated in demo logic, UI and SQL.
7. Duplicate product codes (case/spaces) were allowed, so numeric-code billing could pick the wrong product. Blocked in UI, demo logic, CSV preview and SQL unique index; bare exact code now resolves in item rows.
8. Phone numbers with letters normalised into a valid-looking mobile. Rejected.
9. Money display rounded paise away at ₹1,000+. Paise now shown when non-zero.
10. Comma numbers such as `1,500` parsed as `1`. Money inputs parse commas/₹ correctly.
11. Category used only by an archived product could be deleted and then reappear. Archived products now count as using the category.
12. CSV parser broke on quoted multiline fields, Excel BOM, extra/missing columns and duplicate codes in file. Proper CSV parser with row errors.
13. Party delete was trapped by payments on deleted/void bills and by foreign keys. Now active records block; deleted-bill payments no longer trap forever.
14. Backup restore accepted malformed files and could reuse bill numbers. Full shape validation and sequence raised past restored maximum; SQL restore also validates before deleting current data and restores estimate links.
15. Corrupt demo localStorage was overwritten with seed; storage-full saves were swallowed. Corrupt copy is preserved and surfaced; save failure warns.
16. Day-closing dues were rewritten by later payments. Dues-created now means unpaid at end of that date.
17. Sale item profit did not allocate discount. P&L/top-products allocate discount proportionally so item profit ties to gross profit.

### Backend / security
18. Backend fetch silently truncated at the PostgREST row limit. All tables paginate in stable order.
19. Item tables were ordered by a non-existent `created_at`, which would fail live. Added `seq` identity columns and order by them.
20. No duplicate-save protection: a lost response after server save could duplicate bills/purchases/payments/expenses/products/estimates on retry. Stable per-form request IDs + SQL idempotency keys; same form retry returns original result, changed payload asks to refresh/check.
21. Service worker cached authenticated Supabase reads, so stale shop data could look live after logout/offline. Only same-origin app shell/static assets cached; API/auth never cached; logout clears cache.
22. Direct product edits could create missing categories / blank fields. SQL trigger trims/defaults and creates category row.
23. SQL gaps fixed: selling price > 0, Credit+paid, estimate validity/archived product, update-purchase removed-product average recompute, import-update opening preservation, clear/restore idempotency cleanup, duplicate code/invoice restore guards.
24. Employee cost tables remain owner-only in RLS; inactive and anon denied; direct writes revoked — re-verified on local PostgreSQL. Edge Function was statically reviewed only (no live deploy).

### UI / client workflow
25. Refresh/Back lost place and unsaved sale/purchase forms. Hash routing restores screen; sale/purchase drafts persist in sessionStorage and clear on save/cancel/logout.
26. Modal could close during save and reopen for a duplicate entry; navigation/logout during save. Global mutation guard blocks close/navigation/logout while saving.
27. Confirm dialogs could be orphaned by overlap, double-resolved, or left without focus/Escape. Fixed with busy/focus/Escape/overlap guard.
28. Print left a stale invoice for later Ctrl+P; void/deleted/cancelled documents lacked stamps; thermal width + margins exceeded paper. Print clears after print, status stamps added, 80mm content 72mm and 58mm content 48mm.
29. Edit-invoice over-stock warning ignored original bill qty; estimate over-stock looked like an error; duplicate rows were not aggregated. Fixed.
30. Existing party name could be silently overwritten / stale autofill remained after phone change. Existing name is locked with “edit in Customers/Suppliers” hint; stale autofill clears.
31. Global search showed records for an empty query and Enter did nothing. Empty shows hint only; Enter opens first result; Escape closes.
32. Dead/silent actions fixed: SKU Add with empty code, category rename empty/unchanged, import with no valid rows, converted-estimate dead link risk, settings danger-box Enter, Manage Categories Enter.
33. Employee low-stock/repeat-purchase prefills exposed last purchase rate. Employee prefill rate is blank.
34. Users password fields were plain text. Now password inputs with new-password autocomplete.
35. Settings accepted weak phone/GSTIN/prefix/low-stock values; restore asked for typed phrase after file choice. Validation added; phrase checked before file picker; danger text cleared after use.
36. Reports/list date ranges From > To or empty showed silent zeros/Invalid Date. Plain validation added; CSV export neutralises spreadsheet formula injection.
37. Backend-audit follow-ups: estimate conversion is bound to the estimate customer's mobile number (demo + SQL); raw database constraint/FK errors are mapped to plain language; realtime no longer subscribes to owner cost tables; overlapping refreshes cannot overwrite fresher state; inactive users can read their own profile so login says “deactivated”, not “not set up”.
38. Mobile overflow/input-zoom/touch-target risks: 16px mobile inputs, stat/list wrapping, offline pill max-width, small buttons/chips minimum 44px on mobile.

## Client-policy questions (not invented)

1. **Employee purchase-rate visibility:** employees can still see purchase list/detail rates, repeat-purchase context and supplier dues, while avg cost/profit/stock value are hidden. Users copy says employees cannot see cost price. Decide: keep purchase history visible for counter work, or move purchase rates owner-only in UI + database.
2. **Employee permissions:** edit product selling price/code/unit, edit any expense, add product with opening stock, create category, cancel/convert estimates, record payments, view party dues.
3. **Average-cost definition:** purchase uses moving weighted average on current stock; delete/edit purchase recomputes all-time opening + active purchases. After intervening sales these can differ. Import-update sets avg from sheet; later recompute may overwrite. Needs one canonical definition.
4. **Advance payments:** paid more than total is rejected and change returned. Confirm no customer advance/credit-balance ledger is needed.
5. **Zero-rate lines:** product selling price must be > 0; sale/purchase/estimate rate ₹0 is allowed with a visible warning in item rows. Decide warn/confirm/block, especially employee ₹0 sale.
6. Decimal qty for pcs vs kg/metre; future/backdated bills/expenses/payments.
7. Deleted converted invoice: estimate stays converted and cannot reconvert. Decide if owner should be able to reconvert.
8. Draft persistence in backend mode uses tab-only sessionStorage containing phone/items. Confirm acceptable, or disable drafts in backend mode.
9. Receipt size persistence: owner choice saves as shop setting; employee choice is print-only in backend mode.
10. Clear-all resets bill/estimate sequences for a true fresh start. Confirm bill-number reuse after fresh start is acceptable.
11. Tally opening-balance import scope and stock-alert settings change remain parked/future.

## Remaining risks / live-only checks

- Real Supabase Auth login/session, deployed `manage-employee` create/reset/ban/unban, realtime two-device updates, existing-session death after Login OFF.
- Whether Mustafa already ran old 0001: fresh project uses current 0001 only; already-run old 0001 must run `0002_full_test_fixes.sql` once (duplicate-code cleanup warning at top of file).
- Vercel env vars + redeploy on the real project.
- Real-phone PWA install, GPS is not used, physical A4/80mm/58mm printer output.
- Live backup restore/clear against Supabase.
- Employee purchase-rate policy above is the main open secrecy decision.

## Verification commands run

- `npm test` — 52/52
- `npm run build` — passed (chunk-size warning only)
- Dummy backend-env build — passed
- Local PostgreSQL 16: fresh 0001 + 39 SQL checks passed; old 0001 → 0002 upgrade + same 39 checks passed
- Headless Chromium crawl: 88 screens, 0 overflow, 0 console/page errors
