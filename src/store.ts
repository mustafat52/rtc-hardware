// Core data model + business logic for the hardware store system.
// Pure functions over a single state object so they can be unit-tested.
// Current build persists state in localStorage (per device). See
// supabase/schema.sql + README for the multi-device production phase.

export type Role = 'owner' | 'employee';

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
  lowStockQty: number;
  archived: boolean;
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
  status: 'active' | 'void';
  createdBy: string;
}

export interface SaleItem {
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
  status: 'active' | 'void';
  createdBy: string;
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
}

export interface Movement {
  id: string;
  productId: string;
  date: string;
  type: 'opening' | 'purchase' | 'sale' | 'adjustment' | 'void-purchase' | 'void-sale';
  qty: number; // signed
  rate: number | null;
  ref: string;
  note: string;
  balanceAfter: number;
}

export type ReceiptSize = 'a4' | '80mm' | '58mm';

export interface Settings {
  shopName: string;
  phone: string;
  address: string;
  gstin: string;
  invoicePrefix: string;
  defaultLowStock: number;
  nextBillSeq: number;
  // Added in polish pass — optional so first-draft saved data still loads.
  receiptSize?: ReceiptSize;
  lastBackupAt?: string | null;
  setupDismissed?: boolean;
  backupNudgeDismissedUntil?: string | null;
}

