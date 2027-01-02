// Core data model + business logic for the hardware store system.
// Pure functions over a single state object so they can be unit-tested.
// Current build persists state in localStorage (per device). See
// supabase/schema.sql + README for the multi-device production phase.

export type Role = 'owner' | 'employee';

export const RTC_CATEGORIES = [
  'Asian paints', 'Birla opus', 'F cpvc', 'F upvc', 'K cpvc', 'K upvc',
  'KING', 'ASTRAL', 'PIDILITE', 'LOCK', 'DEEP PAINTS', 'AQ', 'BIRLA', 'BRUSH',
] as const;

export interface User {
  id: string;
  name: string;
  username: string;
  passwordHash: string;
  role: Role;
  active: boolean;
}

export interface Product {
  id: string;
  name: string;
  code: string;
  category: string;
  brand: string;
  unit: string;
  sellingPrice: number;
  openingStock: number;
  openingCost: number;
  stock: number;
  avgCost: number; // weighted average purchase price
  archived: boolean;
}

/** Shown wherever a product detail was not entered yet. */
export const DASH = '—';

/** Product name for display: dash when staff have not entered it yet. */
export function productDisplayName(p: { name: string }): string {
  return p.name.trim() || DASH;
}

/**
 * Name snapshot stored on order/purchase/estimate lines: the entered
 * name, else its code so the printed bill still identifies the item,
 * else a dash.
 */
export function productBillLabel(p: { name: string; code: string }): string {
  return p.name.trim() || (p.code.trim() ? `Code ${p.code.trim()}` : DASH);
}

export interface Party {
  id: string;
  name: string;
  phone: string;
  address: string;
}

export interface PurchaseItem {
  productId: string;
  productName: string;
  qty: number;
  rate: number;
  amount: number;
}

export interface Purchase {
  id: string;
  supplierId: string;
  supplierName: string;
  date: string; // yyyy-mm-dd
  billNo: string;
  items: PurchaseItem[];
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  paymentMode: string;
  status: 'active' | 'void' | 'deleted';
  createdBy: string;
  editedAt?: string | null;
}

export interface SaleItem {
  id?: string;
  productId: string;
  productName: string;
  qty: number;
  rate: number;
  amount: number;
  avgCost: number; // cost snapshot at time of sale, for profit
}

export interface Sale {
  id: string;
  billNo: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  date: string;
  items: SaleItem[];
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  paymentMode: string;
  status: 'active' | 'void' | 'deleted';
  createdBy: string;
  editedAt?: string | null;
  estimateId?: string | null;
}

export interface EstimateItem {
  productId: string;
  productName: string;
  qty: number;
  rate: number;
  amount: number;
}

export type EstimateStatus = 'open' | 'converted' | 'cancelled';

export interface Estimate {
  id: string;
  estimateNo: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  date: string;
  validityDays: number;
  items: EstimateItem[];
  subtotal: number;
  discount: number;
  total: number;
  status: EstimateStatus;
  convertedSaleId?: string | null;
  convertedBillNo?: string | null;
  conversionBasis?: 'estimate' | 'current' | null;
  createdBy: string;
  editedAt?: string | null;
}

export type ReturnSettlement = 'adjust' | 'refund';

export interface SalesReturnItem {
  saleItemId?: string | null;
  productId: string;
  productName: string;
  qty: number;
  rate: number; // original billed rate, locked
  amount: number; // qty x rate, before discount share
  netAmount: number; // after proportional order-discount share
  avgCost: number; // original cost snapshot (owner only in backend)
}

export interface SalesReturn {
  id: string;
  returnNo: string; // RET-0001, never reused
  saleId: string;
  billNo: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  date: string;
  items: SalesReturnItem[];
  subtotal: number; // gross returned value at billed rates
  discountShare: number; // proportional share of the order discount
  total: number; // net credit value of the return
  settlement: ReturnSettlement;
  adjustedAmount: number; // credit applied against customer dues
  refundAmount: number; // cash/UPI/... handed back now
  refundMode: string;
  advanceAmount: number; // excess kept as customer advance / refund payable
  reason: string;
  status: 'active' | 'deleted';
  createdBy: string;
  editedAt?: string | null;
}

export interface Expense {
  id: string;
  date: string;
  category: string;
  amount: number;
  paymentMode: string;
  note: string;
  createdBy: string;
}

export interface Payment {
  id: string;
  partyType: 'supplier' | 'customer';
  partyId: string;
  partyName: string;
  billId: string; // purchase id or sale id this payment settles
  billNo: string;
  date: string;
  amount: number;
  mode: string;
  note: string;
  /** Set on 'Sales Return' allocation rows: the return they belong to. */
  returnId?: string | null;
}

export interface Movement {
  id: string;
  productId: string;
  date: string;
  type: 'opening' | 'purchase' | 'sale' | 'adjustment' | 'void-purchase' | 'void-sale' | 'sales-return' | 'void-sales-return';
  qty: number; // signed
  rate: number | null;
  ref: string;
  note: string;
  balanceAfter: number;
}

export type ReceiptSize = 'a4' | '80mm' | '58mm';

/** One shop-wide low-stock threshold (Settings, owner only). Default 10.
 *  A product is low when stock <= threshold (boundary included, as before).
 *  There is no per-product alert qty any more. */
export const DEFAULT_LOW_STOCK_THRESHOLD = 10;

export function lowStockThreshold(state: State): number {
  const v = state?.settings?.defaultLowStock;
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : DEFAULT_LOW_STOCK_THRESHOLD;
}

export function isLowStock(product: Pick<Product, 'stock' | 'archived'>, threshold: number): boolean {
  return !product.archived && product.stock <= threshold;
}

export function lowStockProducts(state: State): Product[] {
  const threshold = lowStockThreshold(state);
  return state.products
    .filter((p) => isLowStock(p, threshold))
    .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name));
}

export interface Settings {
  shopName: string;
  phone: string;
  address: string;
  gstin: string;
  invoicePrefix: string;
  defaultLowStock: number;
  nextBillSeq: number;
  nextEstimateSeq?: number;
  nextReturnSeq?: number;
  // Added in polish pass — optional so first-draft saved data still loads.
  receiptSize?: ReceiptSize;
  lastBackupAt?: string | null;
  setupDismissed?: boolean;
  backupNudgeDismissedUntil?: string | null;
}

export interface State {
  version: number;
  users: User[];
  /** Product categories (also derived from products for old saved data). */
  categories?: string[];
  products: Product[];
  suppliers: Party[];
  customers: Party[];
  purchases: Purchase[];
  sales: Sale[];
  salesReturns?: SalesReturn[];
  estimates?: Estimate[];
  expenses: Expense[];
  payments: Payment[];
  movements: Movement[];
  settings: Settings;
}

export const UNITS = ['pcs', 'kg', 'bag', 'box', 'litre', 'metre', 'set', 'pair'];
export const PAYMENT_MODES = ['Cash', 'UPI', 'Card', 'Bank Transfer', 'Credit'];
export const EXPENSE_CATEGORIES = ['Rent', 'Salary', 'Electricity', 'Transport', 'Tea/Food', 'Maintenance', 'Other'];

// ---------- small helpers ----------

let counter = 0;
export function uid(prefix = 'id'): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Legacy local hash helper for user-management logic tests. Real logins use Supabase Auth. */
export function hashPassword(password: string): string {
  const str = `hs-salt::${password}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export function todayStr(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function daysAgoStr(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return todayStr(d);
}

export function fmtDate(iso: string): string {
  if (!isValidDateString(iso)) return '-';
  const d = new Date(iso + 'T00:00:00');
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function fmtMoney(n: number): string {
  const rounded = Number.isFinite(n) ? round2(n) : 0;
  const abs = Math.abs(rounded);
  // Show paise whenever they exist so printed lines always add up.
  const decimals = abs % 1 === 0 ? 0 : 2;
  const s = abs.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${rounded < 0 ? '-' : ''}₹${s}`;
}

/**
 * Normalise a party phone to the 10-digit Indian mobile number.
 * Accepts +91 / 91 / 0 prefixes and spaces/dashes. Returns '' if invalid.
 * Customers and suppliers are identified by this number.
 */
export function normalizePartyPhone(phone: string): string {
  const raw = String(phone || '').trim();
  // Letters mixed into a number are a typing error, not a valid mobile.
  if (/[A-Za-z]/.test(raw)) return '';
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : '';
}

export function findPartyByPhone(
  state: State,
  type: 'supplier' | 'customer',
  phone: string,
): Party | undefined {
  const normalized = normalizePartyPhone(phone);
  if (!normalized) return undefined;
  const list = type === 'supplier' ? state.suppliers : state.customers;
  return list.find((x) => normalizePartyPhone(x.phone) === normalized);
}

export const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const finiteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function assertFinite(value: unknown, label: string): number {
  if (!finiteNumber(value)) throw new Error(`${label} must be a valid number`);
  return value;
}

function assertNonNegative(value: unknown, label: string): number {
  const n = assertFinite(value, label);
  if (n < 0) throw new Error(`${label} cannot be negative`);
  return round2(n);
}

function assertPositive(value: unknown, label: string): number {
  const n = assertFinite(value, label);
  if (n <= 0) throw new Error(`${label} must be more than 0`);
  return round2(n);
}

function validDateOrToday(value: string | undefined, fallback = todayStr()): string {
  const date = (value || '').trim() || fallback;
  if (!isValidDateString(date)) throw new Error('Enter a valid date');
  return date;
}

function validatePaymentMode(mode: string, paid: number): string {
  const clean = String(mode || '').trim();
  if (!PAYMENT_MODES.includes(clean)) throw new Error('Choose a valid payment mode');
  if (paid > 0 && clean === 'Credit') {
    throw new Error('Paid amount is entered, so choose Cash, UPI, Card or Bank Transfer. Use Credit only when nothing is paid.');
  }
  return clean;
}

/**
 * Discount/paid are never silently clamped: money typed by the counter
 * must either be recorded exactly or rejected with a plain message.
 */
function validateBillMoney(
  subtotal: number,
  discountInput: number,
  paidInput: number,
  paymentMode: string,
): { discount: number; total: number; paid: number; paymentMode: string } {
  const discount = assertNonNegative(discountInput, 'Discount');
  if (discount > subtotal) {
    throw new Error(`Discount cannot be more than the bill amount (${fmtMoney(subtotal)})`);
  }
  const total = round2(subtotal - discount);
  const paid = assertNonNegative(paidInput, 'Paid amount');
  if (paid > total) {
    throw new Error(
      `Paid amount cannot be more than the bill total (${fmtMoney(total)}). ` +
      'Record only the bill amount here; return the extra cash as change.',
    );
  }
  return { discount, total, paid, paymentMode: validatePaymentMode(paymentMode, paid) };
}

function validateEstimateMoney(subtotal: number, discountInput: number) {
  const discount = assertNonNegative(discountInput, 'Discount');
  if (discount > subtotal) {
    throw new Error(`Discount cannot be more than the estimate amount (${fmtMoney(subtotal)})`);
  }
  return { discount, total: round2(subtotal - discount) };
}

function validateItemNumbers(
  product: Product,
  qtyInput: number,
  rateInput: number,
): { qty: number; rate: number } {
  const qty = assertFinite(qtyInput, `Qty for ${productDisplayName(product)}`);
  if (qty <= 0) throw new Error(`Qty must be more than 0 for ${productDisplayName(product)}`);
  const rate = assertFinite(rateInput, `Rate for ${productDisplayName(product)}`);
  if (rate < 0) throw new Error(`Rate cannot be negative for ${productDisplayName(product)}`);
  return { qty: round2(qty), rate: round2(rate) };
}

function assertUniqueProductCode(state: State, code: string, excludeId?: string) {
  const key = code.trim().toLowerCase();
  if (!key) return;
  const clash = state.products.find(
    (x) => x.id !== excludeId && x.code.trim().toLowerCase() === key,
  );
  if (clash) {
    throw new Error(`Product code ${code.trim()} is already used by ${productDisplayName(clash)}. Use a different code.`);
  }
}

// ---------- cost / stock logic ----------

/** Weighted average purchase price after buying `qty` more at `rate`. */
export function weightedAvg(oldQty: number, oldAvg: number, qty: number, rate: number): number {
  if (qty <= 0) return oldAvg;
  if (oldQty <= 0) return rate;
  return round2((oldQty * oldAvg + qty * rate) / (oldQty + qty));
}

/** Recompute average from opening stock + all remaining active purchases. */
export function recomputeAvg(state: State, product: Product): number {
  let qty = product.openingStock;
  let value = product.openingStock * product.openingCost;
  for (const p of state.purchases) {
    if (p.status !== 'active') continue;
    for (const it of p.items) {
      if (it.productId === product.id) {
        qty += it.qty;
        value += it.qty * it.rate;
      }
    }
  }
  return qty > 0 ? round2(value / qty) : product.avgCost;
}

function addMovement(
  state: State,
  product: Product,
  date: string,
  type: Movement['type'],
  qty: number,
  rate: number | null,
  ref: string,
  note = '',
) {
  state.movements.push({
    id: uid('mv'),
    productId: product.id,
    date,
    type,
    qty,
    rate,
    ref,
    note,
    balanceAfter: product.stock,
  });
}

export interface ProductInput {
  name: string;
  code: string;
  category: string;
  brand: string;
  unit: string;
  sellingPrice: number;
  openingStock: number;
  openingCost: number;
}

export function allCategories(state: State): string[] {
  const present = new Map<string, string>();
  for (const c of [...(state.categories || []), ...state.products.map((x) => x.category)]) {
    const name = (c || '').trim();
    if (name && !present.has(name.toLowerCase())) present.set(name.toLowerCase(), name);
  }
  const ordered: string[] = [];
  // RTC's 14 categories always keep Mustafa's exact order/spelling first;
  // any category added later follows in the order it was added.
  for (const c of RTC_CATEGORIES) {
    if (present.has(c.toLowerCase())) ordered.push(c);
  }
  for (const name of present.values()) {
    if (!ordered.some((c) => c.toLowerCase() === name.toLowerCase())) ordered.push(name);
  }
  return ordered;
}

export function addCategory(state: State, name: string): State {
  const s = clone(state);
  const clean = name.trim();
  if (!clean) throw new Error('Category name is required');
  s.estimates = s.estimates || [];
  s.settings.nextEstimateSeq = s.settings.nextEstimateSeq || (s.estimates.length + 1);
  s.categories = allCategories(s);
  if (!s.categories.some((c) => c.toLowerCase() === clean.toLowerCase())) {
    s.categories.push(clean);
  }
  return s;
}

/** Plain error for the Manage Categories add box, or '' when the name is OK. */
export function categoryNameError(state: State, name: string): string {
  const clean = name.trim();
  if (!clean) return 'Enter a category name';
  if (allCategories(state).some((c) => c.toLowerCase() === clean.toLowerCase())) {
    return 'A category with this name already exists';
  }
  return '';
}

/**
 * Categories are created only in Manage Categories (owner) or by the
 * owner's CSV catalogue import. Adding/editing a product may pick an
 * existing category or leave it blank (shown as a dash, filled later);
 * an unknown name is rejected, never auto-created, so the employee
 * side cannot invent categories. Returns the existing category's
 * exact spelling, or '' when left blank.
 */
export function requireExistingCategory(state: State, name: string): string {
  const clean = String(name || '').trim();
  const categories = allCategories(state);
  if (!clean) return '';
  const existing = categories.find((c) => c.toLowerCase() === clean.toLowerCase());
  if (!existing) {
    throw new Error(`Category “${clean}” does not exist. Choose one from the list, or ask the owner to add it in Manage Categories.`);
  }
  return existing;
}

export function addProduct(state: State, input: ProductInput): State {
  // No field is compulsory: staff may not know every detail, but the
  // stock must still go in. Missing details stay blank/0, show as a
  // dash on the card, and can be filled later from Edit Product.
  const name = String(input.name || '').trim();
  const code = String(input.code || '').trim();
  assertUniqueProductCode(state, code);
  const clean: ProductInput = {
    name,
    code,
    category: requireExistingCategory(state, input.category),
    brand: String(input.brand || '').trim(),
    unit: String(input.unit || '').trim() || 'pcs',
    sellingPrice: assertNonNegative(input.sellingPrice, 'Selling price'),
    openingStock: assertNonNegative(input.openingStock, 'Opening stock'),
    openingCost: assertNonNegative(input.openingCost, 'Opening cost'),
  };
  const s = clone(state);
  s.categories = allCategories(s);
  const product: Product = {
    id: uid('prod'),
    ...clean,
    stock: clean.openingStock,
    avgCost: clean.openingStock > 0 ? clean.openingCost : 0,
    archived: false,
  };
  s.products.push(product);
  if (clean.openingStock !== 0) {
    addMovement(s, product, todayStr(), 'opening', clean.openingStock, clean.openingCost, 'Opening stock');
  }
  return s;
}

