import { describe, expect, it } from 'vitest';
import {
  addProduct,
  addPurchase,
  addSale,
  adjustStock,
  editOpeningCost,
  emptyState,
  profitLoss,
  todayStr,
  voidPurchase,
} from '../src/store';
import appSource from '../src/App.tsx?raw';
import backendSource from '../src/backend.ts?raw';
import freshSql from '../supabase/migrations/0001_secure_backend.sql?raw';
import upgradeSql from '../supabase/migrations/0008_edit_opening_stock_price.sql?raw';

// Mustafa 1 Jan 2027: "he also needs an option to edit the opening
// stock price per piece too" (owner, Edit Product). Changing it
// recomputes average from opening + active purchases; past orders
// keep their cost snapshots. Employee never sees the field on Edit
// and is rejected by the server RPC.

function hqProduct(openingStock = 2, openingCost = 500) {
  const s = addProduct(emptyState(), {
    name: 'HQ 13 4 LTR', code: '201', category: 'Asian paints', brand: '',
    unit: 'pcs', sellingPrice: 560, openingStock, openingCost,
  });
  return { s, pid: s.products[0].id };
}

describe('edit opening stock price (owner)', () => {
  it('no purchases: opening 2 @ ₹500, stock 4 after adjustment, edit to ₹550 → avg ₹550, value ₹2,200', () => {
    const { s, pid } = hqProduct(2, 500);
    let state = adjustStock(s, pid, 2, 'found in godown');
    expect(state.products[0].stock).toBe(4);
    expect(state.products[0].avgCost).toBe(500);

    state = editOpeningCost(state, pid, 550);
    const p = state.products[0];
    expect(p.openingStock).toBe(2); // qty untouched
    expect(p.openingCost).toBe(550);
    expect(p.stock).toBe(4);
    expect(p.avgCost).toBe(550);
    expect(p.stock * p.avgCost).toBe(2200);
    // Audit movement: qty 0, new price in the (owner-only) rate.
    const audit = state.movements[state.movements.length - 1];
    expect(audit.ref).toBe('Opening stock price changed');
    expect(audit.qty).toBe(0);
    expect(audit.rate).toBe(550);
    expect(audit.note).toBe('');
  });

  it('with purchase: opening 10 @ ₹500 + purchase 10 @ ₹600 (avg ₹550), edit opening to ₹400 → avg ₹500', () => {
    const { s, pid } = hqProduct(10, 500);
    let state = addPurchase(s, {
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 600 }],
      discount: 0, paid: 6000, paymentMode: 'Cash', createdBy: 'owner',
    }).state;
    expect(state.products[0].avgCost).toBe(550);

    state = editOpeningCost(state, pid, 400);
    // (10×400 + 10×600) / 20 = 500
    expect(state.products[0].avgCost).toBe(500);
    expect(state.products[0].stock).toBe(20);
    expect(state.products[0].stock * state.products[0].avgCost).toBe(10000);
  });

  it('void/deleted purchases do not enter the formula; sales do not either', () => {
    const { s, pid } = hqProduct(10, 500);
    let state = addPurchase(s, {
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 600 }],
      discount: 0, paid: 6000, paymentMode: 'Cash', createdBy: 'owner',
    }).state;
    state = voidPurchase(state, state.purchases[0].id);
    state = addSale(state, {
      customerName: '', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 3, rate: 560 }],
      discount: 0, paid: 1680, paymentMode: 'Cash', createdBy: 'employee',
    }).state;
    state = editOpeningCost(state, pid, 400);
    expect(state.products[0].avgCost).toBe(400);
    expect(state.products[0].stock).toBe(7);
  });

  it('past order profit snapshot is unchanged by the edit', () => {
    const { s, pid } = hqProduct(10, 500);
    let state = addSale(s, {
      customerName: '', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 2, rate: 560 }],
      discount: 0, paid: 1120, paymentMode: 'Cash', createdBy: 'employee',
    }).state;
    const before = profitLoss(state, todayStr(), todayStr());
    expect(state.sales[0].items[0].avgCost).toBe(500);
    expect(before.cogs).toBe(1000);
    expect(before.grossProfit).toBe(120);

    state = editOpeningCost(state, pid, 550);
    expect(state.products[0].avgCost).toBe(550);
    expect(state.sales[0].items[0].avgCost).toBe(500); // snapshot kept
    const after = profitLoss(state, todayStr(), todayStr());
    expect(after.cogs).toBe(1000);
    expect(after.grossProfit).toBe(120);
  });

  it('validation: negative rejected, zero allowed (blank in the form = ₹0, as on Add)', () => {
    const { s, pid } = hqProduct(2, 500);
    expect(() => editOpeningCost(s, pid, -1)).toThrow();
    expect(() => editOpeningCost(s, pid, Number.NaN)).toThrow();
    const zeroed = editOpeningCost(s, pid, 0);
    expect(zeroed.products[0].openingCost).toBe(0);
    expect(zeroed.products[0].avgCost).toBe(0);
    // Unchanged price: no audit movement added.
    const same = editOpeningCost(s, pid, 500);
    expect(same.movements).toHaveLength(s.movements.length);
    expect(same.products[0].avgCost).toBe(500);
  });

  it('UI: field on Add for both roles, on Edit for owner only, with the past-orders hint', () => {
    // Create block (both roles) + owner edit block = two fields.
    expect(appSource.match(/label="Opening stock price \/ pc"/g)).toHaveLength(2);
    // One-line row (Mustafa: "make this in one line"): qty + price share
    // an opening-row on Add and Edit, labels never wrap, hints sit below.
    expect(appSource.match(/className="opening-row span2"/g)).toHaveLength(2);
    expect(appSource.match(/className="field-helper opening-hint span2"/g)).toHaveLength(2);
    expect(appSource).not.toContain('hint="entered when product was added"');
    expect(appSource).toContain('{product && isOwner && (');
    expect(appSource).toContain(
      'Changing this updates average price and stock value. Past orders stay as they were.',
    );
    // Sent only when the owner actually changed it.
    expect(appSource).toContain('isOwner && num(openingCost) !== product.openingCost');
    expect(backendSource).toContain("rpc('update_opening_cost'");
  });

  it('SQL: owner-only RPC with opening + active-purchases formula in 0001 and 0008', () => {
    for (const sql of [freshSql, upgradeSql]) {
      expect(sql).toContain('create or replace function public.update_opening_cost(');
      const fn = sql.slice(sql.indexOf('create or replace function public.update_opening_cost('));
      expect(fn).toContain('v_me := public.require_owner();');
      expect(fn).toContain("pu.status = 'active'");
      expect(fn).toContain('v_cost.opening_stock * v_new_cost + coalesce(sum(pi.qty * pi.rate), 0)');
      expect(fn).toContain("'Opening stock price changed'");
      expect(sql).toContain(
        'grant execute on function public.update_opening_cost(uuid,numeric) to authenticated;',
      );
      expect(sql).toContain(
        'revoke all on function public.update_opening_cost(uuid,numeric) from public, anon;',
      );
    }
    // Cost table itself stays owner-only (employee direct update blocked by RLS).
    expect(freshSql).toContain('create policy product_costs_owner on public.product_costs');
  });
});
