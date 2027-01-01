import { describe, expect, it } from 'vitest';
import {
  detectMode,
  isValidUsername,
  plainError,
  profileToUser,
  rowsToState,
  usernameToEmail,
} from '../src/backend';

const baseRows = () => ({
  profiles: [
    {
      id: 'owner-id', username: 'owner', display_name: 'Shop Owner',
      role: 'owner' as const, active: true,
    },
  ],
  categories: [{ name: 'BRUSH', sort_order: 14 }, { name: 'Asian paints', sort_order: 1 }, { name: 'F cpvc', sort_order: 3 }],
  settings: {
    shop_name: 'RTC Hardware', phone: '98765 43210', address: 'Main Market',
    gstin: '', invoice_prefix: 'INV-', default_low_stock: 10,
    next_bill_seq: 9, next_estimate_seq: 4, receipt_size: '80mm',
    last_backup_at: null, setup_dismissed: true,
    backup_nudge_dismissed_until: null,
  },
  products: [
    {
      id: 'p1', name: 'Cement 50kg Bag', code: '101', category: 'Cement & Sand',
      brand: 'UltraTech', unit: 'bag', selling_price: 420, stock: 25,
      low_stock_qty: 10, archived: false,
    },
  ],
  productCosts: [] as Record<string, unknown>[],
  suppliers: [],
  customers: [
    { id: 'c1', name: 'Ramesh', phone: '9820011223', address: '' },
  ],
  purchases: [],
  purchaseItems: [],
  sales: [
    {
      id: 's1', bill_no: 'INV-0008', customer_id: 'c1', customer_name: 'Ramesh',
      customer_phone: '9820011223', date: '2026-12-29', subtotal: 840,
      discount: 0, total: 840, paid: 840, payment_mode: 'Cash',
      status: 'active', created_by_name: 'employee', edited_at: null,
      estimate_id: 'e1',
    },
  ],
  saleItems: [
    {
      id: 'si1', sale_id: 's1', product_id: 'p1',
      product_name: 'Cement 50kg Bag', qty: 2, rate: 420, amount: 840,
    },
  ],
  saleItemCosts: [] as Record<string, unknown>[],
  estimates: [
    {
      id: 'e1', estimate_no: 'EST-0003', customer_id: 'c1',
      customer_name: 'Ramesh', customer_phone: '9820011223',
      date: '2026-12-28', validity_days: 7, subtotal: 800, discount: 0,
      total: 800, status: 'converted', converted_sale_id: 's1',
      converted_bill_no: 'INV-0008', conversion_basis: 'current',
      created_by_name: 'employee', edited_at: null,
    },
  ],
  estimateItems: [
    {
      id: 'ei1', estimate_id: 'e1', product_id: 'p1',
      product_name: 'Cement 50kg Bag', qty: 2, rate: 400, amount: 800,
    },
  ],
  expenses: [],
  payments: [],
  movements: [
    {
      id: 'm1', product_id: 'p1', date: '2026-12-29', type: 'sale', qty: -2,
      ref: 'INV-0008', note: '', balance_after: 25,
    },
  ],
  movementRates: [] as Record<string, unknown>[],
});

describe('backend mode selection', () => {
  it('both env vars = backend, neither = unconfigured (no demo login), one = misconfigured', () => {
    expect(detectMode({
      VITE_SUPABASE_URL: 'https://x.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'anon',
    }).mode).toBe('backend');
    expect(detectMode({}).mode).toBe('unconfigured');
    expect(detectMode({ VITE_SUPABASE_URL: 'https://x.supabase.co' }).mode)
      .toBe('misconfigured');
    expect(detectMode({ VITE_SUPABASE_ANON_KEY: 'anon' }).mode)
      .toBe('misconfigured');
    expect(detectMode({
      VITE_SUPABASE_URL: '  ', VITE_SUPABASE_ANON_KEY: '',
    }).mode).toBe('unconfigured');
  });

  it('username mapping and validation', () => {
    expect(usernameToEmail(' Owner ')).toBe('owner@hardware-store.local');
    expect(usernameToEmail('raju.kumar')).toBe('raju.kumar@hardware-store.local');
    expect(isValidUsername('owner')).toBe(true);
    expect(isValidUsername('raju-1')).toBe(true);
    expect(isValidUsername('ab')).toBe(false);
    expect(isValidUsername('Raju Kumar')).toBe(false);
    expect(isValidUsername('-raju')).toBe(false);
  });
});

describe('plain error mapping', () => {
  it('maps auth/network/permission/setup errors to plain language', () => {
    expect(plainError(new Error('Invalid login credentials')))
      .toMatch(/Wrong password, try again/);
    expect(plainError(new Error('Failed to fetch')))
      .toMatch(/Connection lost while saving/);
    expect(plainError(new Error('new row violates row-level security policy')))
      .toMatch(/do not have permission/);
    expect(plainError(new Error('Failed to send a request to the Edge Function')))
      .toMatch(/manage-employee function is not deployed/);
    expect(plainError(new Error('JWT expired'))).toMatch(/session expired/);
    expect(plainError(null)).toMatch(/Something went wrong/);
  });

  it('passes plain RPC messages through', () => {
    expect(plainError(new Error('Only 5 bag of Cement 50kg Bag in stock. Reduce qty.')))
      .toContain('Only 5 bag');
    expect(plainError(new Error('Enter the customer mobile number (10 digits)')))
      .toContain('mobile number');
  });
});

describe('rowsToState mapping', () => {
  it('employee rows contain no cost data anywhere', () => {
    const state = rowsToState(baseRows());
    expect(state.settings.shopName).toBe('RTC Hardware');
    expect(state.settings.nextEstimateSeq).toBe(4);
    expect(state.categories).toEqual(['Asian paints', 'F cpvc', 'BRUSH']);
    expect(state.products[0].code).toBe('101');
    expect(state.products[0].avgCost).toBe(0);
    expect(state.products[0].openingCost).toBe(0);
    expect(state.sales[0].items[0].avgCost).toBe(0);
    expect(state.movements[0].rate).toBeNull();
    expect(state.estimates?.[0].estimateNo).toBe('EST-0003');
    expect(state.estimates?.[0].conversionBasis).toBe('current');
    expect(state.sales[0].estimateId).toBe('e1');
  });

  it('owner cost rows map into product/sale/movement costs', () => {
    const rows = baseRows();
    rows.productCosts = [{
      product_id: 'p1', opening_stock: 40, opening_cost: 350, avg_cost: 360,
    }];
    rows.saleItemCosts = [{ sale_item_id: 'si1', avg_cost: 360 }];
    rows.movementRates = [{ movement_id: 'm1', rate: 360 }];
    const state = rowsToState(rows);
    expect(state.products[0].avgCost).toBe(360);
    expect(state.products[0].openingCost).toBe(350);
    expect(state.sales[0].items[0].avgCost).toBe(360);
    expect(state.movements[0].rate).toBe(360);
  });

  it('profile mapping never carries a password hash', () => {
    const user = profileToUser({
      id: 'u1', username: 'raju', display_name: 'Raju Kumar',
      role: 'employee', active: false,
    });
    expect(user).toEqual({
      id: 'u1', name: 'Raju Kumar', username: 'raju', passwordHash: '',
      role: 'employee', active: false,
    });
  });
});