export function updateProduct(
  state: State,
  id: string,
  patch: Partial<Product>,
  opts: { allowStockFields?: boolean } = {},
): State {
  const existing = state.products.find((x) => x.id === id);
  if (!existing) throw new Error('Product not found');
  if (!opts.allowStockFields) {
    for (const key of ['stock', 'openingStock', 'openingCost', 'avgCost'] as const) {
      if (patch[key] !== undefined) {
        throw new Error('Stock and cost cannot be edited directly. Use stock adjustment or a purchase.');
      }
    }
  }
  const clean: Partial<Product> = { ...patch };
  delete clean.id;
  if (clean.name !== undefined) {
    // Name may be cleared back to blank (dash) and filled later.
    clean.name = String(clean.name || '').trim();
  }
  if (clean.code !== undefined) {
    clean.code = String(clean.code || '').trim();
    assertUniqueProductCode(state, clean.code, id);
  }
  if (clean.category !== undefined) clean.category = requireExistingCategory(state, clean.category);
  if (clean.brand !== undefined) clean.brand = String(clean.brand || '').trim();
  if (clean.unit !== undefined) clean.unit = String(clean.unit || '').trim() || 'pcs';
  if (clean.sellingPrice !== undefined) {
    clean.sellingPrice = assertNonNegative(clean.sellingPrice, 'Selling price');
  }
  // Legacy per-product alert values (old backups/clients) are dropped:
  // the shop-wide Settings threshold is the only low-stock rule now.
  delete (clean as unknown as Record<string, unknown>).lowStockQty;
  if (opts.allowStockFields) {
    if (clean.stock !== undefined) clean.stock = assertNonNegative(clean.stock, 'Stock');
    if (clean.openingStock !== undefined) {
      clean.openingStock = assertNonNegative(clean.openingStock, 'Opening stock');
    }
    if (clean.openingCost !== undefined) {
      clean.openingCost = assertNonNegative(clean.openingCost, 'Opening cost');
    }
    if (clean.avgCost !== undefined) clean.avgCost = assertNonNegative(clean.avgCost, 'Average cost');
  }
  const s = clone(state);
  s.categories = allCategories(s);
  const p = s.products.find((x) => x.id === id)!;
  Object.assign(p, clean);
  return s;
}

/**
 * Owner correction of the opening stock price per piece.
 *
 * Average is recomputed from the opening baseline plus every active
 * purchase: (openingQty × newOpeningPrice + Σ purchase qty × rate) /
 * (openingQty + Σ purchase qty). Sales and stock adjustments do not
 * enter the formula, and past orders keep their cost snapshots, so
 * old profit figures are never rewritten. With no purchases the
 * average is simply the new opening price. Stock qty is untouched;
 * stock value follows from current stock × new average.
 */
export function editOpeningCost(state: State, id: string, newOpeningCost: number): State {
  const cleanCost = assertNonNegative(newOpeningCost, 'Opening stock price');
  const existing = state.products.find((x) => x.id === id);
  if (!existing) throw new Error('Product not found');
  const s = clone(state);
  const p = s.products.find((x) => x.id === id)!;
  const oldCost = p.openingCost;
  p.openingCost = round2(cleanCost);
  let qty = p.openingStock;
  let value = p.openingStock * p.openingCost;
  for (const purchase of s.purchases) {
    if (purchase.status !== 'active') continue;
    for (const it of purchase.items) {
      if (it.productId === p.id) {
        qty += it.qty;
        value += it.qty * it.rate;
      }
    }
  }
  p.avgCost = qty > 0 ? round2(value / qty) : p.openingCost;
  if (round2(oldCost) !== p.openingCost) {
    // Audit entry with qty 0 (stock itself does not move). The new
    // price rides in the movement rate, which is owner-only in the
    // backend (movement_rates), so the employee never sees the amount.
    addMovement(s, p, todayStr(), 'adjustment', 0, p.openingCost, 'Opening stock price changed');
  }
  return s;
}

/** Archive (never hard-delete) so purchase/sale history stays intact. */
export function archiveProduct(state: State, id: string): State {
  return updateProduct(state, id, { archived: true });
}

export function adjustStock(state: State, productId: string, delta: number, reason: string): State {
  const cleanDelta = assertFinite(delta, 'Stock adjustment qty');
  if (round2(cleanDelta) === 0) throw new Error('Enter a stock adjustment qty (not 0)');
  const s = clone(state);
  const p = s.products.find((x) => x.id === productId);
  if (!p) throw new Error('Product not found');
  if (round2(p.stock + cleanDelta) < 0) {
    throw new Error(`Stock cannot go below 0 (current stock ${p.stock})`);
  }
  p.stock = round2(p.stock + cleanDelta);
  addMovement(s, p, todayStr(), 'adjustment', round2(cleanDelta), null, 'Stock adjustment', String(reason || '').trim());
  return s;
}

// ---------- purchases ----------

export interface PurchaseInput {
  supplierName: string;
  supplierPhone?: string;
  date: string;
  billNo: string;
  items: { productId: string; qty: number; rate: number }[];
  discount: number;
  paid: number;
  paymentMode: string;
  createdBy: string;
}

export function addPurchase(state: State, input: PurchaseInput): { state: State; purchase: Purchase } {
  const s = clone(state);
  const phone = normalizePartyPhone(input.supplierPhone || '');
  if (!phone) throw new Error('Enter the supplier mobile number (10 digits)');
  const name = input.supplierName.trim();
  if (input.items.length === 0) throw new Error('Add at least one item');

  let supplier = s.suppliers.find((x) => normalizePartyPhone(x.phone) === phone);
  if (!supplier) {
    supplier = { id: uid('sup'), name: name || phone, phone, address: '' };
    s.suppliers.push(supplier);
  } else if (name && supplier.name === supplier.phone) {
    supplier.name = name;
  }

  const items: PurchaseItem[] = input.items.map((it) => {
    const product = s.products.find((p) => p.id === it.productId);
    if (!product) throw new Error('One of the selected products no longer exists');
    if (product.archived) throw new Error(`${productDisplayName(product)} is archived and cannot be purchased. Unarchive it by importing or ask the owner.`);
    const { qty, rate } = validateItemNumbers(product, it.qty, it.rate);
    return {
      productId: product.id,
      productName: productBillLabel(product),
      qty,
      rate,
      amount: round2(qty * rate),
    };
  });

  const subtotal = round2(items.reduce((a, i) => a + i.amount, 0));
  const { discount, total, paid, paymentMode } = validateBillMoney(
    subtotal, input.discount, input.paid, input.paymentMode,
  );

  const purchase: Purchase = {
    id: uid('pur'),
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: validDateOrToday(input.date),
    billNo: String(input.billNo || '').trim() || '-',
    items,
    subtotal,
    discount,
    total,
    paid,
    paymentMode,
    status: 'active',
    createdBy: input.createdBy,
  };

  for (const it of items) {
    const product = s.products.find((p) => p.id === it.productId)!;
    product.avgCost = weightedAvg(product.stock, product.avgCost, it.qty, it.rate);
    product.stock = round2(product.stock + it.qty);
    addMovement(s, product, purchase.date, 'purchase', it.qty, it.rate, `Purchase ${purchase.billNo}`);
  }
  s.purchases.push(purchase);
  return { state: s, purchase };
}

export function voidPurchase(state: State, purchaseId: string): State {
  const s = clone(state);
  const purchase = s.purchases.find((p) => p.id === purchaseId);
  if (!purchase || purchase.status !== 'active') throw new Error('Only an active purchase can be voided');
  for (const it of purchase.items) {
    const product = s.products.find((p) => p.id === it.productId);
    if (product && product.stock < it.qty) {
      throw new Error(
        `Cannot void: only ${product.stock} ${product.unit} of ${product.name} left, but this purchase added ${it.qty}. Some stock is already sold.`,
      );
    }
  }
  purchase.status = 'void';
  for (const it of purchase.items) {
    const product = s.products.find((p) => p.id === it.productId);
    if (!product) continue;
    product.stock = round2(product.stock - it.qty);
    addMovement(s, product, todayStr(), 'void-purchase', -it.qty, it.rate, `Void purchase ${purchase.billNo}`);
    product.avgCost = recomputeAvg(s, product);
  }
  return s;
}

// ---------- sales ----------

export interface SaleInput {
  estimateId?: string;
  priceBasis?: 'estimate' | 'current';
  customerName: string;
  customerPhone: string;
  date: string;
  items: { productId: string; qty: number; rate: number }[];
  discount: number;
  paid: number;
  paymentMode: string;
  createdBy: string;
}

export function addSale(state: State, input: SaleInput): { state: State; sale: Sale } {
  const s = clone(state);
  s.estimates = s.estimates || [];
  if (input.items.length === 0) throw new Error('Add at least one item');
  let estimate: Estimate | undefined;
  if (input.estimateId) {
    estimate = s.estimates.find((e) => e.id === input.estimateId);
    if (!estimate) throw new Error('Estimate not found');
    if (estimate.status === 'converted') {
      throw new Error(`This estimate is already converted to order ${estimate.convertedBillNo || ''}`.trim());
    }
    if (estimate.status === 'cancelled') {
      throw new Error('This estimate is cancelled and cannot be converted');
    }
    if (normalizePartyPhone(input.customerPhone) !== normalizePartyPhone(estimate.customerPhone)) {
      throw new Error('This estimate belongs to a different customer mobile number. Convert it for the same customer, or make a new order.');
    }
  }

  // Merge duplicate rows only when the rate is also the same. The same
  // product at two rates must stay two lines with both rates honoured.
  const merged = new Map<string, { productId: string; qty: number; rate: number }>();
  for (const it of input.items) {
    const product = s.products.find((p) => p.id === it.productId);
    if (!product) throw new Error('One of the selected products no longer exists');
    if (product.archived) throw new Error(`${productDisplayName(product)} is archived and cannot be sold`);
    const { qty, rate } = validateItemNumbers(product, it.qty, it.rate);
    const key = `${it.productId}|${rate}`;
    const prev = merged.get(key);
    if (prev) prev.qty = round2(prev.qty + qty);
    else merged.set(key, { productId: it.productId, qty, rate });
  }
  const qtyByProduct = new Map<string, number>();
  for (const it of merged.values()) {
    qtyByProduct.set(it.productId, round2((qtyByProduct.get(it.productId) || 0) + it.qty));
  }
  for (const [productId, qty] of qtyByProduct) {
    const product = s.products.find((p) => p.id === productId)!;
    if (qty > product.stock) {
      throw new Error(`Only ${product.stock} ${product.unit} of ${product.name} in stock. Reduce qty.`);
    }
  }

  const items: SaleItem[] = [...merged.values()].map((it) => {
    const product = s.products.find((p) => p.id === it.productId)!;
    return {
      id: uid('sitem'),
      productId: product.id,
      productName: productBillLabel(product),
      qty: it.qty,
      rate: it.rate,
      amount: round2(it.qty * it.rate),
      avgCost: product.avgCost,
    };
  });

  const subtotal = round2(items.reduce((a, i) => a + i.amount, 0));
  const { discount, total, paid, paymentMode } = validateBillMoney(
    subtotal, input.discount, input.paid, input.paymentMode,
  );

  const phone = normalizePartyPhone(input.customerPhone || '');
  if (!phone) throw new Error('Enter the customer mobile number (10 digits)');
  let customer = s.customers.find((c) => normalizePartyPhone(c.phone) === phone);
  if (!customer) {
    customer = {
      id: uid('cus'),
      name: input.customerName.trim() || phone,
      phone,
      address: '',
    };
    s.customers.push(customer);
  } else if (input.customerName.trim() && customer.name === customer.phone) {
    customer.name = input.customerName.trim();
  }
  const custName = customer.name;
  const customerId: string | null = customer.id;

  const billNo = `${s.settings.invoicePrefix}${String(s.settings.nextBillSeq).padStart(4, '0')}`;
  s.settings.nextBillSeq += 1;

  const sale: Sale = {
    id: uid('sale'),
    billNo,
    customerId,
    customerName: custName,
    customerPhone: phone,
    date: validDateOrToday(input.date),
    items,
    subtotal,
    discount,
    total,
    paid,
    paymentMode,
    status: 'active',
    createdBy: input.createdBy,
    estimateId: input.estimateId || null,
  };

  for (const it of items) {
    const product = s.products.find((p) => p.id === it.productId)!;
    product.stock = round2(product.stock - it.qty);
    addMovement(s, product, sale.date, 'sale', -it.qty, it.rate, `Order ${sale.billNo}`);
  }
  s.sales.push(sale);
  if (estimate) {
    estimate.status = 'converted';
    estimate.convertedSaleId = sale.id;
    estimate.convertedBillNo = sale.billNo;
    estimate.conversionBasis = input.priceBasis || 'estimate';
  }
  return { state: s, sale };
}

export function voidSale(state: State, saleId: string): State {
  const s = clone(state);
  const sale = s.sales.find((x) => x.id === saleId);
  if (!sale || sale.status !== 'active') throw new Error('Only an active order can be voided');
  if (activeReturnsForSale(s, saleId).length > 0) {
    throw new Error('This order has a sales return against it. Delete the return first, then void the order.');
  }
  sale.status = 'void';
  for (const it of sale.items) {
    const product = s.products.find((p) => p.id === it.productId);
    if (!product) continue;
    product.stock = round2(product.stock + it.qty);
    addMovement(s, product, todayStr(), 'void-sale', it.qty, it.rate, `Void order ${sale.billNo}`);
  }
  return s;
}


// ---------- sales returns ----------
// A customer brings back part (or all) of an order. Stock goes back on
// the shelf at the original cost snapshot (average cost does not move),
// the credit value is the billed rate less the same proportional share
// of the order discount, and settlement is either adjusted against the
// customer's dues (excess kept as advance) or refunded now. Every number
// that reads sales — P&L, dashboard, day closing, product totals,
// customer dues — nets returns off on the return date.

export function activeSalesReturns(state: State): SalesReturn[] {
  return (state.salesReturns || []).filter((r) => r.status === 'active');
}

export function activeReturnsForSale(state: State, saleId: string): SalesReturn[] {
  return activeSalesReturns(state).filter((r) => r.saleId === saleId);
}

export interface ReturnableLine {
  item: SaleItem;
  soldQty: number;
  returnedQty: number;
  remainingQty: number;
}

/** Per-line sold / already-returned / still-returnable for one order. */
export function returnableLines(
  state: State,
  sale: Sale,
  excludeReturnId?: string,
): ReturnableLine[] {
  const returns = activeReturnsForSale(state, sale.id)
    .filter((r) => r.id !== excludeReturnId);
  return sale.items.map((item) => {
    const returnedQty = round2(returns.reduce((a, r) => a + r.items
      .filter((i) => i.productId === item.productId && round2(i.rate) === round2(item.rate))
      .reduce((x, i) => x + i.qty, 0), 0));
    return {
      item,
      soldQty: item.qty,
      returnedQty,
      remainingQty: round2(Math.max(item.qty - returnedQty, 0)),
    };
  });
}

export type OrderReturnStatus = 'none' | 'partial' | 'full';

export function orderReturnStatus(state: State, sale: Sale): OrderReturnStatus {
  const lines = returnableLines(state, sale);
  if (lines.every((l) => l.returnedQty <= 0)) return 'none';
  if (lines.every((l) => l.remainingQty <= 0)) return 'full';
  return 'partial';
}

/** Order total after returns against it. */
export function netOrderTotal(state: State, sale: Sale): number {
  return round2(sale.total
    - activeReturnsForSale(state, sale.id).reduce((a, r) => a + r.total, 0));
}

/** Advance / refund-payable balance held for a customer. */
export function customerAdvance(state: State, customerId: string): number {
  const credited = activeSalesReturns(state)
    .filter((r) => r.customerId === customerId)
    .reduce((a, r) => a + r.advanceAmount, 0);
  const used = state.payments
    .filter((p) => p.partyType === 'customer' && p.partyId === customerId
      && p.mode === 'Customer Advance')
    .reduce((a, p) => a + p.amount, 0);
  return round2(credited - used);
}

