import { describe, expect, it } from 'vitest';
import { addProduct, emptyState } from '../src/store';
import { rowsToState } from '../src/backend';
import appSource from '../src/App.tsx?raw';
import freshSql from '../supabase/migrations/0001_secure_backend.sql?raw';
import upgradeSql from '../supabase/migrations/0007_employee_opening_stock_price.sql?raw';

// Mustafa 1 Jan 2027: employee Add Product was missing the
// "Opening stock price per piece" field. The employee can now write
// it on create; reading average cost / stock value back stays
// owner-only.

describe('employee opening stock price', () => {
  it('product added with opening 5 @ ₹500 gives avg ₹500 and stock value ₹2,500', () => {
    const s = addProduct(emptyState(), {
      name: 'HQ 13 4 LTR', code: '201', category: 'Asian paints', brand: '',
      unit: 'pcs', sellingPrice: 560, openingStock: 5, openingCost: 500,
    });
    const p = s.products[0];
    expect(p.stock).toBe(5);
    expect(p.openingCost).toBe(500);
    expect(p.avgCost).toBe(500);
    expect(p.stock * p.avgCost).toBe(2500);
  });

  it('blank/zero opening price behaves as before (avg 0 until first purchase)', () => {
    const s = addProduct(emptyState(), {
      name: 'Brush 2 inch', code: '202', category: 'BRUSH', brand: '',
      unit: 'pcs', sellingPrice: 90, openingStock: 5, openingCost: 0,
    });
    expect(s.products[0].avgCost).toBe(0);
    expect(() => addProduct(emptyState(), {
      name: 'Bad', code: '203', category: 'BRUSH', brand: '',
      unit: 'pcs', sellingPrice: 90, openingStock: 5, openingCost: -1,
    })).toThrow();
  });

  it('employee payload carries no cost back; owner payload does', () => {
    const rows = {
      profiles: [{
        id: 'employee-id', username: 'employee', display_name: 'Counter Staff',
        role: 'employee' as const, active: true,
      }],
      categories: [{ name: 'Asian paints', sort_order: 1 }],
      settings: null,
      products: [{
        id: 'p1', name: 'HQ 13 4 LTR', code: '201', category: 'Asian paints',
        brand: '', unit: 'pcs', selling_price: 560, stock: 5,
        low_stock_qty: 10, archived: false,
      }],
      // Employee fetch: product_costs is owner-only, so no rows arrive.
      productCosts: [] as Record<string, unknown>[],
      suppliers: [], customers: [], purchases: [], purchaseItems: [],
      sales: [], saleItems: [], saleItemCosts: [], estimates: [],
      estimateItems: [], expenses: [], payments: [], movements: [],
      movementRates: [] as Record<string, unknown>[],
    };
    const employeeState = rowsToState(rows as never);
    expect(employeeState.products[0].avgCost).toBe(0);
    expect(employeeState.products[0].openingCost).toBe(0);
    expect(JSON.stringify(employeeState.products)).not.toContain('500');

    const ownerRows = {
      ...rows,
      productCosts: [{
        product_id: 'p1', opening_stock: 5, opening_cost: 500, avg_cost: 500,
      }],
    };
    const ownerState = rowsToState(ownerRows as never);
    expect(ownerState.products[0].avgCost).toBe(500);
    expect(ownerState.products[0].stock * ownerState.products[0].avgCost).toBe(2500);
  });

  it('form shows the field to both roles on Add; on Edit owner only', () => {
    expect(appSource).toContain('label="Opening stock price / pc"');
    expect(appSource).toContain('ariaLabel="Opening stock price per piece"');
    // Add: not owner-gated, and the typed value is sent for both roles.
    expect(appSource).not.toContain('openingCost: isOwner ? num(openingCost) : 0');
    expect(appSource).not.toContain('!product && isOwner && (!isValidNumberText(openingCost)');
    // Add (backend + local) plus owner-edit change paths.
    expect(appSource.match(/openingCost: num\(openingCost\)/g)).toHaveLength(3);
    // First field lives inside the create block (both roles); the
    // second inside the owner-only edit block.
    const createBlock = appSource.indexOf('{!product && (');
    const field = appSource.indexOf('label="Opening stock price / pc"');
    expect(createBlock).toBeGreaterThan(-1);
    expect(field).toBeGreaterThan(createBlock);
    const editBlock = appSource.indexOf('{product && isOwner && (');
    const editField = appSource.indexOf('label="Opening stock price / pc"', field + 1);
    expect(editBlock).toBeGreaterThan(field);
    expect(editField).toBeGreaterThan(editBlock);
  });

  it('SQL: create_product no longer zeroes employee cost; cost table stays owner-only', () => {
    for (const sql of [freshSql, upgradeSql]) {
      expect(sql).not.toContain("if v_me.role <> 'owner' then v_cost := 0; end if;");
      expect(sql).toContain('insert into public.product_costs (product_id, opening_stock, opening_cost, avg_cost)');
    }
    expect(freshSql).toContain('create policy product_costs_owner on public.product_costs');
    expect(freshSql).toContain('using (public.is_owner()) with check (public.is_owner())');
  });
});
