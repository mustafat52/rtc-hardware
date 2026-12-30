// Secure backend data layer (Supabase Postgres + Auth + RLS).
//
// Two modes, decided ONLY by env vars at build time:
//   * VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY both set  -> backend mode
//     (real login, shared multi-device data, no demo data, no demo hints)
//   * neither set                                          -> local demo mode
//   * only one set                                         -> config error
//     (shown clearly; NEVER silently falls back to demo data)
//
// The anon/publishable key is safe in the browser: every table has Row
// Level Security, cost data is in owner-only tables, and stock/money
// changes go through server RPCs. The service-role key is never here —
// it lives only inside the manage-employee Edge Function.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  emptyState,
  normalizePartyPhone,
  type Estimate,
  type EstimateInput,
  type Expense,
  type ImportRow,
  type ImportSummary,
  type Party,
  type ProductInput,
  type ReceiptSize,
  type Role,
  type Settings,
  type State,
  type User,
} from './store';

export type AppMode = 'demo' | 'backend' | 'misconfigured';

export interface BackendConfig {
  mode: AppMode;
  url: string;
  anonKey: string;
}

export function detectMode(env: {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
}): BackendConfig {
  const url = (env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (url && anonKey) return { mode: 'backend', url, anonKey };
  if (!url && !anonKey) return { mode: 'demo', url: '', anonKey: '' };
  return { mode: 'misconfigured', url, anonKey };
}

export const backendConfig: BackendConfig = detectMode({
  VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  VITE_SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined,
});

/** Username -> synthetic email for Supabase Auth. Users only see username. */
export const USERNAME_DOMAIN = 'hardware-store.local';
export function usernameToEmail(username: string): string {
  return `${username.trim().toLowerCase()}@${USERNAME_DOMAIN}`;
}
export function isValidUsername(username: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(username.trim().toLowerCase());
}

/** Turn backend errors into plain shop language. Server RPC messages pass through. */
export function plainError(err: unknown): string {
  const raw =
    err instanceof Error ? err.message
    : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message)
    : String(err || '');
  const msg = raw.trim();
  if (!msg) return 'Something went wrong. Please try again.';
  if (/invalid login credentials/i.test(msg)) return 'Wrong username or password. Please try again.';
  if (/email not confirmed/i.test(msg)) return 'This login is not activated yet. Ask the owner.';
  if (/failed to fetch|network|load failed|fetch failed/i.test(msg)) {
    return 'Connection lost while saving. Your entries are still on this screen — press Save again; the system will not create a duplicate for this same form.';
  }
  if (/jwt|token.*expired|session.*expired|not authenticated|auth session missing/i.test(msg)) {
    return 'Your login session expired. Please logout and login again.';
  }
  if (/row-level security|permission denied|violates row-level/i.test(msg)) {
    return 'You do not have permission to do this. Ask the owner.';
  }
  if (/duplicate key|already exists|unique constraint/i.test(msg) && /username/i.test(msg)) {
    return 'This username is already taken';
  }
  if (/idx_products_code_unique|products.*code.*unique|duplicate key.*code/i.test(msg)) {
    return 'This product code is already used by another product. Use a different code.';
  }
  if (/idx_(customers|suppliers)_phone_unique|duplicate key.*phone/i.test(msg)) {
    return 'A party with this mobile number already exists.';
  }
  if (/foreign key|violates.*constraint|duplicate key|invalid input|syntax error|column .* does not exist|relation .* does not exist/i.test(msg)) {
    return 'This could not be saved because it conflicts with existing shop data. Refresh and check before trying again.';
  }
  if (/functions.*not found|failed to send a request to the edge function/i.test(msg)) {
    return 'Employee login setup is incomplete: the manage-employee function is not deployed yet. See supabase/SETUP.md.';
  }
  if (/violates check constraint|invalid input syntax/i.test(msg)) {
    return 'Some values are not valid (check quantities, prices and dates) and nothing was saved.';
  }
  // RPC raise-exception messages are already plain language.
  return msg.replace(/^.*?:\s*(?=Only |Cannot |Discount |Paid |Qty |Rate |Amount |No due|Supplier |Add at|Product |Stock |This login|Only the|Type |Enter |One of|Party |Choose |Invalid |Expense |Payment |Sale not|Purchase not|Some values|This file|.*is removed)/, '');
}