export interface SalesReturnInput {
  saleId: string;
  date: string;
  items: { productId: string; rate: number; qty: number }[];
  settlement: ReturnSettlement;
  refundMode?: string;
  reason?: string;
  createdBy: string;
}

interface ComputedReturn {
  items: SalesReturnItem[];
  subtotal: number;
  discountShare: number;
  total: number;
}

function computeReturn(
  s: State,
  sale: Sale,
  inputItems: SalesReturnInput['items'],
  excludeReturnId?: string,
): ComputedReturn {
  const wanted = inputItems.filter((i) => round2(i.qty) > 0);
  if (wanted.length === 0) throw new Error('Enter return qty for at least one item');
  const lines = returnableLines(s, sale, excludeReturnId);
  const items: SalesReturnItem[] = [];
  for (const w of wanted) {
    const line = lines.find((l) => l.item.productId === w.productId
      && round2(l.item.rate) === round2(w.rate));
    if (!line) throw new Error('One of the returned items is not on this order');
    const qty = round2(w.qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new Error(`Return qty must be more than 0 for ${line.item.productName}`);
    }
    if (qty > line.remainingQty + 0.001) {
      throw new Error(
        `Only ${line.remainingQty} of ${line.item.productName} can still be returned on this order (sold ${line.soldQty}, already returned ${line.returnedQty}).`,
      );
    }
    items.push({
      saleItemId: line.item.id || null,
      productId: line.item.productId,
      productName: line.item.productName,
      qty,
      rate: line.item.rate,
      amount: round2(qty * line.item.rate),
      netAmount: 0, // filled below once the discount share is known
      avgCost: line.item.avgCost,
    });
  }
  const subtotal = round2(items.reduce((a, i) => a + i.amount, 0));
  // Net credit = gross less the same proportional share of the order
  // discount. Computed cumulatively so returning everything, in any
  // number of partial returns, credits exactly the order total.
  const prevReturns = activeReturnsForSale(s, sale.id)
    .filter((r) => r.id !== excludeReturnId);
  const prevGross = round2(prevReturns.reduce((a, r) => a + r.subtotal, 0));
  const prevNet = round2(prevReturns.reduce((a, r) => a + r.total, 0));
  const factor = sale.subtotal > 0 ? sale.total / sale.subtotal : 1;
  const total = round2(round2((prevGross + subtotal) * factor) - prevNet);
  let allocated = 0;
  items.forEach((it, idx) => {
    if (idx === items.length - 1) {
      it.netAmount = round2(total - allocated);
    } else {
      it.netAmount = round2(it.amount * factor);
      allocated = round2(allocated + it.netAmount);
    }
  });
  return { items, subtotal, discountShare: round2(subtotal - total), total };
}

/**
 * Apply settlement: 'adjust' credits the customer's dues (this order
 * first, then oldest other dues) as 'Sales Return' payment rows so every
 * due figure updates; any excess is kept as advance. 'refund' hands the
 * full credit back now in the chosen mode and leaves dues untouched.
 */
function settleReturn(
  s: State,
  ret: SalesReturn,
  settlement: ReturnSettlement,
  refundMode: string,
): void {
  ret.settlement = settlement;
  if (settlement === 'refund') {
    if (!['Cash', 'UPI', 'Card', 'Bank Transfer'].includes(refundMode)) {
      throw new Error('Choose how the refund was given (Cash, UPI, Card or Bank Transfer)');
    }
    ret.adjustedAmount = 0;
    ret.advanceAmount = 0;
    ret.refundAmount = ret.total;
    ret.refundMode = refundMode;
    return;
  }
  ret.refundAmount = 0;
  ret.refundMode = '';
  let remaining = ret.total;
  const customerId = ret.customerId;
  const bills = s.sales
    .filter((x) => x.status === 'active' && x.customerId === customerId)
    .sort((a, b) => (a.id === ret.saleId ? -1 : b.id === ret.saleId ? 1
      : a.date.localeCompare(b.date) || a.billNo.localeCompare(b.billNo)));
  for (const bill of bills) {
    if (remaining <= 0) break;
    const due = billDue(s, bill);
    const alloc = round2(Math.min(due, remaining));
    if (alloc <= 0) continue;
    s.payments.push({
      id: uid('pay'),
      partyType: 'customer',
      partyId: customerId || '',
      partyName: ret.customerName,
      billId: bill.id,
      billNo: bill.billNo,
      date: ret.date,
      amount: alloc,
      mode: 'Sales Return',
      note: `Sales return ${ret.returnNo} against ${ret.billNo}`,
      returnId: ret.id,
    });
    remaining = round2(remaining - alloc);
  }
  ret.adjustedAmount = round2(ret.total - remaining);
  ret.advanceAmount = remaining;
}

export function addSalesReturn(
  state: State,
  input: SalesReturnInput,
): { state: State; salesReturn: SalesReturn } {
  const s = clone(state);
  s.salesReturns = s.salesReturns || [];
  const sale = s.sales.find((x) => x.id === input.saleId);
  if (!sale) throw new Error('Order not found');
  if (sale.status !== 'active') {
    throw new Error('Items can be returned only against an active order');
  }
  const date = validDateOrToday(input.date);
  if (date < sale.date) {
    throw new Error('Return date cannot be before the order date');
  }
  const computed = computeReturn(s, sale, input.items);
  const seq = s.settings.nextReturnSeq || 1;
  s.settings.nextReturnSeq = seq + 1;
  const ret: SalesReturn = {
    id: uid('ret'),
    returnNo: `RET-${String(seq).padStart(4, '0')}`,
    saleId: sale.id,
    billNo: sale.billNo,
    customerId: sale.customerId,
    customerName: sale.customerName,
    customerPhone: sale.customerPhone,
    date,
    items: computed.items,
    subtotal: computed.subtotal,
    discountShare: computed.discountShare,
    total: computed.total,
    settlement: input.settlement,
    adjustedAmount: 0,
    refundAmount: 0,
    refundMode: '',
    advanceAmount: 0,
    reason: String(input.reason || '').trim(),
    status: 'active',
    createdBy: input.createdBy,
  };
  s.salesReturns.push(ret);
  settleReturn(s, ret, input.settlement, String(input.refundMode || ''));
  for (const it of ret.items) {
    const product = s.products.find((x) => x.id === it.productId);
    if (!product) continue;
    product.stock = round2(product.stock + it.qty);
    addMovement(s, product, ret.date, 'sales-return', it.qty, it.rate,
      `Sales return ${ret.returnNo} against ${sale.billNo}`, ret.reason);
  }
  return { state: s, salesReturn: ret };
}

/** Delete a return (owner): stock, dues, advance and profit all reverse. */
export function deleteSalesReturn(state: State, returnId: string): State {
  const s = clone(state);
  s.salesReturns = s.salesReturns || [];
  const ret = s.salesReturns.find((r) => r.id === returnId);
  if (!ret || ret.status !== 'active') throw new Error('Sales return not found');
  if (ret.customerId && ret.advanceAmount > 0
      && customerAdvance(s, ret.customerId) < ret.advanceAmount - 0.001) {
    throw new Error(
      'This return\'s advance has already been used against a due. It cannot be deleted now.',
    );
  }
  for (const it of ret.items) {
    const product = s.products.find((x) => x.id === it.productId);
    if (product && product.stock < it.qty) {
      throw new Error(
        `Cannot delete: only ${product.stock} ${product.unit} of ${product.name} left, but this return added ${it.qty}. Some returned stock is already sold.`,
      );
    }
  }
  ret.status = 'deleted';
  s.payments = s.payments.filter((p) => p.returnId !== ret.id);
  for (const it of ret.items) {
    const product = s.products.find((x) => x.id === it.productId);
    if (!product) continue;
    product.stock = round2(product.stock - it.qty);
    addMovement(s, product, todayStr(), 'void-sales-return', -it.qty, it.rate,
      `Sales return deleted ${ret.returnNo} against ${ret.billNo}`);
  }
  return s;
}

/** Edit a return (owner): same RET number, everything recomputed. */
export function updateSalesReturn(
  state: State,
  returnId: string,
  input: Omit<SalesReturnInput, 'saleId' | 'createdBy'>,
): State {
  const s = clone(state);
  s.salesReturns = s.salesReturns || [];
  const ret = s.salesReturns.find((r) => r.id === returnId);
  if (!ret || ret.status !== 'active') throw new Error('Sales return not found');
  const sale = s.sales.find((x) => x.id === ret.saleId);
  if (!sale || sale.status !== 'active') {
    throw new Error('The order for this return is no longer active');
  }
  const date = validDateOrToday(input.date, ret.date);
  if (date < sale.date) throw new Error('Return date cannot be before the order date');
  const computed = computeReturn(s, sale, input.items, ret.id);

  // Stock moves only by the difference between old and new return qty.
  const oldQty = new Map<string, number>();
  for (const it of ret.items) oldQty.set(it.productId, round2((oldQty.get(it.productId) || 0) + it.qty));
  const newQty = new Map<string, number>();
  for (const it of computed.items) newQty.set(it.productId, round2((newQty.get(it.productId) || 0) + it.qty));
  for (const productId of new Set([...oldQty.keys(), ...newQty.keys()])) {
    const product = s.products.find((x) => x.id === productId);
    if (!product) continue;
    const delta = round2((newQty.get(productId) || 0) - (oldQty.get(productId) || 0));
    if (round2(product.stock + delta) < 0) {
      throw new Error(
        `Cannot save: ${product.name} stock would go below 0. Some returned stock is already sold.`,
      );
    }
  }

  // Reverse old settlement, apply the new one, then check the advance
  // balance never goes negative (advance already used against dues).
  s.payments = s.payments.filter((p) => p.returnId !== ret.id);
  Object.assign(ret, {
    date,
    items: computed.items,
    subtotal: computed.subtotal,
    discountShare: computed.discountShare,
    total: computed.total,
    reason: String(input.reason || '').trim(),
    editedAt: todayStr(),
  });
  settleReturn(s, ret, input.settlement, String(input.refundMode || ''));
  if (ret.customerId && customerAdvance(s, ret.customerId) < -0.001) {
    throw new Error(
      'This return\'s advance has already been used against a due, so it cannot be reduced this much.',
    );
  }
  for (const productId of new Set([...oldQty.keys(), ...newQty.keys()])) {
    const product = s.products.find((x) => x.id === productId);
    if (!product) continue;
    const delta = round2((newQty.get(productId) || 0) - (oldQty.get(productId) || 0));
    if (delta === 0) continue;
    product.stock = round2(product.stock + delta);
    addMovement(s, product, date, 'sales-return', delta, null,
      `Sales return edited ${ret.returnNo} against ${ret.billNo}`);
  }
  return s;
}

/** Use a customer's advance balance against their oldest dues. */
export function applyCustomerAdvance(
  state: State,
  customerId: string,
  amount: number,
  date?: string,
): State {
  const s = clone(state);
  const customer = s.customers.find((c) => c.id === customerId);
  if (!customer) throw new Error('Customer not found');
  const amt = assertPositive(amount, 'Advance amount');
  const advance = customerAdvance(s, customerId);
  if (amt > advance + 0.001) {
    throw new Error(`Amount is more than the advance balance (${fmtMoney(advance)})`);
  }
  const due = partyDue(s, 'customer', customerId);
  if (due <= 0) throw new Error('No due amount pending for this customer');
  if (amt > due + 0.001) {
    throw new Error(`Amount is more than total due (${fmtMoney(due)})`);
  }
  let remaining = amt;
  const bills = s.sales
    .filter((x) => x.status === 'active' && x.customerId === customerId)
    .sort((a, b) => a.date.localeCompare(b.date) || a.billNo.localeCompare(b.billNo));
  for (const bill of bills) {
    if (remaining <= 0) break;
    const alloc = round2(Math.min(billDue(s, bill), remaining));
    if (alloc <= 0) continue;
    s.payments.push({
      id: uid('pay'),
      partyType: 'customer',
      partyId: customerId,
      partyName: customer.name,
      billId: bill.id,
      billNo: bill.billNo,
      date: validDateOrToday(date),
      amount: alloc,
      mode: 'Customer Advance',
      note: 'Advance adjusted against due',
      returnId: null,
    });
    remaining = round2(remaining - alloc);
  }
  return s;
}

/** Plain-text return slip for WhatsApp / copy. Never contains cost. */
export function returnShareText(state: State, ret: SalesReturn): string {
  const lines = [
    `*${state.settings.shopName}*`,
    '*ESTIMATE*',
    `Sales Return ${ret.returnNo} · ${fmtDate(ret.date)}`,
    `Against Order ${ret.billNo}`,
    `Customer: ${ret.customerName}${ret.customerPhone ? ` (${ret.customerPhone})` : ''}`,
    '--------------------------',
    ...ret.items.map((i) => `${i.productName} x ${i.qty} @ ${fmtMoney(i.rate)} = ${fmtMoney(i.amount)}`),
    '--------------------------',
    ...(ret.discountShare > 0
      ? [`Subtotal: ${fmtMoney(ret.subtotal)}`, `Discount share: -${fmtMoney(ret.discountShare)}`]
      : []),
    `*Return Total: ${fmtMoney(ret.total)}*`,
    ...(ret.adjustedAmount > 0 ? [`Adjusted against due: ${fmtMoney(ret.adjustedAmount)}`] : []),
    ...(ret.refundAmount > 0 ? [`Refund given (${ret.refundMode}): ${fmtMoney(ret.refundAmount)}`] : []),
    ...(ret.advanceAmount > 0 ? [`Kept as advance: ${fmtMoney(ret.advanceAmount)}`] : []),
    ...(ret.reason ? [`Reason: ${ret.reason}`] : []),
  ];
  return lines.join('\n');
}

// ---------- expenses / parties / payments ----------

function cleanExpense(input: Omit<Expense, 'id'>): Omit<Expense, 'id'> {
  const category = String(input.category || '').trim();
  if (!category) throw new Error('Expense category is required');
  const paymentMode = String(input.paymentMode || '').trim();
  if (!PAYMENT_MODES.includes(paymentMode) || paymentMode === 'Credit') {
    throw new Error('Choose how the expense was paid (Cash, UPI, Card or Bank Transfer)');
  }
  return {
    date: validDateOrToday(input.date),
    category,
    amount: assertPositive(input.amount, 'Expense amount'),
    paymentMode,
    note: String(input.note || '').trim(),
    createdBy: String(input.createdBy || ''),
  };
}

export function addExpense(state: State, input: Omit<Expense, 'id'>): State {
  const s = clone(state);
  s.expenses.push({ ...cleanExpense(input), id: uid('exp') });
  return s;
}

export function updateExpense(state: State, id: string, patch: Partial<Expense>): State {
  const s = clone(state);
  const e = s.expenses.find((x) => x.id === id);
  if (!e) throw new Error('Expense not found');
  const merged = cleanExpense({ ...e, ...patch, id: undefined } as Omit<Expense, 'id'>);
  Object.assign(e, merged);
  return s;
}

export function deleteExpense(state: State, id: string): State {
  const s = clone(state);
  if (!s.expenses.some((x) => x.id === id)) throw new Error('Expense not found');
  s.expenses = s.expenses.filter((x) => x.id !== id);
  return s;
}

export function addParty(state: State, type: 'supplier' | 'customer', input: Omit<Party, 'id'>): State {
  const s = clone(state);
  const phone = normalizePartyPhone(input.phone || '');
  if (!phone) {
    throw new Error(`Enter the ${type} mobile number (10 digits)`);
  }
  const list = type === 'supplier' ? s.suppliers : s.customers;
  if (list.some((p) => normalizePartyPhone(p.phone) === phone)) {
    throw new Error(`A ${type} with this mobile number already exists`);
  }
  list.push({
    ...input,
    name: input.name.trim() || phone,
    phone,
    id: uid(type === 'supplier' ? 'sup' : 'cus'),
  });
  return s;
}

/** Due left on one bill after its initial paid amount + later payments. */
export function billDue(state: State, bill: Purchase | Sale): number {
  if (bill.status !== 'active') return 0;
  const later = state.payments.filter((p) => p.billId === bill.id).reduce((a, p) => a + p.amount, 0);
  return round2(Math.max(bill.total - bill.paid - later, 0));
}

/**
 * Record a payment from/to a party. Allocated to their oldest due bills first.
 * If billId is given, it settles that bill only.
 */