export interface State {
  version: number;
  users: User[];
  products: Product[];
  suppliers: Party[];
  customers: Party[];
  purchases: Purchase[];
  sales: Sale[];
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

/** Demo-grade password hash (cyrb53, salted). Not a substitute for server auth. */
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
  if (!iso) return '-';
  const d = new Date(iso + 'T00:00:00');
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function fmtMoney(n: number): string {
  const abs = Math.abs(n);
  // Whole rupees for larger amounts; paise only shown on small amounts.
  const decimals = abs >= 1000 || abs % 1 === 0 ? 0 : 2;
  const s = abs.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${n < 0 ? '-' : ''}₹${s}`;
}

export const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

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
  lowStockQty: number;
}

export function addProduct(state: State, input: ProductInput): State {
  const s = clone(state);
  const product: Product = {
    id: uid('prod'),
    ...input,
    stock: input.openingStock,
    avgCost: input.openingStock > 0 ? input.openingCost : 0,
    archived: false,
  };
  s.products.push(product);
  if (input.openingStock !== 0) {
    addMovement(s, product, todayStr(), 'opening', input.openingStock, input.openingCost, 'Opening stock');
  }
  return s;
}

export function updateProduct(state: State, id: string, patch: Partial<Product>): State {
  const s = clone(state);
  const p = s.products.find((x) => x.id === id);
  if (p) Object.assign(p, patch);
  return s;
}

/** Archive (never hard-delete) so purchase/sale history stays intact. */
export function archiveProduct(state: State, id: string): State {
  return updateProduct(state, id, { archived: true });
}

export function adjustStock(state: State, productId: string, delta: number, reason: string): State {
  const s = clone(state);
  const p = s.products.find((x) => x.id === productId);
  if (!p) throw new Error('Product not found');
  if (p.stock + delta < 0) throw new Error(`Stock cannot go below 0 (current stock ${p.stock})`);
  p.stock = round2(p.stock + delta);
  addMovement(s, p, todayStr(), 'adjustment', delta, null, 'Stock adjustment', reason);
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
  const name = input.supplierName.trim();
  if (!name) throw new Error('Supplier name is required');
  if (input.items.length === 0) throw new Error('Add at least one item');

  let supplier = s.suppliers.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!supplier) {
    supplier = { id: uid('sup'), name, phone: input.supplierPhone || '', address: '' };
    s.suppliers.push(supplier);
  }

  const items: PurchaseItem[] = input.items.map((it) => {
    const product = s.products.find((p) => p.id === it.productId);
    if (!product) throw new Error('One of the selected products no longer exists');
    if (!(it.qty > 0)) throw new Error(`Qty must be more than 0 for ${product.name}`);
    if (it.rate < 0) throw new Error(`Rate cannot be negative for ${product.name}`);
    return {
      productId: product.id,
      productName: product.name,
      qty: it.qty,
      rate: it.rate,
      amount: round2(it.qty * it.rate),
    };
  });

  const subtotal = round2(items.reduce((a, i) => a + i.amount, 0));
  const discount = Math.min(Math.max(input.discount || 0, 0), subtotal);
  const total = round2(subtotal - discount);
  const paid = Math.min(Math.max(input.paid || 0, 0), total);

  const purchase: Purchase = {
    id: uid('pur'),
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: input.date || todayStr(),
    billNo: input.billNo.trim() || '-',
    items,
    subtotal,
    discount,
    total,
    paid,
    paymentMode: input.paymentMode,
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
  if (!purchase || purchase.status === 'void') throw new Error('Purchase not found or already void');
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
  if (input.items.length === 0) throw new Error('Add at least one item');

  // Merge duplicate product rows before checking stock.
  const merged = new Map<string, { productId: string; qty: number; rate: number }>();
  for (const it of input.items) {
    const prev = merged.get(it.productId);
    if (prev) prev.qty = round2(prev.qty + it.qty);
    else merged.set(it.productId, { ...it });
  }

  const items: SaleItem[] = [...merged.values()].map((it) => {
    const product = s.products.find((p) => p.id === it.productId);
    if (!product) throw new Error('One of the selected products no longer exists');
    if (!(it.qty > 0)) throw new Error(`Qty must be more than 0 for ${product.name}`);
    if (it.qty > product.stock) {
      throw new Error(`Only ${product.stock} ${product.unit} of ${product.name} in stock. Reduce qty.`);
    }
    if (it.rate < 0) throw new Error(`Rate cannot be negative for ${product.name}`);
    return {
      productId: product.id,
      productName: product.name,
      qty: it.qty,
      rate: it.rate,
      amount: round2(it.qty * it.rate),
      avgCost: product.avgCost,
    };
  });

  const subtotal = round2(items.reduce((a, i) => a + i.amount, 0));
  const discount = Math.min(Math.max(input.discount || 0, 0), subtotal);
  const total = round2(subtotal - discount);
  const paid = Math.min(Math.max(input.paid || 0, 0), total);

  const custName = input.customerName.trim() || 'Walk-in customer';
  let customerId: string | null = null;
  if (input.customerName.trim()) {
    let customer = s.customers.find(
      (c) =>
        c.name.toLowerCase() === custName.toLowerCase() &&
        (!input.customerPhone || !c.phone || c.phone === input.customerPhone),
    );
    if (!customer) {
      customer = { id: uid('cus'), name: custName, phone: input.customerPhone || '', address: '' };
      s.customers.push(customer);
    } else if (input.customerPhone && !customer.phone) {
      customer.phone = input.customerPhone;
    }
    customerId = customer.id;
  }

  const billNo = `${s.settings.invoicePrefix}${String(s.settings.nextBillSeq).padStart(4, '0')}`;
  s.settings.nextBillSeq += 1;

  const sale: Sale = {
    id: uid('sale'),
    billNo,
    customerId,
    customerName: custName,
    customerPhone: input.customerPhone || '',
    date: input.date || todayStr(),
    items,
    subtotal,
    discount,
    total,
    paid,
    paymentMode: input.paymentMode,
    status: 'active',
    createdBy: input.createdBy,
  };

  for (const it of items) {
    const product = s.products.find((p) => p.id === it.productId)!;
    product.stock = round2(product.stock - it.qty);
    addMovement(s, product, sale.date, 'sale', -it.qty, it.rate, `Sale ${sale.billNo}`);
  }
  s.sales.push(sale);
  return { state: s, sale };
}

export function voidSale(state: State, saleId: string): State {
  const s = clone(state);
  const sale = s.sales.find((x) => x.id === saleId);
  if (!sale || sale.status === 'void') throw new Error('Sale not found or already void');
  sale.status = 'void';
  for (const it of sale.items) {
    const product = s.products.find((p) => p.id === it.productId);
    if (!product) continue;
    product.stock = round2(product.stock + it.qty);
    addMovement(s, product, todayStr(), 'void-sale', it.qty, it.rate, `Void sale ${sale.billNo}`);
  }
  return s;
}

// ---------- expenses / parties / payments ----------

export function addExpense(state: State, input: Omit<Expense, 'id'>): State {
  const s = clone(state);
  if (!(input.amount > 0)) throw new Error('Expense amount must be more than 0');
  s.expenses.push({ ...input, id: uid('exp') });
  return s;
}

export function updateExpense(state: State, id: string, patch: Partial<Expense>): State {
  const s = clone(state);
  const e = s.expenses.find((x) => x.id === id);
  if (e) Object.assign(e, patch);
  return s;
}

export function deleteExpense(state: State, id: string): State {
  const s = clone(state);
  s.expenses = s.expenses.filter((x) => x.id !== id);
  return s;
}

export function addParty(state: State, type: 'supplier' | 'customer', input: Omit<Party, 'id'>): State {
  const s = clone(state);
  const list = type === 'supplier' ? s.suppliers : s.customers;
  if (list.some((p) => p.name.toLowerCase() === input.name.trim().toLowerCase())) {
    throw new Error('A party with this name already exists');
  }
  list.push({ ...input, name: input.name.trim(), id: uid(type === 'supplier' ? 'sup' : 'cus') });
  return s;
}

/** Due left on one bill after its initial paid amount + later payments. */
export function billDue(state: State, bill: Purchase | Sale): number {
  if (bill.status === 'void') return 0;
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
  if (!(input.amount > 0)) throw new Error('Payment amount must be more than 0');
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
  const totalDue = targets.reduce((a, b) => a + billDue(s, b), 0);
  if (totalDue <= 0) throw new Error('No due amount pending for this party');
  if (input.amount > totalDue) throw new Error(`Amount is more than total due (${fmtMoney(totalDue)})`);

  let remaining = input.amount;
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
      date: input.date || todayStr(),
      amount: alloc,
      mode: input.mode,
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
}

export function partySummaries(state: State, type: 'supplier' | 'customer'): PartySummary[] {
  const parties = type === 'supplier' ? state.suppliers : state.customers;
  return parties
    .map((party) => {
      const bills: (Purchase | Sale)[] = (
        type === 'supplier'
          ? state.purchases.filter((p) => p.supplierId === party.id)
          : state.sales.filter((x) => x.customerId === party.id)
      ).filter((b) => b.status === 'active');
      const totalBilled = round2(bills.reduce((a, b) => a + b.total, 0));
      const due = round2(bills.reduce((a, b) => a + billDue(state, b), 0));
      return { party, totalBilled, totalPaid: round2(totalBilled - due), due, billCount: bills.length };
    })
    .sort((a, b) => b.due - a.due || a.party.name.localeCompare(b.party.name));
}

// ---------- reports ----------

export interface ProfitLoss {
  salesTotal: number;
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

  const salesTotal = round2(sales.reduce((a, x) => a + x.total, 0));
  let cogs = 0;
  const byProduct = new Map<string, { name: string; qty: number; sales: number; profit: number }>();
  const byCategory = new Map<string, number>();
  const catOf = new Map(state.products.map((p) => [p.id, p.category]));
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
  cogs = round2(cogs);
  const grossProfit = round2(salesTotal - cogs);
  const expensesTotal = round2(expenses.reduce((a, e) => a + e.amount, 0));

  return {
    salesTotal,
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

// ---------- seed / empty state ----------

function baseUsers(): User[] {
  return [
    { id: 'user-owner', name: 'Shop Owner', username: 'owner', passwordHash: hashPassword('owner123'), role: 'owner', active: true },
    { id: 'user-employee', name: 'Counter Staff', username: 'employee', passwordHash: hashPassword('employee123'), role: 'employee', active: true },
  ];
}

function baseSettings(): Settings {
  return {
    shopName: 'Shree Hardware Store',
    phone: '98765 43210',
    address: 'Shop No. 12, Main Market Road',
    gstin: '',
    invoicePrefix: 'INV-',
    defaultLowStock: 10,
    nextBillSeq: 1,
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
    products: [],
    suppliers: [],
    customers: [],
    purchases: [],
    sales: [],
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
    { key: 'cement', name: 'Cement 50kg Bag', code: 'CEM-50', category: 'Cement & Sand', brand: 'UltraTech', unit: 'bag', sellingPrice: 420, openingStock: 40, openingCost: 350, lowStockQty: 30 },
    { key: 'tmt', name: 'TMT Steel Rod 12mm', code: 'STL-12', category: 'Steel', brand: 'Tata Tiscon', unit: 'kg', sellingPrice: 78, openingStock: 500, openingCost: 64, lowStockQty: 200 },
    { key: 'paint', name: 'Wall Paint 10L', code: 'PNT-10', category: 'Paint', brand: 'Asian Paints', unit: 'pcs', sellingPrice: 2650, openingStock: 12, openingCost: 2100, lowStockQty: 6 },
    { key: 'pvc', name: 'PVC Pipe 1 inch (3m)', code: 'PVC-1', category: 'Plumbing', brand: 'Supreme', unit: 'pcs', sellingPrice: 340, openingStock: 60, openingCost: 255, lowStockQty: 20 },
    { key: 'drill', name: 'Drill Machine 13mm', code: 'TLS-DRL', category: 'Tools', brand: 'Bosch', unit: 'pcs', sellingPrice: 3450, openingStock: 6, openingCost: 2750, lowStockQty: 6 },
    { key: 'screws', name: 'Screws Box (100 pcs)', code: 'SCR-100', category: 'Fittings', brand: 'Generic', unit: 'box', sellingPrice: 180, openingStock: 80, openingCost: 110, lowStockQty: 25 },
    { key: 'ply', name: 'Plywood Sheet 8x4 ft', code: 'PLY-84', category: 'Wood', brand: 'Century', unit: 'pcs', sellingPrice: 2850, openingStock: 15, openingCost: 2300, lowStockQty: 8 },
    { key: 'tap', name: 'Tap / Faucet', code: 'PLB-TAP', category: 'Plumbing', brand: 'Jaquar', unit: 'pcs', sellingPrice: 850, openingStock: 25, openingCost: 590, lowStockQty: 10 },
    { key: 'wire', name: 'Copper Wire Coil 90m', code: 'ELC-W90', category: 'Electrical', brand: 'Polycab', unit: 'pcs', sellingPrice: 1850, openingStock: 18, openingCost: 1420, lowStockQty: 8 },
    { key: 'hammer', name: 'Claw Hammer', code: 'TLS-HMR', category: 'Tools', brand: 'Taparia', unit: 'pcs', sellingPrice: 420, openingStock: 20, openingCost: 290, lowStockQty: 8 },
    { key: 'tiles', name: 'Floor Tiles Box', code: 'TIL-BX', category: 'Tiles', brand: 'Kajaria', unit: 'box', sellingPrice: 950, openingStock: 45, openingCost: 720, lowStockQty: 15 },
    { key: 'putty', name: 'Wall Putty 20kg', code: 'PUT-20', category: 'Paint', brand: 'Birla', unit: 'bag', sellingPrice: 780, openingStock: 30, openingCost: 610, lowStockQty: 12 },
    { key: 'valve', name: 'Angle Valve', code: 'PLB-AV', category: 'Plumbing', brand: 'Jaquar', unit: 'pcs', sellingPrice: 380, openingStock: 35, openingCost: 250, lowStockQty: 12 },
    { key: 'bulb', name: 'LED Bulb 9W', code: 'ELC-LED9', category: 'Electrical', brand: 'Philips', unit: 'pcs', sellingPrice: 140, openingStock: 120, openingCost: 85, lowStockQty: 40 },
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
    s = addPurchase(s, {
      supplierName,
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
  sell(17, '', '', [['bulb', 10, 140], ['screws', 2, 180]], 1);
  sell(15, 'Sunita Devi', '99301 44556', [['paint', 2, 2650], ['putty', 3, 780]], 0.5);
  sell(13, 'Imran Sheikh', '98195 77889', [['pvc', 25, 340], ['tap', 4, 850], ['valve', 6, 380]], 1, 'UPI');
  sell(11, 'Ramesh Contractor', '98200 11223', [['ply', 6, 2850], ['screws', 5, 180]], 0.6);
  sell(9, '', '', [['hammer', 2, 420], ['drill', 1, 3450]], 1, 'Card');
  sell(7, 'Kiran Patil', '97690 22334', [['tiles', 18, 950], ['cement', 20, 420]], 0.5);
  sell(6, '', '', [['wire', 3, 1850], ['bulb', 24, 140]], 1, 'UPI');
  sell(5, 'Sunita Devi', '99301 44556', [['paint', 3, 2600], ['putty', 5, 780]], 1, 'UPI', 200);
  sell(4, 'Imran Sheikh', '98195 77889', [['pvc', 30, 335], ['valve', 10, 380]], 0.7);
  sell(3, '', '', [['cement', 15, 420], ['screws', 4, 180], ['hammer', 1, 420]], 1);
  sell(2, 'Ramesh Contractor', '98200 11223', [['tmt', 350, 77], ['cement', 40, 418]], 0.5, 'Bank Transfer');
  sell(2, 'Ramesh Contractor', '98200 11223', [['ply', 14, 2820], ['drill', 5, 3400]], 0.6, 'UPI');
  sell(1, 'Kiran Patil', '97690 22334', [['tiles', 12, 940], ['putty', 4, 780]], 1, 'UPI');
  sell(1, '', '', [['bulb', 15, 140], ['tap', 2, 850]], 1);
  sell(0, 'Imran Sheikh', '98195 77889', [['pvc', 12, 340], ['valve', 8, 380]], 1, 'UPI');
  sell(0, '', '', [['cement', 10, 420], ['screws', 3, 180], ['bulb', 6, 140]], 1);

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
  if (!(value > 0) || subtotal <= 0) return 0;
  const amt = mode === 'pct' ? (subtotal * Math.min(value, 100)) / 100 : value;
  return round2(Math.min(amt, subtotal));
}

/** Qty to order so stock comes back to about double the alert level. */
export function suggestedReorderQty(product: Product): number {
  const target = Math.max(product.lowStockQty * 2, product.lowStockQty + 1);
  return Math.max(Math.ceil(target - product.stock), 1);
}

export function lastSupplierForProduct(
  state: State,
  productId: string,
): { supplierName: string; rate: number } | null {
  const purchases = state.purchases
    .filter((p) => p.status === 'active' && p.items.some((i) => i.productId === productId))
    .sort((a, b) => b.date.localeCompare(a.date));
  for (const p of purchases) {
    const it = p.items.find((i) => i.productId === productId);
    if (it) return { supplierName: p.supplierName, rate: it.rate };
  }
  return null;
}

/** Top sellers by qty (for tap-to-add fast billing). Falls back to any stocked products. */
export function fastMovingProducts(state: State, limit = 6): { product: Product; qtySold: number }[] {
  const sold = new Map<string, number>();
  for (const sale of state.sales) {
    if (sale.status !== 'active') continue;
    for (const it of sale.items) sold.set(it.productId, (sold.get(it.productId) || 0) + it.qty);
  }
  const active = state.products.filter((p) => !p.archived);
  const ranked = active
    .map((product) => ({ product, qtySold: sold.get(product.id) || 0 }))
    .sort((a, b) => b.qtySold - a.qtySold || a.product.name.localeCompare(b.product.name));
  const withSales = ranked.filter((r) => r.qtySold > 0);
  return (withSales.length >= 3 ? withSales : ranked).slice(0, limit);
}

/** Most recent named customers, for quick-pick on the sale form. */
export function recentCustomers(state: State, limit = 5): { name: string; phone: string }[] {
  const seen = new Set<string>();
  const out: { name: string; phone: string }[] = [];
  const sales = [...state.sales].sort((a, b) => b.date.localeCompare(a.date) || b.billNo.localeCompare(a.billNo));
  for (const s of sales) {
    if (!s.customerName || s.customerName === 'Walk-in customer') continue;
    const key = s.customerName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: s.customerName, phone: s.customerPhone || '' });
    if (out.length >= limit) break;
  }
  return out;
}

/** Normalise an Indian phone number for wa.me (10 digits -> 91 prefix). */
export function normalizePhone(phone: string): string {
  let digits = (phone || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = '91' + digits;
  return digits;
}

export function whatsappLink(phone: string, text: string): string | null {
  const digits = normalizePhone(phone);
  if (digits.length < 11) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Plain-text bill for WhatsApp / copy. Never contains cost or profit. */
export function billShareText(state: State, sale: Sale): string {
  const due = billDue(state, sale);
  const lines = [
    `*${state.settings.shopName}*`,
    state.settings.phone ? `Phone: ${state.settings.phone}` : '',
    `Bill ${sale.billNo} · ${fmtDate(sale.date)}`,
    `Customer: ${sale.customerName}`,
    '--------------------------',
    ...sale.items.map((i) => `${i.productName} x ${i.qty} @ ${fmtMoney(i.rate)} = ${fmtMoney(i.amount)}`),
    '--------------------------',
    `Subtotal: ${fmtMoney(sale.subtotal)}`,
    ...(sale.discount > 0 ? [`Discount: -${fmtMoney(sale.discount)}`] : []),
    `*Total: ${fmtMoney(sale.total)}*`,
    `Paid (${sale.paymentMode}): ${fmtMoney(round2(sale.total - due))}`,
    ...(due > 0 ? [`*Due: ${fmtMoney(due)}*`] : ['Paid in full. Thank you!']),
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
  const low = state.products
    .filter((p) => !p.archived && p.stock <= p.lowStockQty)
    .sort((a, b) => a.stock - a.lowStockQty - (b.stock - b.lowStockQty));
  const lines = [`*Reorder list — ${state.settings.shopName}*`, fmtDate(todayStr()), '--------------------------'];
  if (low.length === 0) lines.push('All products are well stocked.');
  for (const p of low) {
    lines.push(`${p.name}${p.code ? ` (${p.code})` : ''} — stock ${p.stock} ${p.unit}, order ${suggestedReorderQty(p)} ${p.unit}`);
  }
  return lines.join('\n');
}

export interface DayClosing {
  date: string;
  salesTotal: number;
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
    if (p.partyType === 'customer' && p.date === date) collectionByMode[bucket(p.mode)] += p.amount;
  }
  for (const k of Object.keys(collectionByMode)) collectionByMode[k] = round2(collectionByMode[k]);
  const collectionTotal = round2(Object.values(collectionByMode).reduce((a, v) => a + v, 0));
  const expensesTotal = round2(expenses.reduce((a, e) => a + e.amount, 0));
  const purchasesPaid = round2(
    purchases.reduce((a, p) => a + p.paid, 0) +
      state.payments.filter((p) => p.partyType === 'supplier' && p.date === date).reduce((a, p) => a + p.amount, 0),
  );
  const salesTotal = round2(sales.reduce((a, s) => a + s.total, 0));
  return {
    date,
    salesTotal,
    billsCount: sales.length,
    collectionByMode,
    collectionTotal,
    expensesTotal,
    purchasesPaid,
    purchasesTotal: round2(purchases.reduce((a, p) => a + p.total, 0)),
    netCash: round2(collectionTotal - expensesTotal - purchasesPaid),
    duesCreated: round2(sales.reduce((a, s) => a + billDue(state, s), 0)),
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
    `Sales: ${fmtMoney(d.salesTotal)} (${d.billsCount} bills)`,
    `Collection: ${fmtMoney(d.collectionTotal)}${modes ? ` (${modes})` : ''}`,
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
  /** Owner only — null for employees so profit/dues never reach their screen. */
  netProfitToday: number | null;
  lowStockCount: number;
  receivable: number | null;
  payable: number | null;
}

/** The few numbers the mobile home shows. Detail lives in Reports/lists. */
export function homeSummary(state: State, date: string, isOwner: boolean): HomeSummary {
  const sales = state.sales.filter((x) => x.status === 'active' && x.date === date);
  return {
    salesToday: round2(sales.reduce((a, x) => a + x.total, 0)),
    billsToday: sales.length,
    netProfitToday: isOwner ? profitLoss(state, date, date).netProfit : null,
    lowStockCount: state.products.filter((x) => !x.archived && x.stock <= x.lowStockQty).length,
    receivable: isOwner
      ? round2(state.sales.filter((x) => x.status === 'active').reduce((a, x) => a + billDue(state, x), 0))
      : null,
    payable: isOwner
      ? round2(state.purchases.filter((x) => x.status === 'active').reduce((a, x) => a + billDue(state, x), 0))
      : null,
  };
}

export interface HomeActivityItem {
  kind: 'sale' | 'purchase' | 'expense';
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
      title: `Sale ${x.billNo}`, sub: x.customerName, amount: x.total,
      view: 'sale', param: x.id,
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
  const owner = state.users.find((u) => u.role === 'owner');
  return [
    {
      key: 'shop', label: 'Set your shop name & phone', view: 'settings',
      done: state.settings.shopName.trim() !== 'Shree Hardware Store' && !!state.settings.phone.trim(),
    },
    {
      key: 'password', label: 'Change the owner password', view: 'users',
      done: !!owner && owner.passwordHash !== hashPassword('owner123'),
    },
    { key: 'product', label: 'Add your first product', view: 'products', done: state.products.some((p) => !p.archived) },
    { key: 'purchase', label: 'Enter your first purchase', view: 'purchase-new', done: state.purchases.some((p) => p.status === 'active') },
    { key: 'sale', label: 'Make your first sale bill', view: 'sale-new', done: state.sales.some((s) => s.status === 'active') },
    {
      key: 'employee', label: 'Add an employee login', view: 'users',
      done: state.users.some((u) => u.role === 'employee' && u.username !== 'employee'),
    },
  ];
}

/** Fill defaults for fields added after the first draft, so old data loads as-is. */
export function normalizeState(parsed: State): State {
  const s = parsed;
  const hadSetupFlag = s.settings?.setupDismissed !== undefined;
  s.settings = { ...baseSettings(), ...s.settings };
  if (!['a4', '80mm', '58mm'].includes(s.settings.receiptSize || '')) s.settings.receiptSize = 'a4';
  if (!hadSetupFlag) {
    // Existing shops with data don't need the first-run checklist.
    s.settings.setupDismissed = s.products.length > 0;
  }
  return s;
}

// ---------- persistence ----------

const STATE_KEY = 'hardware-store-system-v1';
const SESSION_KEY = 'hardware-store-session-v1';

export function loadState(): State {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as State;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.products)) return normalizeState(parsed);
    }
  } catch { /* fall through to seed */ }
  const seeded = seedState();
  saveState(seeded);
  return seeded;
}

export function saveState(state: State) {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch { /* storage full/unavailable: app still works in-memory */ }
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