const num = (v: unknown): number => {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const dateOnly = (v: unknown): string => str(v).slice(0, 10);

export interface ProfileRow {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  active: boolean;
}

export function profileToUser(p: ProfileRow): User {
  return {
    id: p.id,
    name: p.display_name || p.username,
    username: p.username,
    passwordHash: '', // never stored client-side in backend mode
    role: p.role,
    active: p.active,
  };
}

/** Map raw table rows into the same State shape the UI already consumes. */
export function rowsToState(rows: {
  profiles: ProfileRow[];
  categories: Record<string, unknown>[];
  settings: Record<string, unknown> | null;
  products: Record<string, unknown>[];
  productCosts: Record<string, unknown>[]; // owner only; [] for employee
  suppliers: Record<string, unknown>[];
  customers: Record<string, unknown>[];
  purchases: Record<string, unknown>[];
  purchaseItems: Record<string, unknown>[];
  sales: Record<string, unknown>[];
  saleItems: Record<string, unknown>[];
  saleItemCosts: Record<string, unknown>[]; // owner only; [] for employee
  estimates: Record<string, unknown>[];
  estimateItems: Record<string, unknown>[];
  expenses: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  movements: Record<string, unknown>[];
  movementRates: Record<string, unknown>[]; // owner only; [] for employee
}): State {
  const base = emptyState();
  const costByProduct = new Map(rows.productCosts.map((c) => [str(c.product_id), c]));
  const costBySaleItem = new Map(rows.saleItemCosts.map((c) => [str(c.sale_item_id), num(c.avg_cost)]));
  const rateByMovement = new Map(rows.movementRates.map((r) => [str(r.movement_id), r.rate]));
  const groupItems = (items: Record<string, unknown>[], key: string) => {
    const grouped = new Map<string, Record<string, unknown>[]>();
    for (const item of items) {
      const id = str(item[key]);
      const bucket = grouped.get(id) || [];
      bucket.push(item);
      grouped.set(id, bucket);
    }
    return grouped;
  };
  const purchaseItemsByBill = groupItems(rows.purchaseItems, 'purchase_id');
  const saleItemsByBill = groupItems(rows.saleItems, 'sale_id');
  const estimateItemsByEstimate = groupItems(rows.estimateItems, 'estimate_id');

  const settings: Settings = rows.settings
    ? {
        shopName: str(rows.settings.shop_name) || base.settings.shopName,
        phone: str(rows.settings.phone),
        address: str(rows.settings.address),
        gstin: str(rows.settings.gstin),
        invoicePrefix: str(rows.settings.invoice_prefix) || 'INV-',
        defaultLowStock: rows.settings.default_low_stock === null || rows.settings.default_low_stock === undefined ? 10 : Math.max(0, num(rows.settings.default_low_stock)),
        nextBillSeq: Math.max(1, Math.round(num(rows.settings.next_bill_seq)) || 1),
        nextEstimateSeq: Math.max(1, Math.round(num(rows.settings.next_estimate_seq)) || 1),
        receiptSize: (['a4', '80mm', '58mm'].includes(str(rows.settings.receipt_size))
          ? str(rows.settings.receipt_size)
          : 'a4') as ReceiptSize,
        lastBackupAt: rows.settings.last_backup_at ? dateOnly(rows.settings.last_backup_at) : null,
        setupDismissed: !!rows.settings.setup_dismissed,
        backupNudgeDismissedUntil: rows.settings.backup_nudge_dismissed_until
          ? dateOnly(rows.settings.backup_nudge_dismissed_until)
          : null,
      }
    : base.settings;

  const party = (r: Record<string, unknown>): Party => ({
    id: str(r.id), name: str(r.name), phone: str(r.phone), address: str(r.address),
  });

  return {
    version: 1,
    users: rows.profiles.map(profileToUser),
    categories: rows.categories.map((c) => str(c.name)).filter(Boolean),
    products: rows.products.map((r) => {
      const cost = costByProduct.get(str(r.id));
      return {
        id: str(r.id),
        name: str(r.name),
        code: str(r.code),
        category: str(r.category) || 'General',
        brand: str(r.brand),
        unit: str(r.unit) || 'pcs',
        sellingPrice: num(r.selling_price),
        // Cost fields are simply absent for employees (owner-only table).
        openingStock: cost ? num(cost.opening_stock) : 0,
        openingCost: cost ? num(cost.opening_cost) : 0,
        stock: num(r.stock),
        avgCost: cost ? num(cost.avg_cost) : 0,
        lowStockQty: num(r.low_stock_qty),
        archived: !!r.archived,
      };
    }),
    suppliers: rows.suppliers.map(party),
    customers: rows.customers.map(party),
    purchases: rows.purchases.map((r) => ({
      id: str(r.id),
      supplierId: str(r.supplier_id),
      supplierName: str(r.supplier_name),
      date: dateOnly(r.date),
      billNo: str(r.bill_no) || '-',
      items: (purchaseItemsByBill.get(str(r.id)) || [])
        .map((i) => ({
          productId: str(i.product_id),
          productName: str(i.product_name),
          qty: num(i.qty),
          rate: num(i.rate),
          amount: num(i.amount),
        })),
      subtotal: num(r.subtotal),
      discount: num(r.discount),
      total: num(r.total),
      paid: num(r.paid),
      paymentMode: str(r.payment_mode) || 'Cash',
      status: r.status === 'void' ? 'void' : r.status === 'deleted' ? 'deleted' : 'active',
      createdBy: str(r.created_by_name),
      editedAt: r.edited_at ? dateOnly(r.edited_at) : null,
    })),
    sales: rows.sales.map((r) => ({
      id: str(r.id),
      billNo: str(r.bill_no),
      customerId: r.customer_id ? str(r.customer_id) : null,
      customerName: str(r.customer_name) || 'Walk-in customer',
      customerPhone: str(r.customer_phone),
      date: dateOnly(r.date),
      items: (saleItemsByBill.get(str(r.id)) || [])
        .map((i) => ({
          productId: str(i.product_id),
          productName: str(i.product_name),
          qty: num(i.qty),
          rate: num(i.rate),
          amount: num(i.amount),
          avgCost: costBySaleItem.get(str(i.id)) ?? 0,
        })),
      subtotal: num(r.subtotal),
      discount: num(r.discount),
      total: num(r.total),
      paid: num(r.paid),
      paymentMode: str(r.payment_mode) || 'Cash',
      status: r.status === 'void' ? 'void' : r.status === 'deleted' ? 'deleted' : 'active',
      createdBy: str(r.created_by_name),
      editedAt: r.edited_at ? dateOnly(r.edited_at) : null,
      estimateId: r.estimate_id ? str(r.estimate_id) : null,
    })),
    estimates: rows.estimates.map((r): Estimate => ({
      id: str(r.id),
      estimateNo: str(r.estimate_no),
      customerId: r.customer_id ? str(r.customer_id) : null,
      customerName: str(r.customer_name),
      customerPhone: str(r.customer_phone),
      date: dateOnly(r.date),
      validityDays: Math.max(1, Math.round(num(r.validity_days)) || 7),
      items: (estimateItemsByEstimate.get(str(r.id)) || [])
        .map((i) => ({
          productId: str(i.product_id),
          productName: str(i.product_name),
          qty: num(i.qty),
          rate: num(i.rate),
          amount: num(i.amount),
        })),
      subtotal: num(r.subtotal),
      discount: num(r.discount),
      total: num(r.total),
      status: r.status === 'converted' ? 'converted'
        : r.status === 'cancelled' ? 'cancelled' : 'open',
      convertedSaleId: r.converted_sale_id ? str(r.converted_sale_id) : null,
      convertedBillNo: r.converted_bill_no ? str(r.converted_bill_no) : null,
      conversionBasis: r.conversion_basis === 'current' ? 'current'
        : r.conversion_basis === 'estimate' ? 'estimate' : null,
      createdBy: str(r.created_by_name),
      editedAt: r.edited_at ? dateOnly(r.edited_at) : null,
    })),
    expenses: rows.expenses.map((r): Expense => ({
      id: str(r.id),
      date: dateOnly(r.date),
      category: str(r.category),
      amount: num(r.amount),
      paymentMode: str(r.payment_mode) || 'Cash',
      note: str(r.note),
      createdBy: str(r.created_by_name),
    })),
    payments: rows.payments.map((r) => ({
      id: str(r.id),
      partyType: r.party_type === 'supplier' ? 'supplier' : 'customer',
      partyId: str(r.party_id),
      partyName: str(r.party_name),
      billId: str(r.bill_id),
      billNo: str(r.bill_no),
      date: dateOnly(r.date),
      amount: num(r.amount),
      mode: str(r.mode) || 'Cash',
      note: str(r.note),
    })),
    movements: rows.movements.map((r) => ({
      id: str(r.id),
      productId: str(r.product_id),
      date: dateOnly(r.date),
      type: str(r.type) as State['movements'][number]['type'],
      qty: num(r.qty),
      rate: rateByMovement.has(str(r.id)) && rateByMovement.get(str(r.id)) !== null
        ? num(rateByMovement.get(str(r.id)))
        : null,
      ref: str(r.ref),
      note: str(r.note),
      balanceAfter: num(r.balance_after),
    })),
    settings,
  };
}

export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface BackendApi {
  client: SupabaseClient;
  signIn(username: string, password: string): Promise<User>;
  signOut(): Promise<void>;
  currentUser(): Promise<User | null>;
  fetchState(user: User): Promise<State>;
  subscribe(onChange: () => void): () => void;
  createProduct(input: ProductInput, requestId?: string): Promise<string>;
  createCategory(name: string): Promise<string>;
  importProducts(rows: ImportRow[], mode: 'skip' | 'update'): Promise<ImportSummary>;
  updateProduct(id: string, patch: {
    name: string; code: string; category: string; brand: string; unit: string;
    sellingPrice: number; lowStockQty: number;
  }): Promise<void>;
  archiveProduct(id: string): Promise<void>;
  adjustStock(productId: string, delta: number, reason: string): Promise<void>;
  createPurchase(input: {
    supplierName: string; supplierPhone?: string; date: string; billNo: string;
    items: { productId: string; qty: number; rate: number }[];
    discount: number; paid: number; paymentMode: string;
  }, requestId?: string): Promise<string>;
  createSale(input: {
    customerName: string; customerPhone: string; date: string;
    items: { productId: string; qty: number; rate: number }[];
    discount: number; paid: number; paymentMode: string;
    estimateId?: string; priceBasis?: 'estimate' | 'current';
  }, requestId?: string): Promise<{ id: string; billNo: string }>;
  voidSale(id: string): Promise<void>;
  voidPurchase(id: string): Promise<void>;
  createEstimate(input: EstimateInput, requestId?: string): Promise<{ id: string; estimateNo: string }>;
  updateEstimate(id: string, input: EstimateInput): Promise<void>;
  cancelEstimate(id: string): Promise<void>;
  deleteEstimate(id: string): Promise<void>;
  updateSale(id: string, input: {
    customerName: string; customerPhone: string; date: string;
    items: { productId: string; qty: number; rate: number }[];
    discount: number; paid: number; paymentMode: string;
  }): Promise<void>;
  deleteSale(id: string): Promise<void>;
  updatePurchase(id: string, input: {
    supplierName: string; supplierPhone?: string; date: string; billNo: string;
    items: { productId: string; qty: number; rate: number }[];
    discount: number; paid: number; paymentMode: string;
  }): Promise<void>;
  deletePurchase(id: string): Promise<void>;
  updateParty(type: 'supplier' | 'customer', id: string, input: Omit<Party, 'id'>): Promise<void>;
  deleteParty(type: 'supplier' | 'customer', id: string): Promise<void>;
  renameCategory(oldName: string, newName: string): Promise<void>;
  deleteCategory(name: string): Promise<void>;
  updatePayment(id: string, patch: { amount: number; date: string; mode: string }): Promise<void>;
  deletePayment(id: string): Promise<void>;
  renameUser(userId: string, name: string): Promise<void>;
  recordPayment(input: {
    partyType: 'supplier' | 'customer'; partyId: string; amount: number;
    mode: string; date?: string; billId?: string;
  }, requestId?: string): Promise<void>;
  addExpense(input: Omit<Expense, 'id' | 'createdBy'>, requestId?: string): Promise<void>;
  updateExpense(id: string, patch: Omit<Expense, 'id' | 'createdBy'>): Promise<void>;
  deleteExpense(id: string): Promise<void>;
  addParty(type: 'supplier' | 'customer', input: Omit<Party, 'id'>): Promise<void>;
  updateSettings(patch: Partial<Settings>): Promise<void>;
  manageEmployee(action:
    | { action: 'create'; name: string; username: string; password: string }
    | { action: 'reset_password'; userId: string; password: string }
    | { action: 'set_active'; userId: string; active: boolean }): Promise<void>;
  changeOwnPassword(password: string): Promise<void>;
  clearAllData(confirmText: string): Promise<void>;
  importBackup(state: State, confirmText: string): Promise<void>;
}

function throwIf(error: { message: string } | null): void {
  if (error) throw new Error(plainError(error));
}

export function createBackend(config: BackendConfig): BackendApi {
  const client = createClient(config.url, config.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  });

  const fetchProfile = async (uid: string): Promise<User> => {
    const { data, error } = await client
      .from('profiles')
      .select('id, username, display_name, role, active')
      .eq('id', uid)
      .maybeSingle();
    throwIf(error);
    if (!data) {
      throw new Error('This login is not set up for the shop system. Ask the owner to create your login.');
    }
    const user = profileToUser(data as ProfileRow);
    if (!user.active) {
      throw new Error('This login is deactivated. Ask the owner to activate it.');
    }
    return user;
  };

  const fetchCurrentUser = async (): Promise<User | null> => {
    const { data, error } = await client.auth.getSession();
    throwIf(error);
    if (!data.session?.user) return null;
    return fetchProfile(data.session.user.id);
  };

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await client.rpc(fn, args);
    throwIf(error);
    return data;
  };

  return {
    client,

    async signIn(username, password) {
      const { data, error } = await client.auth.signInWithPassword({
        email: usernameToEmail(username),
        password,
      });
      throwIf(error);
      if (!data.user) throw new Error('Wrong username or password. Please try again.');
      try {
        return await fetchProfile(data.user.id);
      } catch (e) {
        await client.auth.signOut().catch(() => undefined);
        throw e;
      }
    },

    async signOut() {
      await client.auth.signOut();
    },

    currentUser: fetchCurrentUser,

    async fetchState(user) {
      const isOwner = user.role === 'owner';
      const PAGE_SIZE = 1000;
      const sel = async (table: string, order: string[] = ['id']) => {
        const all: Record<string, unknown>[] = [];
        for (let from = 0; ; from += PAGE_SIZE) {
          let q = client.from(table).select('*');
          for (const column of order) q = q.order(column, { ascending: true });
          const { data, error } = await q.range(from, from + PAGE_SIZE - 1);
          throwIf(error);
          const page = (data || []) as Record<string, unknown>[];
          all.push(...page);
          if (page.length < PAGE_SIZE) break;
        }
        return all;
      };
      const [
        profiles, categories, settingsRows, products, productCosts, suppliers, customers,
        purchases, purchaseItems, sales, saleItems, saleItemCosts,
        estimates, estimateItems, expenses,
        payments, movements, movementRates,
      ] = await Promise.all([
        sel('profiles', ['created_at', 'id']),
        sel('categories', ['name', 'id']),
        sel('shop_settings', ['id']),
        sel('products', ['created_at', 'id']),
        // Cost tables are owner-only in the database; employees never ask.
        isOwner ? sel('product_costs', ['product_id']) : Promise.resolve([]),
        sel('suppliers', ['created_at', 'id']),
        sel('customers', ['created_at', 'id']),
        sel('purchases', ['created_at', 'id']),
        sel('purchase_items', ['seq']),
        sel('sales', ['created_at', 'id']),
        sel('sale_items', ['seq']),
        isOwner ? sel('sale_item_costs', ['sale_item_id']) : Promise.resolve([]),
        sel('estimates', ['created_at', 'id']),
        sel('estimate_items', ['seq']),
        sel('expenses', ['created_at', 'id']),
        sel('payments', ['created_at', 'id']),
        sel('stock_movements', ['created_at', 'id']),
        isOwner ? sel('movement_rates', ['movement_id']) : Promise.resolve([]),
      ]);
      return rowsToState({
        profiles: profiles as unknown as ProfileRow[],
        categories,
        settings: settingsRows[0] || null,
        products, productCosts, suppliers, customers, purchases,
        purchaseItems, sales, saleItems, saleItemCosts,
        estimates, estimateItems, expenses,
        payments, movements, movementRates,
      });
    },

    subscribe(onChange) {
      const tables = [
        'profiles', 'shop_settings', 'products', 'suppliers',
        'customers', 'purchases', 'purchase_items', 'sales', 'sale_items',
        'expenses', 'payments', 'stock_movements', 'categories',
        'estimates', 'estimate_items',
      ];
      let timer: number | undefined;
      const debounced = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(onChange, 350);
      };
      const channel = client.channel('shop-data');
      for (const table of tables) {
        channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table },
          debounced,
        );
      }
      channel.subscribe();
      return () => {
        window.clearTimeout(timer);
        void client.removeChannel(channel);
      };
    },

    async createProduct(input, requestId) {
      const id = await rpc('create_product', {
        p_name: input.name, p_code: input.code, p_category: input.category,
        p_brand: input.brand, p_unit: input.unit,
        p_selling_price: input.sellingPrice,
        p_opening_stock: input.openingStock,
        p_opening_cost: input.openingCost,
        p_low_stock_qty: input.lowStockQty,
        p_request_id: requestId || null,
      });
      return String(id);
    },

    async createCategory(name) {
      const created = await rpc('create_category', { p_name: name });
      return String(created);
    },

    async importProducts(rows, mode) {
      const data = (await rpc('import_products', {
        p_rows: rows, p_mode: mode,
      })) as ImportSummary;
      return {
        added: Number(data.added) || 0,
        updated: Number(data.updated) || 0,
        skipped: Number(data.skipped) || 0,
        errors: Array.isArray(data.errors) ? data.errors : [],
      };
    },

    async updateProduct(id, patch) {
      const { data, error } = await client
        .from('products')
        .update({
          name: patch.name.trim(), code: patch.code.trim(),
          category: patch.category.trim() || 'General',
          brand: patch.brand.trim(), unit: patch.unit.trim() || 'pcs',
          selling_price: patch.sellingPrice, low_stock_qty: patch.lowStockQty,
        })
        .eq('id', id)
        .select('id');
      throwIf(error);
      if (!data || data.length === 0) throw new Error('Product not found or no permission.');
    },

    async archiveProduct(id) {
      await rpc('archive_product', { p_product_id: id });
    },

    async adjustStock(productId, delta, reason) {
      await rpc('adjust_stock', {
        p_product_id: productId, p_delta: delta, p_reason: reason,
      });
    },

    async createPurchase(input, requestId) {
      const id = await rpc('create_purchase', {
        p_supplier_name: input.supplierName,
        p_supplier_phone: input.supplierPhone || '',
        p_date: input.date, p_bill_no: input.billNo,
        p_items: input.items, p_discount: input.discount,
        p_paid: input.paid, p_payment_mode: input.paymentMode,
        p_request_id: requestId || null,
      });
      return String(id);
    },

    async createSale(input, requestId) {
      const data = (await rpc('create_sale', {
        p_customer_name: input.customerName,
        p_customer_phone: input.customerPhone,
        p_date: input.date, p_items: input.items,
        p_discount: input.discount, p_paid: input.paid,
        p_payment_mode: input.paymentMode,
        p_estimate_id: input.estimateId || null,
        p_price_basis: input.priceBasis || null,
        p_request_id: requestId || null,
      })) as { id: string; billNo: string };
      return { id: String(data.id), billNo: String(data.billNo) };
    },

    async voidSale(id) {
      await rpc('void_sale', { p_sale_id: id });
    },

    async voidPurchase(id) {
      await rpc('void_purchase', { p_purchase_id: id });
    },

    async createEstimate(input, requestId) {
      const data = (await rpc('create_estimate', {
        p_customer_name: input.customerName,
        p_customer_phone: input.customerPhone,
        p_date: input.date, p_validity_days: input.validityDays,
        p_items: input.items, p_discount: input.discount,
        p_request_id: requestId || null,
      })) as { id: string; estimateNo: string };
      return { id: String(data.id), estimateNo: String(data.estimateNo) };
    },

    async updateEstimate(id, input) {
      await rpc('update_estimate', {
        p_estimate_id: id,
        p_customer_name: input.customerName,
        p_customer_phone: input.customerPhone,
        p_date: input.date, p_validity_days: input.validityDays,
        p_items: input.items, p_discount: input.discount,
      });
    },

    async cancelEstimate(id) {
      await rpc('cancel_estimate', { p_estimate_id: id });
    },

    async deleteEstimate(id) {
      await rpc('delete_estimate', { p_estimate_id: id });
    },

    async updateSale(id, input) {
      await rpc('update_sale', {
        p_sale_id: id,
        p_customer_name: input.customerName,
        p_customer_phone: input.customerPhone,
        p_date: input.date, p_items: input.items,
        p_discount: input.discount, p_paid: input.paid,
        p_payment_mode: input.paymentMode,
      });
    },

    async deleteSale(id) {
      await rpc('delete_sale', { p_sale_id: id });
    },

    async updatePurchase(id, input) {
      await rpc('update_purchase', {
        p_purchase_id: id,
        p_supplier_name: input.supplierName,
        p_supplier_phone: input.supplierPhone || '',
        p_date: input.date, p_bill_no: input.billNo,
        p_items: input.items, p_discount: input.discount,
        p_paid: input.paid, p_payment_mode: input.paymentMode,
      });
    },

    async deletePurchase(id) {
      await rpc('delete_purchase', { p_purchase_id: id });
    },

    async updateParty(type, id, input) {
      const phone = normalizePartyPhone(input.phone);
      if (!phone) throw new Error(`Enter the ${type} mobile number (10 digits)`);
      await rpc('update_party', {
        p_party_type: type, p_party_id: id,
        p_name: input.name, p_phone: phone, p_address: input.address,
      });
    },

    async deleteParty(type, id) {
      await rpc('delete_party', { p_party_type: type, p_party_id: id });
    },

    async renameCategory(oldName, newName) {
      await rpc('rename_category', { p_old_name: oldName, p_new_name: newName });
    },

    async deleteCategory(name) {
      await rpc('delete_category', { p_name: name });
    },

    async updatePayment(id, patch) {
      await rpc('update_payment', {
        p_payment_id: id, p_amount: patch.amount,
        p_date: patch.date, p_mode: patch.mode,
      });
    },

    async deletePayment(id) {
      await rpc('delete_payment', { p_payment_id: id });
    },

    async renameUser(userId, name) {
      const { data, error } = await client
        .from('profiles')
        .update({ display_name: name.trim() })
        .eq('id', userId)
        .select('id');
      throwIf(error);
      if (!data || data.length === 0) {
        throw new Error('Only the shop owner can edit user names.');
      }
    },

    async recordPayment(input, requestId) {
      await rpc('record_payment', {
        p_party_type: input.partyType, p_party_id: input.partyId,
        p_amount: input.amount, p_mode: input.mode,
        p_date: input.date || null, p_note: '',
        p_bill_id: input.billId || null,
        p_request_id: requestId || null,
      });
    },

    async addExpense(input, requestId) {
      await rpc('create_expense', {
        p_date: input.date,
        p_category: input.category,
        p_amount: input.amount,
        p_payment_mode: input.paymentMode,
        p_note: input.note,
        p_request_id: requestId || null,
      });
    },

    async updateExpense(id, patch) {
      const { data, error } = await client
        .from('expenses')
        .update({
          date: patch.date, category: patch.category, amount: patch.amount,
          payment_mode: patch.paymentMode, note: patch.note,
        })
        .eq('id', id)
        .select('id');
      throwIf(error);
      if (!data || data.length === 0) throw new Error('Expense not found or no permission.');
    },

    async deleteExpense(id) {
      const { data, error } = await client
        .from('expenses').delete().eq('id', id).select('id');
      throwIf(error);
      if (!data || data.length === 0) {
        throw new Error('Only the shop owner can delete expenses.');
      }
    },

    async addParty(type, input) {
      const me = await fetchCurrentUser();
      if (!me) throw new Error('Your login session expired. Please logout and login again.');
      const phone = normalizePartyPhone(input.phone);
      if (!phone) {
        throw new Error(`Enter the ${type} mobile number (10 digits)`);
      }
      const table = type === 'supplier' ? 'suppliers' : 'customers';
      const { data: existing, error: findError } = await client
        .from(table).select('id').eq('phone', phone).limit(1);
      throwIf(findError);
      if (existing && existing.length > 0) {
        throw new Error(`A ${type} with this mobile number already exists`);
      }
      const { error } = await client.from(table).insert({
        name: input.name.trim() || phone, phone, address: input.address,
        created_by: me.id,
      });
      throwIf(error);
    },

    async updateSettings(patch) {
      const row: Record<string, unknown> = {};
      if (patch.shopName !== undefined) row.shop_name = patch.shopName;
      if (patch.phone !== undefined) row.phone = patch.phone;
      if (patch.address !== undefined) row.address = patch.address;
      if (patch.gstin !== undefined) row.gstin = patch.gstin;
      if (patch.invoicePrefix !== undefined) row.invoice_prefix = patch.invoicePrefix;
      if (patch.defaultLowStock !== undefined) row.default_low_stock = patch.defaultLowStock;
      if (patch.receiptSize !== undefined) row.receipt_size = patch.receiptSize;
      if (patch.lastBackupAt !== undefined) row.last_backup_at = patch.lastBackupAt;
      if (patch.setupDismissed !== undefined) row.setup_dismissed = patch.setupDismissed;
      if (patch.backupNudgeDismissedUntil !== undefined) {
        row.backup_nudge_dismissed_until = patch.backupNudgeDismissedUntil;
      }
      const { data, error } = await client
        .from('shop_settings').update(row).eq('id', 1).select('id');
      throwIf(error);
      if (!data || data.length === 0) {
        throw new Error('Only the shop owner can change settings.');
      }
    },

    async manageEmployee(action) {
      const { data, error } = await client.functions.invoke('manage-employee', {
        body: action,
      });
      if (error) {
        // Edge function returns { error: 'plain message' } with a status.
        let detail = '';
        try {
          const ctx = (error as { context?: Response }).context;
          if (ctx) {
            const body = (await ctx.clone().json()) as { error?: string };
            detail = body.error || '';
          }
        } catch { /* fall through to generic mapping */ }
        throw new Error(detail || plainError(error));
      }
      if (data && typeof data === 'object' && 'error' in data && data.error) {
        throw new Error(String(data.error));
      }
    },

    async changeOwnPassword(password) {
      const { error } = await client.auth.updateUser({ password });
      throwIf(error);
    },

    async clearAllData(confirmText) {
      await rpc('clear_all_data', { p_confirm: confirmText });
    },

    async importBackup(state, confirmText) {
      await rpc('import_backup', { p_state: state, p_confirm: confirmText });
    },
  };
}