export function recordPayment(
  state: State,
  input: {
    partyType: 'supplier' | 'customer';
    partyId: string;
    amount: number;
    mode: string;
    date?: string;
    note?: string;
    billId?: string;
  },
): State {
  const s = clone(state);
  const amount = assertPositive(input.amount, 'Payment amount');
  const mode = String(input.mode || '').trim();
  if (!PAYMENT_MODES.includes(mode) || mode === 'Credit') {
    throw new Error('Choose how the payment was received/paid (Cash, UPI, Card or Bank Transfer)');
  }
  const date = validDateOrToday(input.date);
  const party = (input.partyType === 'supplier' ? s.suppliers : s.customers).find((p) => p.id === input.partyId);
  if (!party) throw new Error('Party not found');

  const bills: (Purchase | Sale)[] = (
    input.partyType === 'supplier'
      ? s.purchases.filter((p) => p.supplierId === party.id)
      : s.sales.filter((x) => x.customerId === party.id)
  )
    .filter((b) => b.status === 'active' && billDue(s, b) > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const targets = input.billId ? bills.filter((b) => b.id === input.billId) : bills;
  if (input.billId && targets.length === 0) {
    throw new Error('This bill has no due amount pending for this party');
  }
  const totalDue = targets.reduce((a, b) => a + billDue(s, b), 0);
  if (totalDue <= 0) throw new Error('No due amount pending for this party');
  if (amount > totalDue) throw new Error(`Amount is more than total due (${fmtMoney(totalDue)})`);

  let remaining = amount;
  for (const bill of targets) {
    if (remaining <= 0) break;
    const due = billDue(s, bill);
    const alloc = round2(Math.min(due, remaining));
    if (alloc <= 0) continue;
    s.payments.push({
      id: uid('pay'),
      partyType: input.partyType,
      partyId: party.id,
      partyName: party.name,
      billId: bill.id,
      billNo: bill.billNo,
      date,
      amount: alloc,
      mode,
      note: input.note || '',
    });
    remaining = round2(remaining - alloc);
  }
  return s;
}

export interface PartySummary {
  party: Party;
  totalBilled: number;
  totalPaid: number;
  due: number;
  billCount: number;
  /** Customer only: sales-return credit kept as advance / refund payable. */
  advance: number;
  /** Customer only: total sales-return credit against this customer. */
  returnsTotal: number;
}

export function partySummaries(state: State, type: 'supplier' | 'customer'): PartySummary[] {
  const parties = type === 'supplier' ? state.suppliers : state.customers;
  const paidByBill = new Map<string, number>();
  for (const payment of state.payments) {
    paidByBill.set(payment.billId, round2((paidByBill.get(payment.billId) || 0) + payment.amount));
  }
  const billsByParty = new Map<string, (Purchase | Sale)[]>();
  const allBills: (Purchase | Sale)[] = type === 'supplier' ? state.purchases : state.sales;
  for (const bill of allBills) {
    if (bill.status !== 'active') continue;
    const partyId = type === 'supplier'
      ? (bill as Purchase).supplierId
      : (bill as Sale).customerId;
    if (!partyId) continue;
    const rows = billsByParty.get(partyId) || [];
    rows.push(bill);
    billsByParty.set(partyId, rows);
  }
  return parties
    .map((party) => {
      const bills = billsByParty.get(party.id) || [];
      const due = round2(bills.reduce(
        (a, b) => a + Math.max(b.total - b.paid - (paidByBill.get(b.id) || 0), 0),
        0,
      ));
      if (type === 'customer') {
        const returns = activeSalesReturns(state).filter((r) => r.customerId === party.id);
        const returnsTotal = round2(returns.reduce((a, r) => a + r.total, 0));
        const refunds = round2(returns.reduce((a, r) => a + r.refundAmount, 0));
        const totalBilled = round2(bills.reduce((a, b) => a + b.total, 0) - returnsTotal);
        // Money actually received: paid at bill time + later cash/UPI
        // payments (return adjustments and advance use are not cash),
        // less refunds handed back.
        const received = round2(
          bills.reduce((a, b) => a + b.paid, 0)
          + state.payments
            .filter((x) => x.partyType === 'customer' && x.partyId === party.id
              && x.mode !== 'Sales Return' && x.mode !== 'Customer Advance'
              && bills.some((b) => b.id === x.billId))
            .reduce((a, x) => a + x.amount, 0)
          - refunds,
        );
        return {
          party, totalBilled, totalPaid: received, due,
          billCount: bills.length,
          advance: customerAdvance(state, party.id), returnsTotal,
        };
      }
      const totalBilled = round2(bills.reduce((a, b) => a + b.total, 0));
      return {
        party, totalBilled, totalPaid: round2(totalBilled - due), due,
        billCount: bills.length, advance: 0, returnsTotal: 0,
      };
    })
    .sort((a, b) => b.due - a.due || a.party.name.localeCompare(b.party.name));
}

/** Due for one party without summarising every party (billing-screen use). */
export function partyDue(
  state: State,
  type: 'supplier' | 'customer',
  partyId: string,
): number {
  const paidByBill = new Map<string, number>();
  for (const payment of state.payments) {
    paidByBill.set(payment.billId, round2((paidByBill.get(payment.billId) || 0) + payment.amount));
  }
  const bills: (Purchase | Sale)[] = type === 'supplier'
    ? state.purchases.filter((x) => x.supplierId === partyId)
    : state.sales.filter((x) => x.customerId === partyId);
  return round2(bills
    .filter((b) => b.status === 'active')
    .reduce((a, b) => a + Math.max(b.total - b.paid - (paidByBill.get(b.id) || 0), 0), 0));
}

// ---------- reports ----------

export interface ProfitLoss {
  /** Net sales: gross sales less sales returns in the period. */
  salesTotal: number;
  grossSales: number;
  salesReturns: number;
  salesReturnsCount: number;
  salesCount: number;
  cogs: number;
  grossProfit: number;
  expensesTotal: number;
  netProfit: number;
  purchasesTotal: number;
  purchasesCount: number;
  stockValue: number;
  topProducts: { name: string; qty: number; sales: number; profit: number }[];
  categorySales: { category: string; sales: number }[];
}

export function profitLoss(state: State, from: string, to: string): ProfitLoss {
  const inRange = (d: string) => d >= from && d <= to;
  const sales = state.sales.filter((x) => x.status === 'active' && inRange(x.date));
  const purchases = state.purchases.filter((p) => p.status === 'active' && inRange(p.date));
  const expenses = state.expenses.filter((e) => inRange(e.date));

  const grossSales = round2(sales.reduce((a, x) => a + x.total, 0));
  const returns = activeSalesReturns(state).filter((r) => inRange(r.date));
  const salesReturns = round2(returns.reduce((a, r) => a + r.total, 0));
  const salesTotal = round2(grossSales - salesReturns);
  let cogs = 0;
  const byProduct = new Map<string, { name: string; qty: number; sales: number; profit: number }>();
  const byCategory = new Map<string, number>();
  const catOf = new Map(state.products.map((p) => [p.id, p.category.trim() || DASH]));
  for (const sale of sales) {
    // Spread bill discount proportionally so item profit adds up to gross profit.
    const factor = sale.subtotal > 0 ? sale.total / sale.subtotal : 1;
    for (const it of sale.items) {
      const cost = it.qty * it.avgCost;
      cogs += cost;
      const netSales = it.amount * factor;
      const row = byProduct.get(it.productId) || { name: it.productName, qty: 0, sales: 0, profit: 0 };
      row.qty += it.qty;
      row.sales += netSales;
      row.profit += netSales - cost;
      byProduct.set(it.productId, row);
      const cat = catOf.get(it.productId) || 'Other';
      byCategory.set(cat, (byCategory.get(cat) || 0) + netSales);
    }
  }
  // Returns reverse sales and COGS (at the original cost snapshot) on
  // the return date, product and category rows included.
  for (const ret of returns) {
    for (const it of ret.items) {
      const cost = it.qty * it.avgCost;
      cogs -= cost;
      const row = byProduct.get(it.productId)
        || { name: it.productName, qty: 0, sales: 0, profit: 0 };
      row.qty -= it.qty;
      row.sales -= it.netAmount;
      row.profit -= it.netAmount - cost;
      byProduct.set(it.productId, row);
      const cat = catOf.get(it.productId) || 'Other';
      byCategory.set(cat, (byCategory.get(cat) || 0) - it.netAmount);
    }
  }
  cogs = round2(cogs);
  const grossProfit = round2(salesTotal - cogs);
  const expensesTotal = round2(expenses.reduce((a, e) => a + e.amount, 0));

  return {
    salesTotal,
    grossSales,
    salesReturns,
    salesReturnsCount: returns.length,
    salesCount: sales.length,
    cogs,
    grossProfit,
    expensesTotal,
    netProfit: round2(grossProfit - expensesTotal),
    purchasesTotal: round2(purchases.reduce((a, p) => a + p.total, 0)),
    purchasesCount: purchases.length,
    stockValue: round2(
      state.products.filter((p) => !p.archived).reduce((a, p) => a + p.stock * p.avgCost, 0),
    ),
    topProducts: [...byProduct.values()]
      .map((r) => ({ ...r, sales: round2(r.sales), profit: round2(r.profit) }))
      .sort((a, b) => b.profit - a.profit)
      .slice(0, 5),
    categorySales: [...byCategory.entries()]
      .map(([category, salesAmt]) => ({ category, sales: round2(salesAmt) }))
      .sort((a, b) => b.sales - a.sales),
  };
}

export function lastPurchaseRates(state: State): Map<string, number> {
  const best = new Map<string, { date: string; seq: number; rate: number }>();
  state.purchases.forEach((purchase, seq) => {
    if (purchase.status !== 'active') return;
    for (const item of purchase.items) {
      const prev = best.get(item.productId);
      if (!prev || purchase.date > prev.date || (purchase.date === prev.date && seq > prev.seq)) {
        best.set(item.productId, { date: purchase.date, seq, rate: item.rate });
      }
    }
  });
  return new Map([...best.entries()].map(([id, row]) => [id, row.rate]));
}

export function lastPurchaseRate(state: State, productId: string): number | null {
  const purchases = state.purchases
    .filter((p) => p.status === 'active' && p.items.some((i) => i.productId === productId))
    .sort((a, b) => b.date.localeCompare(a.date));
  for (const p of purchases) {
    const it = p.items.find((i) => i.productId === productId);
    if (it) return it.rate;
  }
  return null;
}

/**
 * Exact product-code lookup for code-first purchase entry: the counter
 * types the plain code they know by heart and the product name fills in.
 * Only an exact (trimmed, case-insensitive) code of an active product
 * matches — partial codes never guess. Codes are unique in the shop;
 * if data ever held duplicates, no product is returned rather than
 * silently picking one.
 */
export function productByExactCode(products: Product[], code: string): Product | undefined {
  const q = code.trim().toLowerCase();
  if (!q) return undefined;
  const matches = products.filter((p) => !p.archived && p.code.trim().toLowerCase() === q);
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * Rate to prefill on a purchase row: the last purchase rate for that
 * product (purchase rates are visible to owner and employee alike), or
 * blank when the product has never been purchased — never an invented
 * rate and never the selling price.
 */
export function purchaseRatePrefill(state: State, productId: string): string {
  const last = lastPurchaseRate(state, productId);
  return last === null ? '' : String(last);
}

// ---------- seed / empty state ----------

function baseUsers(): User[] {
  return [
    { id: 'user-owner', name: 'Shop Owner', username: 'owner', passwordHash: '', role: 'owner', active: true },
    { id: 'user-employee', name: 'Counter Staff', username: 'employee', passwordHash: '', role: 'employee', active: true },
  ];
}

function baseSettings(): Settings {
  return {
    shopName: 'RTC Hardware',
    phone: '98765 43210',
    address: 'Shop No. 12, Main Market Road',
    gstin: '',
    invoicePrefix: 'ORD-',
    defaultLowStock: 10,
    nextBillSeq: 1,
    nextEstimateSeq: 1,
    nextReturnSeq: 1,
    receiptSize: 'a4',
    lastBackupAt: null,
    setupDismissed: false,
    backupNudgeDismissedUntil: null,
  };
}

export function emptyState(): State {
  return {
    version: 1,
    users: baseUsers(),
    categories: [...RTC_CATEGORIES],
    products: [],
    suppliers: [],
    customers: [],
    purchases: [],
    sales: [],
    salesReturns: [],
    estimates: [],
    expenses: [],
    payments: [],
    movements: [],
    settings: baseSettings(),
  };
}

/**
 * Demo data built by running real purchase/sale/expense entries in date order,
 * so stock, average prices and profit are exactly what the logic produces.
 * Dates are relative to today, so the dashboard always looks alive.
 */
export function seedState(): State {
  let s = emptyState();

  const defs: (ProductInput & { key: string })[] = [
    { key: 'cement', name: 'Cement 50kg Bag', code: '101', category: 'BIRLA', brand: 'UltraTech', unit: 'bag', sellingPrice: 420, openingStock: 40, openingCost: 350 },
    { key: 'tmt', name: 'TMT Steel Rod 12mm', code: '102', category: 'KING', brand: 'Tata Tiscon', unit: 'kg', sellingPrice: 78, openingStock: 500, openingCost: 64 },
    { key: 'paint', name: 'Wall Paint 10L', code: '103', category: 'Asian paints', brand: 'Asian Paints', unit: 'pcs', sellingPrice: 2650, openingStock: 12, openingCost: 2100 },
    { key: 'pvc', name: 'PVC Pipe 1 inch (3m)', code: '104', category: 'F upvc', brand: 'Supreme', unit: 'pcs', sellingPrice: 340, openingStock: 60, openingCost: 255 },
    { key: 'drill', name: 'Drill Machine 13mm', code: '105', category: 'KING', brand: 'Bosch', unit: 'pcs', sellingPrice: 3450, openingStock: 6, openingCost: 2750 },
    { key: 'screws', name: 'Screws Box (100 pcs)', code: '106', category: 'LOCK', brand: 'Generic', unit: 'box', sellingPrice: 180, openingStock: 80, openingCost: 110 },
    { key: 'ply', name: 'Plywood Sheet 8x4 ft', code: '107', category: 'BIRLA', brand: 'Century', unit: 'pcs', sellingPrice: 2850, openingStock: 15, openingCost: 2300 },
    { key: 'tap', name: 'Tap / Faucet', code: '108', category: 'ASTRAL', brand: 'Jaquar', unit: 'pcs', sellingPrice: 850, openingStock: 25, openingCost: 590 },
    { key: 'wire', name: 'Copper Wire Coil 90m', code: '109', category: 'AQ', brand: 'Polycab', unit: 'pcs', sellingPrice: 1850, openingStock: 18, openingCost: 1420 },
    { key: 'hammer', name: 'Claw Hammer', code: '110', category: 'KING', brand: 'Taparia', unit: 'pcs', sellingPrice: 420, openingStock: 20, openingCost: 290 },
    { key: 'tiles', name: 'Floor Tiles Box', code: '111', category: 'BIRLA', brand: 'Kajaria', unit: 'box', sellingPrice: 950, openingStock: 45, openingCost: 720 },
    { key: 'putty', name: 'Wall Putty 20kg', code: '112', category: 'Birla opus', brand: 'Birla', unit: 'bag', sellingPrice: 780, openingStock: 30, openingCost: 610 },
    { key: 'valve', name: 'Angle Valve', code: '113', category: 'ASTRAL', brand: 'Jaquar', unit: 'pcs', sellingPrice: 380, openingStock: 35, openingCost: 250 },
    { key: 'bulb', name: 'LED Bulb 9W', code: '114', category: 'AQ', brand: 'Philips', unit: 'pcs', sellingPrice: 140, openingStock: 120, openingCost: 85 },
  ];
  for (const d of defs) {
    const { key, ...input } = d;
    void key;
    s = addProduct(s, input);
  }
  const id = (key: string) => s.products[defs.findIndex((d) => d.key === key)].id;

  const buy = (
    daysAgo: number,
    supplierName: string,
    billNo: string,
    items: [string, number, number][],
    paidRatio: number,
    mode = 'Bank Transfer',
  ) => {
    const total = items.reduce((a, [, q, r]) => a + q * r, 0);
    const supplierPhones: Record<string, string> = {
      'Patel Building Materials': '98110 22334',
      'Sharma Traders': '98220 33445',
      'National Hardware Distributors': '98330 44556',
    };
    s = addPurchase(s, {
      supplierName,
      supplierPhone: supplierPhones[supplierName] || '98440 55667',
      date: daysAgoStr(daysAgo),
      billNo,
      items: items.map(([k, qty, rate]) => ({ productId: id(k), qty, rate })),
      discount: 0,
      paid: Math.round(total * paidRatio),
      paymentMode: mode,
      createdBy: 'owner',
    }).state;
  };

  const sell = (
    daysAgo: number,
    customerName: string,
    customerPhone: string,
    items: [string, number, number][],
    paidRatio: number,
    mode = 'Cash',
    discount = 0,
  ) => {
    const total = items.reduce((a, [, q, r]) => a + q * r, 0) - discount;
    s = addSale(s, {
      customerName,
      customerPhone,
      date: daysAgoStr(daysAgo),
      items: items.map(([k, qty, rate]) => ({ productId: id(k), qty, rate })),
      discount,
      paid: Math.round(total * paidRatio),
      paymentMode: mode,
      createdBy: daysAgo % 2 === 0 ? 'employee' : 'owner',
    }).state;
  };

  // Purchases over the past ~3 weeks at varying rates (avg price becomes meaningful).
  buy(20, 'Patel Building Materials', 'PB-1042', [['cement', 100, 345], ['tmt', 800, 63]], 1);
  buy(18, 'Sharma Traders', 'ST-221', [['paint', 10, 2150], ['putty', 25, 625]], 0.5);
  buy(16, 'National Hardware Distributors', 'NH-887', [['pvc', 80, 260], ['tap', 20, 605], ['valve', 30, 258]], 1);
  buy(14, 'Patel Building Materials', 'PB-1067', [['cement', 80, 358], ['tiles', 40, 735]], 0.6);
  buy(12, 'Sharma Traders', 'ST-238', [['wire', 15, 1460], ['bulb', 100, 88]], 1);
  buy(10, 'National Hardware Distributors', 'NH-902', [['drill', 5, 2820], ['hammer', 15, 298], ['screws', 60, 115]], 0.5);
  buy(8, 'Patel Building Materials', 'PB-1091', [['ply', 12, 2360], ['cement', 60, 352]], 1);
  buy(5, 'Sharma Traders', 'ST-251', [['paint', 8, 2090], ['putty', 20, 598]], 1);
  buy(3, 'National Hardware Distributors', 'NH-918', [['pvc', 50, 248], ['bulb', 60, 82]], 0.7);
  buy(1, 'Patel Building Materials', 'PB-1105', [['tmt', 600, 66], ['cement', 50, 362]], 0.5);
  buy(0, 'Sharma Traders', 'ST-264', [['screws', 40, 108], ['valve', 20, 244]], 1, 'UPI');

  // Sales spread over the last 3 weeks, every day of the last week, incl. today.
  sell(19, 'Ramesh Contractor', '98200 11223', [['cement', 30, 420], ['tmt', 200, 78]], 1, 'UPI');
  sell(17, 'Amit Verma', '98111 22233', [['bulb', 10, 140], ['screws', 2, 180]], 1);
  sell(15, 'Sunita Devi', '99301 44556', [['paint', 2, 2650], ['putty', 3, 780]], 0.5);
  sell(13, 'Imran Sheikh', '98195 77889', [['pvc', 25, 340], ['tap', 4, 850], ['valve', 6, 380]], 1, 'UPI');
  sell(11, 'Ramesh Contractor', '98200 11223', [['ply', 6, 2850], ['screws', 5, 180]], 0.6);
  sell(9, 'Vijay Yadav', '98222 33344', [['hammer', 2, 420], ['drill', 1, 3450]], 1, 'Card');
  sell(7, 'Kiran Patil', '97690 22334', [['tiles', 18, 950], ['cement', 20, 420]], 0.5);
  sell(6, 'Amit Verma', '98111 22233', [['wire', 3, 1850], ['bulb', 24, 140]], 1, 'UPI');
  sell(5, 'Sunita Devi', '99301 44556', [['paint', 3, 2600], ['putty', 5, 780]], 1, 'UPI', 200);
  sell(4, 'Imran Sheikh', '98195 77889', [['pvc', 30, 335], ['valve', 10, 380]], 0.7);
  sell(3, 'Deepak Kumar', '98333 44455', [['cement', 15, 420], ['screws', 4, 180], ['hammer', 1, 420]], 1);
  sell(2, 'Ramesh Contractor', '98200 11223', [['tmt', 350, 77], ['cement', 40, 418]], 0.5, 'Bank Transfer');
  sell(2, 'Ramesh Contractor', '98200 11223', [['ply', 14, 2820], ['drill', 5, 3400]], 0.6, 'UPI');
  sell(1, 'Kiran Patil', '97690 22334', [['tiles', 12, 940], ['putty', 4, 780]], 1, 'UPI');
  sell(1, 'Vijay Yadav', '98222 33344', [['bulb', 15, 140], ['tap', 2, 850]], 1);
  sell(0, 'Imran Sheikh', '98195 77889', [['pvc', 12, 340], ['valve', 8, 380]], 1, 'UPI');
  sell(0, 'Deepak Kumar', '98333 44455', [['cement', 10, 420], ['screws', 3, 180], ['bulb', 6, 140]], 1);

  const expenses: [number, string, number, string, string][] = [
    [18, 'Rent', 15000, 'Bank Transfer', 'Shop rent for the month'],
    [15, 'Electricity', 2340, 'UPI', 'Electricity bill'],
    [12, 'Transport', 1200, 'Cash', 'Tempo for material delivery'],
    [10, 'Tea/Food', 450, 'Cash', 'Staff tea'],
    [7, 'Salary', 9000, 'Bank Transfer', 'Counter staff salary (half month)'],
    [5, 'Maintenance', 1800, 'Cash', 'Shutter repair'],
    [3, 'Transport', 850, 'Cash', 'Delivery to customer site'],
    [1, 'Tea/Food', 300, 'Cash', 'Staff tea and snacks'],
    [0, 'Transport', 400, 'Cash', 'Local delivery'],
  ];
  for (const [daysAgo, category, amount, mode, note] of expenses) {
    s = addExpense(s, { date: daysAgoStr(daysAgo), category, amount, paymentMode: mode, note, createdBy: 'owner' });
  }

  // A couple of later payments against dues, so balances look real.
  const sharma = s.suppliers.find((x) => x.name === 'Sharma Traders');
  if (sharma) {
    try {
      s = recordPayment(s, { partyType: 'supplier', partyId: sharma.id, amount: 8000, mode: 'Bank Transfer', date: daysAgoStr(9), note: 'Part payment' });
    } catch { /* seed safety */ }
  }
  const ramesh = s.customers.find((x) => x.name === 'Ramesh Contractor');
  if (ramesh) {
    try {
      s = recordPayment(s, { partyType: 'customer', partyId: ramesh.id, amount: 10000, mode: 'UPI', date: daysAgoStr(1), note: 'Part payment received' });
    } catch { /* seed safety */ }
  }

  // Demo estimates: one old (expired, cement rate differs from today's
  // selling price so the rate-change flag shows on convert), two open.
  s = addEstimate(s, {
    customerName: 'Ramesh Contractor', customerPhone: '98200 11223',
    date: daysAgoStr(10), validityDays: 7,
    items: [
      { productId: id('cement'), qty: 50, rate: 400 },
      { productId: id('tmt'), qty: 300, rate: 74 },
    ],
    discount: 0, createdBy: 'owner',
  }).state;
  s = addEstimate(s, {
    customerName: 'Sunita Devi', customerPhone: '99301 44556',
    date: daysAgoStr(3), validityDays: 7,
    items: [
      { productId: id('paint'), qty: 4, rate: 2650 },
      { productId: id('putty'), qty: 6, rate: 780 },
    ],
    discount: 500, createdBy: 'employee',
  }).state;
  s = addEstimate(s, {
    customerName: '', customerPhone: '98195 77889',
    date: todayStr(), validityDays: 7,
    items: [
      { productId: id('pvc'), qty: 20, rate: 340 },
      { productId: id('tap'), qty: 6, rate: 850 },
    ],
    discount: 0, createdBy: 'employee',
  }).state;

  // Opening-stock movements were stamped today by addProduct; backdate them.
  for (const m of s.movements) {
    if (m.type === 'opening') m.date = daysAgoStr(21);
  }
  s.movements.sort((a, b) => a.date.localeCompare(b.date));
  s.settings.setupDismissed = true;
  s.settings.lastBackupAt = todayStr();
  return s;
}


// ---------- polish-pass derived logic (day closing, sharing, fast billing) ----------

/** Discount in rupees from either a ₹ value or a % of subtotal. */
export function discountAmount(subtotal: number, value: number, mode: 'rs' | 'pct'): number {
  if (!Number.isFinite(subtotal) || !Number.isFinite(value) || !(value > 0) || subtotal <= 0) return 0;
  const amt = mode === 'pct' ? (subtotal * Math.min(value, 100)) / 100 : value;
  return round2(Math.min(amt, subtotal));
}

/** Qty to order so stock comes back to about double the shop threshold. */
export function suggestedReorderQty(product: Product, threshold: number = DEFAULT_LOW_STOCK_THRESHOLD): number {
  const t = Number.isFinite(threshold) ? Math.max(0, threshold) : DEFAULT_LOW_STOCK_THRESHOLD;
  const target = Math.max(t * 2, t + 1);
  return Math.max(Math.ceil(target - product.stock), 1);
}

export function lastSupplierForProduct(
  state: State,
  productId: string,
): { supplierName: string; supplierPhone: string; rate: number } | null {
  const purchases = state.purchases
    .filter((p) => p.status === 'active' && p.items.some((i) => i.productId === productId))
    .sort((a, b) => b.date.localeCompare(a.date));
  for (const p of purchases) {
    const it = p.items.find((i) => i.productId === productId);
    if (it) {
      const supplier = state.suppliers.find((x) => x.id === p.supplierId);
      return {
        supplierName: p.supplierName,
        supplierPhone: supplier?.phone || '',
        rate: it.rate,
      };
    }
  }
  return null;
}

/** Most recent named customers, for quick-pick on the sale form. */
export function recentCustomers(state: State, limit = 5): { name: string; phone: string }[] {
  const seen = new Set<string>();
  const out: { name: string; phone: string }[] = [];
  const sales = state.sales.filter((x) => x.status === 'active').sort((a, b) => b.date.localeCompare(a.date) || b.billNo.localeCompare(a.billNo));
  for (const s of sales) {
    if (!s.customerPhone && (!s.customerName || s.customerName === 'Walk-in customer')) continue;
    const key = normalizePartyPhone(s.customerPhone) || s.customerName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: s.customerName, phone: s.customerPhone || '' });
    if (out.length >= limit) break;
  }
  return out;
}

/** Normalise an Indian mobile number for wa.me (10 digits -> 91 prefix). */
export function normalizePhone(phone: string): string {
  const mobile = normalizePartyPhone(phone);
  return mobile ? `91${mobile}` : '';
}

export function whatsappLink(phone: string, text: string): string | null {
  const digits = normalizePhone(phone);
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Plain-text bill for WhatsApp / copy. Never contains cost or profit. */
export function billShareText(state: State, sale: Sale): string {
  const due = billDue(state, sale);
  const returns = activeReturnsForSale(state, sale.id);
  const returnedTotal = round2(returns.reduce((a, r) => a + r.total, 0));
  const actualPaid = round2(sale.paid + state.payments
    .filter((p) => p.billId === sale.id
      && p.mode !== 'Sales Return' && p.mode !== 'Customer Advance')
    .reduce((a, p) => a + p.amount, 0));
  const lines = [
    `*${state.settings.shopName}*`,
    '*ESTIMATE*',
    ...(sale.status !== 'active' ? [`*${sale.status.toUpperCase()} ORDER — not payable*`] : []),
    `Order ${sale.billNo} · ${fmtDate(sale.date)}`,
    `Customer: ${sale.customerName}`,
    '--------------------------',
    ...sale.items.map((i) => `${i.productName} x ${i.qty} @ ${fmtMoney(i.rate)} = ${fmtMoney(i.amount)}`),
    '--------------------------',
    `Subtotal: ${fmtMoney(sale.subtotal)}`,
    ...(sale.discount > 0 ? [`Discount: -${fmtMoney(sale.discount)}`] : []),
    `*Total: ${fmtMoney(sale.total)}*`,
    ...(returnedTotal > 0
      ? [
          `Less: Sales return (${returns.map((r) => r.returnNo).join(', ')}): -${fmtMoney(returnedTotal)}`,
          `*Net Total: ${fmtMoney(round2(sale.total - returnedTotal))}*`,
        ]
      : []),
    ...(sale.status === 'active'
      ? [
          `Paid (${sale.paymentMode}): ${fmtMoney(actualPaid)}`,
          ...(due > 0 ? [`*Due: ${fmtMoney(due)}*`] : ['Paid in full. Thank you!']),
        ]
      : []),
  ];
  return lines.filter(Boolean).join('\n');
}

export function dueReminderText(state: State, partyName: string, due: number): string {
  return [
    `Namaste ${partyName} ji,`,
    `This is a gentle reminder from *${state.settings.shopName}*.`,
    `Your pending balance is *${fmtMoney(due)}*.`,
    'Please clear it at your convenience. Thank you!',
    state.settings.phone ? `— ${state.settings.phone}` : '',
  ].filter(Boolean).join('\n');
}

export function reorderListText(state: State): string {
  const threshold = lowStockThreshold(state);
  const low = lowStockProducts(state);
  const lines = [`*Reorder list — ${state.settings.shopName}*`, fmtDate(todayStr()), '--------------------------'];
  if (low.length === 0) lines.push('All products are well stocked.');
  for (const p of low) {
    lines.push(`${productDisplayName(p)}${p.code ? ` (${p.code})` : ''} — stock ${p.stock} ${p.unit}, order ${suggestedReorderQty(p, threshold)} ${p.unit}`);
  }
  return lines.join('\n');
}

export interface DayClosing {
  date: string;
  /** Net sales for the day: gross orders less sales returns. */
  salesTotal: number;
  grossSales: number;
  returnsTotal: number;
  returnsCount: number;
  refundsByMode: Record<string, number>;
  refundsTotal: number;
  billsCount: number;
  collectionByMode: Record<string, number>;
  collectionTotal: number;
  expensesTotal: number;
  purchasesPaid: number;
  purchasesTotal: number;
  netCash: number;
  duesCreated: number;
}

/**
 * End-of-day cash picture. Collection = amounts paid on today's bills
 * + customer payments received today. Purchases paid likewise.
 * Net cash = collection − expenses − purchases paid.
 */
export function dayClosing(state: State, date: string): DayClosing {
  const sales = state.sales.filter((s) => s.status === 'active' && s.date === date);
  const purchases = state.purchases.filter((p) => p.status === 'active' && p.date === date);
  const expenses = state.expenses.filter((e) => e.date === date);
  const collectionByMode: Record<string, number> = { Cash: 0, UPI: 0, Card: 0, 'Bank Transfer': 0, Other: 0 };
  const bucket = (mode: string) => (mode in collectionByMode ? mode : 'Other');
  for (const s of sales) collectionByMode[bucket(s.paymentMode)] += s.paid;
  for (const p of state.payments) {
    // Return adjustments / advance use move no cash — not collection.
    if (p.partyType === 'customer' && p.date === date
        && p.mode !== 'Sales Return' && p.mode !== 'Customer Advance') {
      collectionByMode[bucket(p.mode)] += p.amount;
    }
  }
  const dayReturns = activeSalesReturns(state).filter((r) => r.date === date);
  const refundsByMode: Record<string, number> = { Cash: 0, UPI: 0, Card: 0, 'Bank Transfer': 0, Other: 0 };
  for (const r of dayReturns) {
    if (r.refundAmount > 0) refundsByMode[bucket(r.refundMode)] += r.refundAmount;
  }
  for (const k of Object.keys(refundsByMode)) refundsByMode[k] = round2(refundsByMode[k]);
  const refundsTotal = round2(Object.values(refundsByMode).reduce((a, v) => a + v, 0));
  const returnsTotal = round2(dayReturns.reduce((a, r) => a + r.total, 0));
  for (const k of Object.keys(collectionByMode)) collectionByMode[k] = round2(collectionByMode[k]);
  const collectionTotal = round2(Object.values(collectionByMode).reduce((a, v) => a + v, 0));
  const expensesTotal = round2(expenses.reduce((a, e) => a + e.amount, 0));
  const purchasesPaid = round2(
    purchases.reduce((a, p) => a + p.paid, 0) +
      state.payments.filter((p) => p.partyType === 'supplier' && p.date === date).reduce((a, p) => a + p.amount, 0),
  );
  const grossSales = round2(sales.reduce((a, s) => a + s.total, 0));
  return {
    date,
    salesTotal: round2(grossSales - returnsTotal),
    grossSales,
    returnsTotal,
    returnsCount: dayReturns.length,
    refundsByMode,
    refundsTotal,
    billsCount: sales.length,
    collectionByMode,
    collectionTotal,
    expensesTotal,
    purchasesPaid,
    purchasesTotal: round2(purchases.reduce((a, p) => a + p.total, 0)),
    netCash: round2(collectionTotal - refundsTotal - expensesTotal - purchasesPaid),
    duesCreated: round2(sales.reduce((a, s) => {
      const paidByThatDay = state.payments
        .filter((payment) => payment.billId === s.id && payment.date <= date)
        .reduce((sum, payment) => sum + payment.amount, 0);
      return a + Math.max(s.total - s.paid - paidByThatDay, 0);
    }, 0)),
  };
}

export function dayClosingText(state: State, date: string): string {
  const d = dayClosing(state, date);
  const modes = Object.entries(d.collectionByMode)
    .filter(([, v]) => v > 0)
    .map(([m, v]) => `${m}: ${fmtMoney(v)}`)
    .join(' · ');
  return [
    `*Day Closing — ${state.settings.shopName}*`,
    fmtDate(date),
    '--------------------------',
    `Sales: ${fmtMoney(d.salesTotal)} (${d.billsCount} orders)`,
    ...(d.returnsTotal > 0
      ? [`Sales returns: -${fmtMoney(d.returnsTotal)} (${d.returnsCount})`]
      : []),
    `Collection: ${fmtMoney(d.collectionTotal)}${modes ? ` (${modes})` : ''}`,
    ...(d.refundsTotal > 0 ? [`Refunds given: -${fmtMoney(d.refundsTotal)}`] : []),
    `Expenses: ${fmtMoney(d.expensesTotal)}`,
    `Purchases paid: ${fmtMoney(d.purchasesPaid)}`,
    `*Net cash movement: ${fmtMoney(d.netCash)}*`,
    ...(d.duesCreated > 0 ? [`New customer dues today: ${fmtMoney(d.duesCreated)}`] : []),
  ].join('\n');
}

// ---------- simple mobile home ----------

export interface HomeSummary {
  salesToday: number;
  billsToday: number;
  returnsToday: number;
  /** Owner only — null for employees so profit/dues never reach their screen. */
  netProfitToday: number | null;
  lowStockCount: number;
  receivable: number | null;
  payable: number | null;
}

function totalDue(state: State, bills: (Purchase | Sale)[]): number {
  const paidByBill = new Map<string, number>();
  for (const payment of state.payments) {
    paidByBill.set(payment.billId, round2((paidByBill.get(payment.billId) || 0) + payment.amount));
  }
  return round2(bills
    .filter((b) => b.status === 'active')
    .reduce((a, b) => a + Math.max(b.total - b.paid - (paidByBill.get(b.id) || 0), 0), 0));
}

/** The few numbers the mobile home shows. Detail lives in Reports/lists. */
export function homeSummary(state: State, date: string, isOwner: boolean): HomeSummary {
  const sales = state.sales.filter((x) => x.status === 'active' && x.date === date);
  const returnsToday = round2(activeSalesReturns(state)
    .filter((r) => r.date === date).reduce((a, r) => a + r.total, 0));
  return {
    salesToday: round2(sales.reduce((a, x) => a + x.total, 0) - returnsToday),
    billsToday: sales.length,
    returnsToday,
    netProfitToday: isOwner ? profitLoss(state, date, date).netProfit : null,
    lowStockCount: lowStockProducts(state).length,
    receivable: isOwner ? totalDue(state, state.sales) : null,
    payable: isOwner ? totalDue(state, state.purchases) : null,
  };
}

export interface HomeActivityItem {
  kind: 'sale' | 'purchase' | 'expense' | 'return';
  id: string;
  date: string;
  title: string;
  sub: string;
  amount: number;
  view: string;
  param?: string;
}

/**
 * Latest shop activity for the mobile home: today's entries if any,
 * otherwise the most recent ones (labelled "Recent activity").
 * Employees only ever get sales — no purchases/expenses amounts.
 */
export function recentActivity(
  state: State,
  date: string,
  isOwner: boolean,
  limit = 4,
): { isToday: boolean; items: HomeActivityItem[] } {
  const tagged: (HomeActivityItem & { seq: number })[] = [];
  state.sales.forEach((x, i) => {
    if (x.status !== 'active') return;
    tagged.push({
      kind: 'sale', id: x.id, date: x.date, seq: i,
      title: `Order ${x.billNo}`, sub: x.customerName, amount: x.total,
      view: 'sale', param: x.id,
    });
  });
  activeSalesReturns(state).forEach((r, i) => {
    tagged.push({
      kind: 'return', id: r.id, date: r.date, seq: 5000 + i,
      title: `Sales Return ${r.returnNo}`, sub: `${r.customerName} · against ${r.billNo}`,
      amount: r.total, view: 'return', param: r.id,
    });
  });
  if (isOwner) {
    state.purchases.forEach((x, i) => {
      if (x.status !== 'active') return;
      tagged.push({
        kind: 'purchase', id: x.id, date: x.date, seq: 10000 + i,
        title: `Purchase · ${x.supplierName}`, sub: `Bill ${x.billNo}`, amount: x.total,
        view: 'purchase', param: x.id,
      });
    });
    state.expenses.forEach((x, i) => {
      tagged.push({
        kind: 'expense', id: x.id, date: x.date, seq: 20000 + i,
        title: `Expense · ${x.category}`, sub: x.note || x.paymentMode, amount: x.amount,
        view: 'expenses',
      });
    });
  }
  const sorted = tagged.sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq);
  const todays = sorted.filter((x) => x.date === date);
  const chosen = todays.length > 0 ? todays : sorted;
  return {
    isToday: todays.length > 0,
    items: chosen.slice(0, limit).map(({ seq, ...item }) => item),
  };
}

export interface SetupStep { key: string; label: string; done: boolean; view: string }

export function setupChecklist(state: State): SetupStep[] {
    return [
    {
      key: 'shop', label: 'Set your shop name & phone', view: 'settings',
      done: !!state.settings.shopName.trim() && !!state.settings.phone.trim(),
    },
    { key: 'product', label: 'Add your first product', view: 'products', done: state.products.some((p) => !p.archived) },
    { key: 'purchase', label: 'Enter your first purchase', view: 'purchase-new', done: state.purchases.some((p) => p.status === 'active') },
    { key: 'sale', label: 'Make your first order', view: 'sale-new', done: state.sales.some((s) => s.status === 'active') },
    {
      key: 'employee', label: 'Add an employee login', view: 'users',
      done: state.users.some((u) => u.role === 'employee'),
    },
  ];
}

/**
 * Validate + fill defaults for backup/old local data. Malformed backups
 * throw a plain error instead of crashing screens later or half-restoring.
 */
export function normalizeState(parsed: State): State {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('This backup file is not valid. Choose a backup exported from this system.');
  }
  const raw = parsed as unknown as Record<string, unknown>;
  if (raw.version !== 1) {
    throw new Error('This backup file is not valid. Choose a backup exported from this system.');
  }
  const arrayKeys = [
    'users', 'products', 'suppliers', 'customers', 'purchases', 'sales',
    'expenses', 'payments', 'movements',
  ] as const;
  for (const key of arrayKeys) {
    if (!Array.isArray(raw[key])) {
      throw new Error(`This backup file is missing ${key}. Nothing was restored.`);
    }
    if ((raw[key] as unknown[]).some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
      throw new Error(`This backup file has invalid ${key}. Nothing was restored.`);
    }
  }
  if (raw.estimates !== undefined && !Array.isArray(raw.estimates)) {
    throw new Error('This backup file has invalid estimates. Nothing was restored.');
  }
  if (raw.salesReturns !== undefined && !Array.isArray(raw.salesReturns)) {
    throw new Error('This backup file has invalid sales returns. Nothing was restored.');
  }
  if (raw.categories !== undefined && !Array.isArray(raw.categories)) {
    throw new Error('This backup file has invalid categories. Nothing was restored.');
  }
  if (!raw.settings || typeof raw.settings !== 'object' || Array.isArray(raw.settings)) {
    throw new Error('This backup file is missing shop settings. Nothing was restored.');
  }

  const s = clone(parsed);
  s.estimates = Array.isArray(s.estimates) ? s.estimates : [];
  // Old backups have no sales returns — they restore with none.
  s.salesReturns = Array.isArray(s.salesReturns) ? s.salesReturns : [];
  s.categories = Array.isArray(s.categories)
    ? s.categories.filter((c) => typeof c === 'string')
    : [];
  const hadSetupFlag = s.settings?.setupDismissed !== undefined;
  s.settings = { ...baseSettings(), ...s.settings };
  if (!['a4', '80mm', '58mm'].includes(s.settings.receiptSize || '')) s.settings.receiptSize = 'a4';
  for (const key of ['shopName', 'phone', 'address', 'gstin', 'invoicePrefix'] as const) {
    s.settings[key] = String(s.settings[key] || '');
  }
  if (!s.settings.shopName.trim()) s.settings.shopName = 'RTC Hardware';
  if (!s.settings.invoicePrefix.trim() || ['INV-', 'INV'].includes(s.settings.invoicePrefix.trim().toUpperCase())) s.settings.invoicePrefix = 'ORD-';
  s.settings.defaultLowStock = finiteNumber(s.settings.defaultLowStock)
    ? Math.max(0, round2(s.settings.defaultLowStock))
    : DEFAULT_LOW_STOCK_THRESHOLD;
  // Old backups carry a per-product alert qty: ignore/drop it so the
  // shop-wide Settings threshold above is the only rule after restore.
  for (const p of s.products) {
    delete (p as unknown as Record<string, unknown>).lowStockQty;
    // Incomplete products (details not entered yet) restore as-is:
    // blank text and 0 prices show as a dash, never a forced default.
    p.name = String(p.name || '');
    p.code = String(p.code || '');
    p.category = String(p.category || '');
    p.brand = String(p.brand || '');
    p.unit = String(p.unit || '').trim() || 'pcs';
    p.sellingPrice = finiteNumber(p.sellingPrice) ? Math.max(0, p.sellingPrice) : 0;
  }

  // Never reuse a bill/estimate number after restoring an older backup.
  const seqFrom = (numbers: string[], prefix: string) => numbers.reduce((max, value) => {
    const text = String(value || '');
    if (!text.startsWith(prefix)) return max;
    const suffix = text.slice(prefix.length);
    return /^\d+$/.test(suffix) ? Math.max(max, Number(suffix)) : max;
  }, 0);
  const billSeq = seqFrom(s.sales.map((x) => x.billNo), s.settings.invoicePrefix);
  const estimateSeq = seqFrom(s.estimates.map((x) => x.estimateNo), 'EST-');
  const returnSeq = seqFrom((s.salesReturns || []).map((x) => x.returnNo), 'RET-');
  s.settings.nextBillSeq = Math.max(
    1,
    finiteNumber(s.settings.nextBillSeq) ? Math.round(s.settings.nextBillSeq) : 1,
    billSeq + 1,
  );
  s.settings.nextEstimateSeq = Math.max(
    1,
    finiteNumber(s.settings.nextEstimateSeq) ? Math.round(s.settings.nextEstimateSeq) : 1,
    estimateSeq + 1,
  );
  s.settings.nextReturnSeq = Math.max(
    1,
    finiteNumber(s.settings.nextReturnSeq) ? Math.round(s.settings.nextReturnSeq) : 1,
    returnSeq + 1,
  );

  s.categories = allCategories(s);
  for (const party of [...s.suppliers, ...s.customers]) {
    const normalized = normalizePartyPhone(party.phone || '');
    if (normalized) party.phone = normalized;
    party.name = String(party.name || party.phone || '');
    party.address = String(party.address || '');
  }
  if (!hadSetupFlag) {
    // Existing shops with data don't need the first-run checklist.
    s.settings.setupDismissed = s.products.length > 0;
  }
  return s;
}



// ---------- estimates ----------

export interface EstimateInput {
  customerName: string;
  customerPhone: string;
  date: string;
  validityDays: number;
  items: { productId: string; qty: number; rate: number }[];
  discount: number;
  createdBy: string;
}

function buildEstimateItems(s: State, input: EstimateInput): EstimateItem[] {
  if (input.items.length === 0) throw new Error('Add at least one item');
  const merged = new Map<string, { productId: string; qty: number; rate: number }>();
  for (const it of input.items) {
    const product = s.products.find((x) => x.id === it.productId);
    if (!product) throw new Error('One of the selected products no longer exists');
    const { qty, rate } = validateItemNumbers(product, it.qty, it.rate);
    const key = `${it.productId}|${rate}`;
    const prev = merged.get(key);
    if (prev) prev.qty = round2(prev.qty + qty);
    else merged.set(key, { productId: it.productId, qty, rate });
  }
  return [...merged.values()].map((it) => {
    const product = s.products.find((x) => x.id === it.productId);
    if (!product) throw new Error('One of the selected products no longer exists');
    if (product.archived) throw new Error(`${productDisplayName(product)} is archived and cannot be added to an estimate`);
    const { qty, rate } = validateItemNumbers(product, it.qty, it.rate);
    return {
      productId: product.id, productName: productBillLabel(product),
      qty, rate, amount: round2(qty * rate),
    };
  });
}

function upsertCustomerByPhone(s: State, name: string, phoneRaw: string): Party {
  const phone = normalizePartyPhone(phoneRaw || '');
  if (!phone) throw new Error('Enter the customer mobile number (10 digits)');
  let customer = s.customers.find((c) => normalizePartyPhone(c.phone) === phone);
  if (!customer) {
    customer = { id: uid('cus'), name: name.trim() || phone, phone, address: '' };
    s.customers.push(customer);
  } else if (name.trim() && customer.name === customer.phone) {
    customer.name = name.trim();
  }
  return customer;
}

/** Estimates never touch stock, dues or profit. */
export function addEstimate(
  state: State,
  input: EstimateInput,
): { state: State; estimate: Estimate } {
  const s = clone(state);
  s.estimates = s.estimates || [];
  const customer = upsertCustomerByPhone(s, input.customerName, input.customerPhone);
  const items = buildEstimateItems(s, input);
  const subtotal = round2(items.reduce((a, i) => a + i.amount, 0));
  const { discount, total } = validateEstimateMoney(subtotal, input.discount);
  const validityDays = assertPositive(input.validityDays, 'Estimate validity days');
  const seq = s.settings.nextEstimateSeq || 1;
  s.settings.nextEstimateSeq = seq + 1;
  const estimate: Estimate = {
    id: uid('est'),
    estimateNo: `EST-${String(seq).padStart(4, '0')}`,
    customerId: customer.id,
    customerName: customer.name,
    customerPhone: customer.phone,
    date: validDateOrToday(input.date),
    validityDays: Math.max(1, Math.round(validityDays)),
    items,
    subtotal,
    discount,
    total,
    status: 'open',
    convertedSaleId: null,
    convertedBillNo: null,
    conversionBasis: null,
    createdBy: input.createdBy,
  };
  s.estimates.push(estimate);
  return { state: s, estimate };
}

export function updateEstimate(state: State, id: string, input: EstimateInput): State {
  const s = clone(state);
  s.estimates = s.estimates || [];
  const estimate = s.estimates.find((e) => e.id === id);
  if (!estimate) throw new Error('Estimate not found');
  if (estimate.status !== 'open') {
    throw new Error('Only an open estimate can be edited');
  }
  const customer = upsertCustomerByPhone(s, input.customerName, input.customerPhone);
  const items = buildEstimateItems(s, input);
  const subtotal = round2(items.reduce((a, i) => a + i.amount, 0));
  const { discount, total } = validateEstimateMoney(subtotal, input.discount);
  const validityDays = assertPositive(input.validityDays, 'Estimate validity days');
  Object.assign(estimate, {
    customerId: customer.id,
    customerName: customer.name,
    customerPhone: customer.phone,
    date: validDateOrToday(input.date, estimate.date),
    validityDays: Math.max(1, Math.round(validityDays)),
    items, subtotal, discount,
    total,
    editedAt: todayStr(),
  });
  return s;
}

export function cancelEstimate(state: State, id: string): State {
  const s = clone(state);
  const estimate = (s.estimates || []).find((e) => e.id === id);
  if (!estimate) throw new Error('Estimate not found');
  if (estimate.status !== 'open') throw new Error('Only an open estimate can be cancelled');
  estimate.status = 'cancelled';
  return s;
}

/** Converted estimates are kept forever so the order link stays intact. */
export function deleteEstimate(state: State, id: string): State {
  const s = clone(state);
  s.estimates = s.estimates || [];
  const estimate = s.estimates.find((e) => e.id === id);
  if (!estimate) throw new Error('Estimate not found');
  if (estimate.status === 'converted') {
    throw new Error(
      `This estimate became order ${estimate.convertedBillNo || ''} and cannot be deleted. The order stays as the record.`,
    );
  }
  s.estimates = s.estimates.filter((e) => e.id !== id);
  return s;
}

export type EstimateDisplayStatus = 'open' | 'converted' | 'expired' | 'cancelled';

export function estimateStatus(estimate: Estimate, today = todayStr()): EstimateDisplayStatus {
  if (estimate.status !== 'open') return estimate.status;
  const expiry = new Date(estimate.date + 'T00:00:00');
  expiry.setDate(expiry.getDate() + estimate.validityDays);
  return todayStr(expiry) < today ? 'expired' : 'open';
}

export function estimateAgeDays(estimate: Estimate, today = todayStr()): number {
  const ms = new Date(today + 'T00:00:00').getTime()
    - new Date(estimate.date + 'T00:00:00').getTime();
  return Math.max(0, Math.round(ms / 86400000));
}

export interface EstimateRateChange {
  productId: string;
  productName: string;
  qty: number;
  estimateRate: number;
  currentRate: number;
  changed: boolean;
}

/** Per-line estimate rate vs today's selling price, for the convert screen. */
export function estimateRateChanges(state: State, estimate: Estimate): EstimateRateChange[] {
  return estimate.items.map((it) => {
    const product = state.products.find((x) => x.id === it.productId);
    const currentRate = product ? product.sellingPrice : it.rate;
    return {
      productId: it.productId,
      productName: it.productName,
      qty: it.qty,
      estimateRate: it.rate,
      currentRate,
      changed: round2(currentRate) !== round2(it.rate),
    };
  });
}

/** Plain-text estimate for WhatsApp / copy. Clearly labelled ESTIMATE. */
export function estimateShareText(state: State, estimate: Estimate): string {
  const lines = [
    `*${state.settings.shopName}*`,
    '*ESTIMATE*',
    ...(estimate.status === 'cancelled' ? ['*CANCELLED ESTIMATE*'] : []),
    `Estimate ${estimate.estimateNo} · ${fmtDate(estimate.date)}`,
    `Customer: ${estimate.customerName} (${estimate.customerPhone})`,
    '--------------------------',
    ...estimate.items.map(
      (i) => `${i.productName} x ${i.qty} @ ${fmtMoney(i.rate)} = ${fmtMoney(i.amount)}`,
    ),
    '--------------------------',
    `Subtotal: ${fmtMoney(estimate.subtotal)}`,
    ...(estimate.discount > 0 ? [`Discount: -${fmtMoney(estimate.discount)}`] : []),
    `*Estimated Total: ${fmtMoney(estimate.total)}*`,
    `Valid for ${estimate.validityDays} days from ${fmtDate(estimate.date)}.`,
    'This is an estimate, not an order. Final order will be made at purchase.',
  ];
  return lines.filter(Boolean).join('\n');
}

// ---------- edit / delete bills, parties, payments, categories ----------

/** Delete order: stock restored, hidden everywhere, number never reused. */
export function deleteSale(state: State, saleId: string): State {
  const s = clone(state);
  const sale = s.sales.find((x) => x.id === saleId);
  if (!sale || sale.status !== 'active') {
    throw new Error('Only an active order can be deleted');
  }
  if (activeReturnsForSale(s, saleId).length > 0) {
    throw new Error('This order has a sales return against it. Delete the return first, then delete the order.');
  }
  sale.status = 'deleted';
  for (const it of sale.items) {
    const product = s.products.find((x) => x.id === it.productId);
    if (!product) continue;
    product.stock = round2(product.stock + it.qty);
    addMovement(s, product, todayStr(), 'void-sale', it.qty, it.rate,
      `Order deleted ${sale.billNo}`);
  }
  return s;
}

/**
 * Edit order atomically: old stock effect reversed, new applied,
 * bill number unchanged. Cost snapshot per product is kept from the
 * original bill where the product was already on it.
 */
export function updateSale(state: State, saleId: string, input: SaleInput): State {
  const s = clone(state);
  const sale = s.sales.find((x) => x.id === saleId);
  if (!sale || sale.status !== 'active') {
    throw new Error('Only an active order can be edited');
  }
  if (activeReturnsForSale(s, saleId).length > 0) {
    throw new Error('This order has a sales return against it, so it cannot be edited. Delete the return first if the order itself was wrong.');
  }
  const phone = normalizePartyPhone(input.customerPhone || '');
  if (!phone) throw new Error('Enter the customer mobile number (10 digits)');
  if (input.items.length === 0) throw new Error('Add at least one item');

  // Reverse old stock first, then validate new items against restored stock.
  const oldCostByProduct = new Map(sale.items.map((i) => [i.productId, i.avgCost]));
  for (const it of sale.items) {
    const product = s.products.find((x) => x.id === it.productId);
    if (product) product.stock = round2(product.stock + it.qty);
  }
  const wasOnBill = new Set(sale.items.map((i) => i.productId));
  const merged = new Map<string, { productId: string; qty: number; rate: number }>();
  for (const it of input.items) {
    const product = s.products.find((x) => x.id === it.productId);
    if (!product) throw new Error('One of the selected products no longer exists');
    if (product.archived && !wasOnBill.has(product.id)) {
      throw new Error(`${productDisplayName(product)} is archived and cannot be sold`);
    }
    const { qty, rate } = validateItemNumbers(product, it.qty, it.rate);
    const key = `${it.productId}|${rate}`;
    const prev = merged.get(key);
    if (prev) prev.qty = round2(prev.qty + qty);
    else merged.set(key, { productId: it.productId, qty, rate });
  }
  const items: SaleItem[] = [...merged.values()].map((it) => {
    const product = s.products.find((x) => x.id === it.productId)!;
    const oldLine = sale.items.find((x) => x.productId === it.productId
      && round2(x.rate) === round2(it.rate));
    return {
      id: oldLine?.id || uid('sitem'),
      productId: product.id, productName: productBillLabel(product), qty: it.qty,
      rate: it.rate, amount: round2(it.qty * it.rate),
      avgCost: oldCostByProduct.get(product.id) ?? product.avgCost,
    };
  });
  const qtyByProduct = new Map<string, number>();
  for (const it of items) {
    qtyByProduct.set(it.productId, round2((qtyByProduct.get(it.productId) || 0) + it.qty));
  }
  for (const [productId, qty] of qtyByProduct) {
    const product = s.products.find((x) => x.id === productId)!;
    if (qty > product.stock) {
      throw new Error(`Only ${product.stock} ${product.unit} of ${product.name} in stock. Reduce qty.`);
    }
  }
  const subtotal = round2(items.reduce((a, i) => a + i.amount, 0));
  const { discount, total, paid, paymentMode } = validateBillMoney(
    subtotal, input.discount, input.paid, input.paymentMode,
  );
  const laterPayments = s.payments
    .filter((x) => x.billId === sale.id)
    .reduce((a, x) => a + x.amount, 0);
  if (paid + laterPayments > total) {
    throw new Error(
      `Customer has already paid ${fmtMoney(round2(paid + laterPayments))} on this bill. New total cannot be less than that.`,
    );
  }
  const customer = upsertCustomerByPhone(s, input.customerName, phone);
  const oldQtyByProduct = new Map<string, number>();
  for (const it of sale.items) {
    oldQtyByProduct.set(it.productId, round2((oldQtyByProduct.get(it.productId) || 0) + it.qty));
  }
  for (const it of items) {
    const product = s.products.find((x) => x.id === it.productId)!;
    product.stock = round2(product.stock - it.qty);
  }
  const affected = new Set([...oldQtyByProduct.keys(), ...qtyByProduct.keys()]);
  for (const productId of affected) {
    const delta = round2((oldQtyByProduct.get(productId) || 0) - (qtyByProduct.get(productId) || 0));
    if (delta === 0) continue;
    const product = s.products.find((x) => x.id === productId);
    if (product) {
      addMovement(s, product, todayStr(), 'adjustment', delta, null,
        `Order edited ${sale.billNo}`);
    }
  }
  Object.assign(sale, {
    customerId: customer.id,
    customerName: customer.name,
    customerPhone: phone,
    date: validDateOrToday(input.date, sale.date),
    items, subtotal, discount, total, paid,
    paymentMode,
    editedAt: todayStr(),
  });
  return s;
}

/** Delete purchase: stock removed + avg recomputed; blocked if already sold. */
export function deletePurchase(state: State, purchaseId: string): State {
  const s = clone(state);
  const purchase = s.purchases.find((x) => x.id === purchaseId);
  if (!purchase || purchase.status !== 'active') {
    throw new Error('Only an active purchase can be deleted');
  }
  const qtyByProduct = new Map<string, number>();
  for (const it of purchase.items) {
    qtyByProduct.set(it.productId, round2((qtyByProduct.get(it.productId) || 0) + it.qty));
  }
  for (const [productId, qty] of qtyByProduct) {
    const product = s.products.find((x) => x.id === productId);
    if (product && product.stock < qty) {
      throw new Error(
        `Cannot delete: only ${product.stock} ${product.unit} of ${product.name} left, but this purchase added ${qty}. Some stock is already sold.`,
      );
    }
  }
  purchase.status = 'deleted';
  for (const [productId, qty] of qtyByProduct) {
    const product = s.products.find((x) => x.id === productId);
    if (!product) continue;
    product.stock = round2(product.stock - qty);
    addMovement(s, product, todayStr(), 'void-purchase', -qty, null,
      `Purchase deleted ${purchase.billNo}`);
    product.avgCost = recomputeAvg(s, product);
  }
  return s;
}

/** Edit purchase atomically with avg-price recompute for affected products. */
export function updatePurchase(state: State, purchaseId: string, input: PurchaseInput): State {
  const s = clone(state);
  const purchase = s.purchases.find((x) => x.id === purchaseId);
  if (!purchase || purchase.status !== 'active') {
    throw new Error('Only an active purchase can be edited');
  }
  const phone = normalizePartyPhone(input.supplierPhone || '');
  if (!phone) throw new Error('Enter the supplier mobile number (10 digits)');
  if (input.items.length === 0) throw new Error('Add at least one item');

  const wasOnBill = new Set(purchase.items.map((i) => i.productId));
  const items: PurchaseItem[] = input.items.map((it) => {
    const product = s.products.find((x) => x.id === it.productId);
    if (!product) throw new Error('One of the selected products no longer exists');
    if (product.archived && !wasOnBill.has(product.id)) {
      throw new Error(`${productDisplayName(product)} is archived and cannot be purchased`);
    }
    const { qty, rate } = validateItemNumbers(product, it.qty, it.rate);
    return {
      productId: product.id, productName: productBillLabel(product), qty,
      rate, amount: round2(qty * rate),
    };
  });
  const subtotal = round2(items.reduce((a, i) => a + i.amount, 0));
  const { discount, total, paid, paymentMode } = validateBillMoney(
    subtotal, input.discount, input.paid, input.paymentMode,
  );
  const laterPayments = s.payments
    .filter((x) => x.billId === purchase.id)
    .reduce((a, x) => a + x.amount, 0);
  if (paid + laterPayments > total) {
    throw new Error(
      `Already paid ${fmtMoney(round2(paid + laterPayments))} on this purchase. New total cannot be less than that.`,
    );
  }

  const oldQty = new Map<string, number>();
  for (const it of purchase.items) {
    oldQty.set(it.productId, round2((oldQty.get(it.productId) || 0) + it.qty));
  }
  const newQty = new Map<string, number>();
  for (const it of items) {
    newQty.set(it.productId, round2((newQty.get(it.productId) || 0) + it.qty));
  }
  const affected = new Set([...oldQty.keys(), ...newQty.keys()]);
  for (const productId of affected) {
    const product = s.products.find((x) => x.id === productId);
    if (!product) continue;
    const finalStock = round2(product.stock - (oldQty.get(productId) || 0) + (newQty.get(productId) || 0));
    if (finalStock < 0) {
      throw new Error(
        `Cannot save: ${product.name} stock would go below 0. Some purchased stock is already sold.`,
      );
    }
  }

  let supplier = s.suppliers.find((x) => normalizePartyPhone(x.phone) === phone);
  if (!supplier) {
    supplier = {
      id: uid('sup'),
      name: input.supplierName.trim() || phone,
      phone, address: '',
    };
    s.suppliers.push(supplier);
  } else if (input.supplierName.trim() && supplier.name === supplier.phone) {
    supplier.name = input.supplierName.trim();
  }

  Object.assign(purchase, {
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: validDateOrToday(input.date, purchase.date),
    billNo: String(input.billNo || '').trim() || purchase.billNo,
    items, subtotal, discount, total, paid,
    paymentMode,
    editedAt: todayStr(),
  });

  for (const productId of affected) {
    const product = s.products.find((x) => x.id === productId);
    if (!product) continue;
    const delta = round2((newQty.get(productId) || 0) - (oldQty.get(productId) || 0));
    product.stock = round2(product.stock + delta);
    if (delta !== 0) {
      addMovement(s, product, todayStr(), 'adjustment', delta, null,
        `Purchase edited ${purchase.billNo}`);
    }
    product.avgCost = recomputeAvg(s, product);
  }
  return s;
}

export function updateParty(
  state: State,
  type: 'supplier' | 'customer',
  id: string,
  input: Partial<Omit<Party, 'id'>>,
): State {
  const s = clone(state);
  const list = type === 'supplier' ? s.suppliers : s.customers;
  const party = list.find((x) => x.id === id);
  if (!party) throw new Error('Party not found');
  const phone = normalizePartyPhone(input.phone || '');
  if (!phone) throw new Error(`Enter the ${type} mobile number (10 digits)`);
  if (list.some((x) => x.id !== id && normalizePartyPhone(x.phone) === phone)) {
    throw new Error(`Another ${type} already has this mobile number`);
  }
  party.name = String(input.name ?? party.name ?? '').trim() || phone;
  party.phone = phone;
  party.address = String(input.address ?? party.address ?? '');
  // Keep bill snapshots in sync with the corrected identity.
  if (type === 'customer') {
    for (const sale of s.sales) {
      if (sale.customerId === id) {
        sale.customerName = party.name;
        sale.customerPhone = phone;
      }
    }
    for (const est of s.estimates || []) {
      if (est.customerId === id) {
        est.customerName = party.name;
        est.customerPhone = phone;
      }
    }
    for (const ret of s.salesReturns || []) {
      if (ret.customerId === id) {
        ret.customerName = party.name;
        ret.customerPhone = phone;
      }
    }
  } else {
    for (const pur of s.purchases) {
      if (pur.supplierId === id) pur.supplierName = party.name;
    }
  }
  for (const pay of s.payments) {
    if (pay.partyType === type && pay.partyId === id) pay.partyName = party.name;
  }
  return s;
}

export function deleteParty(state: State, type: 'supplier' | 'customer', id: string): State {
  const s = clone(state);
  const list = type === 'supplier' ? s.suppliers : s.customers;
  if (!list.some((x) => x.id === id)) throw new Error('Party not found');
  const bills = type === 'supplier'
    ? s.purchases.filter((x) => x.supplierId === id && x.status === 'active')
    : s.sales.filter((x) => x.customerId === id && x.status === 'active');
  const estimates = type === 'customer'
    ? (s.estimates || []).filter((e) => e.customerId === id)
    : [];
  const returns = type === 'customer'
    ? activeSalesReturns(s).filter((r) => r.customerId === id)
    : [];
  if (returns.length > 0) {
    throw new Error(
      `Cannot delete: this customer has ${returns.length} sales return${returns.length === 1 ? '' : 's'} in history. Keep the record so dues and advance stay correct.`,
    );
  }
  if (bills.length > 0 || estimates.length > 0) {
    throw new Error(
      `Cannot delete: this ${type} has ${bills.length} active bill${bills.length === 1 ? '' : 's'}` +
      `${estimates.length ? ` and ${estimates.length} estimate${estimates.length === 1 ? '' : 's'}` : ''}` +
      ' in history. Keep the record so dues and history stay correct.',
    );
  }
  // Payments attached only to deleted/void bills stay as historical
  // collection records; they no longer trap the party forever.
  if (type === 'supplier') s.suppliers = s.suppliers.filter((x) => x.id !== id);
  else s.customers = s.customers.filter((x) => x.id !== id);
  return s;
}

export function renameCategory(state: State, oldName: string, newName: string): State {
  const s = clone(state);
  const clean = newName.trim();
  if (!clean) throw new Error('Category name is required');
  if (allCategories(s).some(
    (c) => c.toLowerCase() === clean.toLowerCase() && c.toLowerCase() !== oldName.toLowerCase(),
  )) {
    throw new Error('A category with this name already exists');
  }
  for (const product of s.products) {
    if (product.category.toLowerCase() === oldName.toLowerCase()) {
      product.category = clean;
    }
  }
  s.categories = allCategories(s).map(
    (c) => (c.toLowerCase() === oldName.toLowerCase() ? clean : c),
  );
  if (!s.categories.some((c) => c.toLowerCase() === clean.toLowerCase())) {
    s.categories.push(clean);
  }
  return s;
}

/**
 * Delete a category. If products use it, moveTo is required: every product
 * (including archived, so history stays consistent) moves to that category
 * first, then the category is removed — never silently orphaned.
 */
export function deleteCategory(state: State, name: string, moveTo?: string): State {
  const s = clone(state);
  const categories = allCategories(s);
  if (categories.length <= 1) {
    throw new Error('Keep at least one category — products need a category.');
  }
  const usedBy = s.products.filter(
    (x) => x.category.toLowerCase() === name.toLowerCase(),
  ).length;
  const target = (moveTo || '').trim();
  if (usedBy > 0) {
    if (!target) {
      throw new Error(
        `Cannot delete: ${usedBy} product${usedBy === 1 ? '' : 's'} use this category. Choose another category to move them to.`,
      );
    }
    if (target.toLowerCase() === name.toLowerCase()) {
      throw new Error('Choose a different category to move the products to.');
    }
    const existing = categories.find((c) => c.toLowerCase() === target.toLowerCase());
    if (!existing) throw new Error('That category does not exist. Choose one from the list.');
    for (const product of s.products) {
      if (product.category.toLowerCase() === name.toLowerCase()) {
        product.category = existing;
      }
    }
  }
  s.categories = categories.filter(
    (c) => c.toLowerCase() !== name.toLowerCase(),
  );
  return s;
}

export function updatePayment(
  state: State,
  paymentId: string,
  patch: Partial<{ amount: number; date: string; mode: string }>,
): State {
  const s = clone(state);
  const payment = s.payments.find((x) => x.id === paymentId);
  if (!payment) throw new Error('Payment not found');
  if (payment.mode === 'Sales Return' || payment.mode === 'Customer Advance') {
    throw new Error('This is a sales-return adjustment, not a cash payment. Edit the sales return instead.');
  }
  const amount = assertPositive(patch.amount ?? payment.amount, 'Payment amount');
  const mode = String(patch.mode ?? payment.mode ?? '').trim();
  if (!PAYMENT_MODES.includes(mode) || mode === 'Credit') {
    throw new Error('Choose how the payment was received/paid (Cash, UPI, Card or Bank Transfer)');
  }
  const bill = payment.partyType === 'supplier'
    ? s.purchases.find((x) => x.id === payment.billId)
    : s.sales.find((x) => x.id === payment.billId);
  if (!bill || bill.status !== 'active') {
    throw new Error('This payment belongs to a deleted/void bill and cannot be edited. Delete the payment instead if it was entered by mistake.');
  }
  const otherPayments = s.payments
    .filter((x) => x.billId === bill.id && x.id !== paymentId)
    .reduce((a, x) => a + x.amount, 0);
  const maxAllowed = round2(bill.total - bill.paid - otherPayments);
  if (amount > maxAllowed) {
    throw new Error(`Amount is more than the due on this bill (${fmtMoney(maxAllowed)})`);
  }
  payment.amount = amount;
  payment.date = validDateOrToday(patch.date, payment.date);
  payment.mode = mode;
  return s;
}

export function deletePayment(state: State, paymentId: string): State {
  const s = clone(state);
  const payment = s.payments.find((x) => x.id === paymentId);
  if (!payment) {
    throw new Error('Payment not found');
  }
  if (payment.mode === 'Sales Return' || payment.mode === 'Customer Advance') {
    throw new Error('This is a sales-return adjustment, not a cash payment. Delete the sales return instead.');
  }
  s.payments = s.payments.filter((x) => x.id !== paymentId);
  return s;
}

export function renameUser(state: State, userId: string, name: string): State {
  const s = clone(state);
  const user = s.users.find((x) => x.id === userId);
  if (!user) throw new Error('User not found');
  if (!name.trim()) throw new Error('Name is required');
  user.name = name.trim();
  return s;
}

// ---------- product code search + CSV import ----------

/**
 * Search products the way the counter works: they know plain numeric
 * codes by heart, so an exact code match ranks first, then codes
 * starting with the query, then partial code, then name/brand.
 */
export function searchProducts(products: Product[], query: string, limit = 8): Product[] {
  const q = query.trim().toLowerCase();
  const active = products.filter((x) => !x.archived);
  if (!q) return active.slice(0, limit);
  const score = (x: Product): number => {
    const code = x.code.trim().toLowerCase();
    if (code && code === q) return 0;
    if (code && code.startsWith(q)) return 1;
    if (code && code.includes(q)) return 2;
    if (x.name.toLowerCase().startsWith(q)) return 3;
    if (x.name.toLowerCase().includes(q)) return 4;
    if (x.brand.toLowerCase().includes(q)) return 5;
    if (x.category.toLowerCase().includes(q)) return 6;
    return 99;
  };
  return active
    .map((x) => ({ x, s: score(x) }))
    .filter((r) => r.s < 99)
    .sort((a, b) => a.s - b.s || a.x.code.localeCompare(b.x.code, undefined, { numeric: true }) || a.x.name.localeCompare(b.x.name))
    .slice(0, limit)
    .map((r) => r.x);
}

export interface ImportRow {
  rowNumber: number;
  name: string;
  code: string;
  category: string;
  brand: string;
  unit: string;
  sellingPrice: number;
  openingStock: number;
  openingCost: number;
  error?: string;
}

export const IMPORT_TEMPLATE =
  'name,code,category,brand,unit,selling price,opening stock,opening cost\n' +
  'Wall Paint 10L,101,Asian paints,Asian Paints,pcs,2650,12,2100\n' +
  'CPVC Pipe 1 inch,104,F cpvc,Supreme,pcs,340,60,255\n';

/** Proper CSV rows: quoted commas, doubled quotes, CRLF and quoted newlines. */
function parseCsvRows(text: string): { cells: string[]; rowNumber: number }[] {
  const rows: { cells: string[]; rowNumber: number }[] = [];
  let cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  let line = 1;
  let rowStart = 1;
  const src = text.replace(/^\uFEFF/, '');
  const finishRow = () => {
    cells.push(cur.trim());
    cur = '';
    if (cells.some((c) => c.trim())) rows.push({ cells, rowNumber: rowStart });
    cells = [];
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else {
        cur += ch;
        if (ch === '\n') line++;
      }
    } else if (ch === '"' && cur.trim() === '') {
      inQuotes = true;
      cur = '';
    } else if (ch === ',') {
      cells.push(cur.trim());
      cur = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      finishRow();
      line++;
      rowStart = line;
    } else cur += ch;
  }
  if (cur || cells.length) finishRow();
  return rows;
}

const HEADER_ALIASES: Record<string, string> = {
  name: 'name', 'product name': 'name', product: 'name',
  code: 'code', 'product code': 'code', sku: 'code', 'item code': 'code',
  category: 'category', brand: 'brand', unit: 'unit',
  'selling price': 'sellingPrice', 'sale price': 'sellingPrice', price: 'sellingPrice', mrp: 'sellingPrice',
  'opening stock': 'openingStock', stock: 'openingStock', qty: 'openingStock', quantity: 'openingStock',
  'opening cost': 'openingCost', 'cost price': 'openingCost', 'purchase price': 'openingCost', cost: 'openingCost',
  // Legacy column in old sheets: recognised so the file still imports,
  // value ignored (shop-wide Settings threshold applies to every product).
  'low stock alert': 'lowStockQty', 'low stock': 'lowStockQty', 'alert qty': 'lowStockQty',
};

const UNIT_ALIASES: Record<string, string> = {
  nos: 'pcs', no: 'pcs', pcs: 'pcs', pc: 'pcs', pieces: 'pcs', piece: 'pcs',
  kg: 'kg', kgs: 'kg', kilogram: 'kg', kilograms: 'kg',
  bag: 'bag', bags: 'bag', box: 'box', boxes: 'box',
  litre: 'litre', litres: 'litre', liter: 'litre', liters: 'litre', ltr: 'litre',
  metre: 'metre', metres: 'metre', meter: 'metre', meters: 'metre', mtr: 'metre',
  set: 'set', sets: 'set', pair: 'pair', pairs: 'pair',
};

/** Parse product CSV. Bad rows come back with `error` set, never thrown away silently. */
export function parseProductCsv(text: string): ImportRow[] {
  const parsedRows = parseCsvRows(text || '');
  if (parsedRows.length === 0) return [];
  const headers = parsedRows[0].cells.map(
    (h) => HEADER_ALIASES[h.toLowerCase().trim()] || '',
  );
  // A header row is any first row naming known columns — the name
  // column itself is optional, like every other product detail.
  const hasHeader = headers.some(Boolean);
  const dataRows = hasHeader ? parsedRows.slice(1) : parsedRows;
  const col = (cells: string[], key: string, fallbackIdx: number) => {
    const idx = hasHeader ? headers.indexOf(key) : fallbackIdx;
    return idx >= 0 ? (cells[idx] || '') : '';
  };
  const toNum = (v: string) => {
    const clean = String(v).trim().replace(/^₹\s*/, '').replace(/,/g, '');
    if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(clean)) return NaN;
    const n = Number(clean);
    return Number.isFinite(n) ? n : NaN;
  };
  const seenCodes = new Map<string, number>();
  return dataRows.map(({ cells, rowNumber }) => {
    const rawUnit = col(cells, 'unit', 4).trim();
    const row: ImportRow = {
      rowNumber,
      name: col(cells, 'name', 0).trim(),
      code: col(cells, 'code', 1).trim(),
      category: col(cells, 'category', 2).trim(),
      brand: col(cells, 'brand', 3).trim(),
      unit: UNIT_ALIASES[rawUnit.toLowerCase()] || rawUnit || 'pcs',
      sellingPrice: toNum(col(cells, 'sellingPrice', 5) || '0'),
      openingStock: toNum(col(cells, 'openingStock', 6) || '0'),
      openingCost: toNum(col(cells, 'openingCost', 7) || '0'),
    };
    const extraCells = hasHeader
      ? cells.slice(headers.length).some((c) => c.trim())
      : cells.length > 9 && cells.slice(9).some((c) => c.trim()); // 9th col = legacy alert, ignored
    // No column is compulsory: blank name/code/category/price import
    // as blank (dash on the card) and can be filled later. Only
    // unreadable or negative numbers are row errors.
    if (extraCells) {
      row.error = 'Extra columns in this row — check commas/quotes in the sheet';
    } else if (!(row.sellingPrice >= 0)) {
      row.error = 'Selling price cannot be negative or blank text';
    } else if ([row.openingStock, row.openingCost].some((n) => !(n >= 0))) {
      row.error = 'Stock / cost cannot be negative or blank text';
    }
    const codeKey = row.code.toLowerCase();
    if (!row.error && codeKey) {
      const firstRow = seenCodes.get(codeKey);
      if (firstRow) {
        row.error = `Code ${row.code} appears twice in this file (first on row ${firstRow})`;
      } else {
        seenCodes.set(codeKey, rowNumber);
      }
    }
    return row;
  });
}

export interface ImportSummary {
  added: number;
  updated: number;
  skipped: number;
  errors: { rowNumber: number; name: string; error: string }[];
}

/**
 * Import products (demo/local logic; backend uses the import_products RPC
 * with the same rules). Duplicate = same code (case-insensitive).
 * mode 'skip': existing codes are skipped. mode 'update': product details
 * are overwritten and current stock is set to the sheet quantity through
 * an adjustment movement, preserving the original opening-stock baseline
 * so stock = opening + purchases - sales +/- adjustments always holds.
 */
export function importProducts(
  state: State,
  rows: ImportRow[],
  mode: 'skip' | 'update',
): { state: State; summary: ImportSummary } {
  let s = clone(state);
  const summary: ImportSummary = { added: 0, updated: 0, skipped: 0, errors: [] };
  const seenCodes = new Set<string>();
  for (const row of rows) {
    try {
      if (row.error) {
        summary.errors.push({ rowNumber: row.rowNumber, name: row.name, error: row.error });
        continue;
      }
      // Re-validate even if rows came from somewhere other than the
      // parser. Blank details are fine; negative numbers are not.
      assertNonNegative(row.sellingPrice, 'Selling price');
      assertNonNegative(row.openingStock, 'Opening stock');
      assertNonNegative(row.openingCost, 'Opening cost');

      const codeKey = String(row.code || '').trim().toLowerCase();
      if (codeKey && seenCodes.has(codeKey)) {
        summary.errors.push({
          rowNumber: row.rowNumber, name: row.name,
          error: `Code ${row.code} appears twice in this file`,
        });
        continue;
      }
      if (codeKey) seenCodes.add(codeKey);
      // Owner CSV catalogue import is the one bulk path that may create
      // categories named in the sheet (Add Product cannot). The import
      // screen and the import_products RPC are owner-only. A blank
      // category stays blank — dash on the card, fill later.
      if (String(row.category || '').trim()) {
        s = addCategory(s, String(row.category).trim());
      }
      const existing = codeKey
        ? s.products.find((x) => x.code.trim().toLowerCase() === codeKey)
        : undefined;
      if (existing && mode === 'skip') {
        summary.skipped++;
        continue;
      }
      if (existing && mode === 'update') {
        const delta = round2(row.openingStock - existing.stock);
        // Blank cells in an update sheet never wipe details already
        // known — they only fill/overwrite what the sheet provides.
        s = updateProduct(s, existing.id, {
          name: row.name.trim() || existing.name,
          category: row.category.trim() || existing.category,
          brand: row.brand.trim() || existing.brand,
          unit: row.unit.trim() || existing.unit,
          sellingPrice: row.sellingPrice > 0 ? row.sellingPrice : existing.sellingPrice,
          avgCost: row.openingCost > 0 ? row.openingCost : existing.avgCost,
          stock: row.openingStock, archived: false,
        }, { allowStockFields: true });
        if (delta !== 0) {
          const prod = s.products.find((x) => x.id === existing.id)!;
          addMovement(s, prod, todayStr(), 'adjustment', delta, row.openingCost || null,
            'CSV import', 'Stock set from import sheet');
        }
        summary.updated++;
        continue;
      }
      s = addProduct(s, {
        name: row.name, code: row.code, category: row.category, brand: row.brand,
        unit: row.unit, sellingPrice: row.sellingPrice,
        openingStock: row.openingStock, openingCost: row.openingCost,
      });
      summary.added++;
    } catch (e) {
      summary.errors.push({
        rowNumber: row.rowNumber,
        name: row.name,
        error: e instanceof Error ? e.message : 'Could not import this row',
      });
    }
  }
  return { state: s, summary };
}

// ---------- persistence ----------

const STATE_KEY = 'hardware-store-system-v1';
const SESSION_KEY = 'hardware-store-session-v1';
const CORRUPT_STATE_KEY = 'hardware-store-system-corrupt-backup-v1';
let lastLoadIssue = '';

export function consumeLoadIssue(): string {
  const issue = lastLoadIssue;
  lastLoadIssue = '';
  return issue;
}

export function loadState(): State {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as State;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.products)) {
        return normalizeState(parsed);
      }
      throw new Error('Saved data shape is invalid');
    }
  } catch {
    // Never silently destroy the only copy: preserve the unreadable data
    // under a separate key before starting from the demo seed.
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (raw) localStorage.setItem(CORRUPT_STATE_KEY, raw);
    } catch { /* ignore */ }
    lastLoadIssue = 'Saved data on this device could not be read, so demo data was loaded. The unreadable copy was preserved on this device; restore from a backup if needed.';
  }
  const seeded = seedState();
  saveState(seeded);
  return seeded;
}

export function saveState(state: State): boolean {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function loadSession(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

export function saveSession(userId: string | null) {
  try {
    if (userId) localStorage.setItem(SESSION_KEY, userId);
    else localStorage.removeItem(SESSION_KEY);
  } catch { /* ignore */ }
}
