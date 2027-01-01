import { describe, expect, it } from 'vitest';
import {
  addProduct,
  allCategories,
  archiveProduct,
  deleteCategory,
  emptyState,
  homeSummary,
  importProducts,
  isLowStock,
  lowStockProducts,
  lowStockThreshold,
  normalizeState,
  parseProductCsv,
  reorderListText,
  todayStr,
  IMPORT_TEMPLATE,
  type State,
} from '../src/store';
import { rowsToState } from '../src/backend';
import freshSql from '../supabase/migrations/0001_secure_backend.sql?raw';
import upgradeSql from '../supabase/migrations/0004_low_stock_threshold_category_delete.sql?raw';

function shopWith(stocks: number[]): State {
  let s = emptyState();
  stocks.forEach((stock, i) => {
    s = addProduct(s, {
      name: `Item ${i + 1}`, code: `${100 + i}`, category: 'KING', brand: '',
      unit: 'pcs', sellingPrice: 100, openingStock: stock, openingCost: 60,
    });
  });
  return s;
}

describe('shop-wide low-stock threshold', () => {
  it('defaults to 10 and the boundary stock = threshold counts as low', () => {
    const s = shopWith([10, 11, 0, 25]);
    expect(lowStockThreshold(s)).toBe(10);
    expect(isLowStock(s.products[0], 10)).toBe(true); // exactly 10 -> low
    expect(isLowStock(s.products[1], 10)).toBe(false); // 11 -> fine
    expect(lowStockProducts(s).map((p) => p.code)).toEqual(['102', '100']); // 0 then 10
    expect(homeSummary(s, todayStr(), true).lowStockCount).toBe(2);
    expect(homeSummary(s, todayStr(), false).lowStockCount).toBe(2);
  });

  it('owner changing the threshold re-evaluates everywhere immediately', () => {
    const s = shopWith([4, 7, 10, 11]);
    expect(lowStockProducts(s)).toHaveLength(3); // <= 10
    const lowered: State = { ...s, settings: { ...s.settings, defaultLowStock: 5 } };
    expect(lowStockProducts(lowered).map((p) => p.stock)).toEqual([4]);
    expect(homeSummary(lowered, todayStr(), true).lowStockCount).toBe(1);
    expect(reorderListText(lowered)).toContain('Item 1');
    expect(reorderListText(lowered)).not.toContain('Item 2');
    const raised: State = { ...s, settings: { ...s.settings, defaultLowStock: 11 } };
    expect(lowStockProducts(raised)).toHaveLength(4);
  });

  it('archived products never count as low', () => {
    let s = shopWith([2, 3]);
    s = archiveProduct(s, s.products[0].id);
    expect(lowStockProducts(s)).toHaveLength(1);
  });

  it('adding a product needs no alert field and stores none', () => {
    const s = shopWith([5]);
    expect('lowStockQty' in s.products[0]).toBe(false);
    expect(isLowStock(s.products[0], lowStockThreshold(s))).toBe(true);
  });

  it('old CSV with a low stock alert column still imports, value ignored', () => {
    const csv = [
      'name,code,category,brand,unit,selling price,opening stock,opening cost,low stock alert',
      'Old Sheet Paint,201,Asian paints,,pcs,500,8,300,999',
      'Old Sheet Pipe,202,F cpvc,,pcs,200,30,120,not-a-number',
    ].join('\n');
    const rows = parseProductCsv(csv);
    expect(rows.every((r) => !r.error)).toBe(true);
    const { state, summary } = importProducts(emptyState(), rows, 'skip');
    expect(summary.added).toBe(2);
    expect(summary.errors).toEqual([]);
    // 999 in the sheet must not make stock 8 "low" beyond the shop rule,
    // and stock 30 is not low even though the sheet column was garbage.
    expect(lowStockProducts(state).map((p) => p.code)).toEqual(['201']);
    expect(IMPORT_TEMPLATE).not.toContain('low stock');
  });

  it('old backup: per-product alert dropped, shop threshold kept/defaulted', () => {
    const s = shopWith([8, 30]);
    const oldBackup = JSON.parse(JSON.stringify(s)) as State;
    (oldBackup.products[0] as unknown as Record<string, unknown>).lowStockQty = 999;
    (oldBackup.products[1] as unknown as Record<string, unknown>).lowStockQty = 999;
    oldBackup.settings.defaultLowStock = 5;
    const restored = normalizeState(oldBackup);
    expect(restored.settings.defaultLowStock).toBe(5);
    expect(restored.products.every((p) => !('lowStockQty' in p))).toBe(true);
    expect(lowStockProducts(restored)).toHaveLength(0); // 8 and 30 both > 5

    const noThreshold = JSON.parse(JSON.stringify(s)) as State;
    delete (noThreshold.settings as Partial<State['settings']>).defaultLowStock;
    expect(normalizeState(noThreshold).settings.defaultLowStock).toBe(10);
  });

  it('backend rows: settings threshold mapped, legacy column ignored', () => {
    const state = rowsToState({
      profiles: [], categories: [{ name: 'KING', sort_order: 7 }],
      settings: {
        shop_name: 'RTC Hardware', phone: '', address: '', gstin: '',
        invoice_prefix: 'INV-', default_low_stock: 5, next_bill_seq: 1,
        next_estimate_seq: 1, receipt_size: 'a4', last_backup_at: null,
        setup_dismissed: true, backup_nudge_dismissed_until: null,
      },
      products: [{
        id: 'p1', name: 'Lock', code: '1', category: 'LOCK', brand: '',
        unit: 'pcs', selling_price: 100, stock: 8, low_stock_qty: 999,
        archived: false,
      }],
      productCosts: [], suppliers: [], customers: [], purchases: [],
      purchaseItems: [], sales: [], saleItems: [], saleItemCosts: [],
      estimates: [], estimateItems: [], expenses: [], payments: [],
      movements: [], movementRates: [],
    });
    expect(state.settings.defaultLowStock).toBe(5);
    expect('lowStockQty' in state.products[0]).toBe(false);
    expect(lowStockProducts(state)).toHaveLength(0); // stock 8 > threshold 5
  });
});

describe('delete categories', () => {
  it('deletes an unused category; dropdown list updates', () => {
    const s = deleteCategory(emptyState(), 'BRUSH');
    expect(allCategories(s)).not.toContain('BRUSH');
    expect(allCategories(s)).toHaveLength(13);
  });

  it('refuses to orphan products without a move-to category', () => {
    const s = shopWith([5, 6]); // both KING
    expect(() => deleteCategory(s, 'KING')).toThrow(/2 products use this category/);
    expect(() => deleteCategory(s, 'KING', 'KING')).toThrow(/different category/);
    expect(() => deleteCategory(s, 'KING', 'No Such Category')).toThrow(/does not exist/);
    expect(allCategories(s)).toContain('KING'); // unchanged
  });

  it('moves every product (archived included) then deletes, exact counts', () => {
    let s = shopWith([5, 6, 7]); // 3 in KING
    s = addProduct(s, {
      name: 'Brush Item', code: '900', category: 'BRUSH', brand: '',
      unit: 'pcs', sellingPrice: 50, openingStock: 3, openingCost: 20,
    });
    s = archiveProduct(s, s.products[2].id); // archived KING product moves too
    const after = deleteCategory(s, 'KING', 'BRUSH');
    expect(allCategories(after)).not.toContain('KING');
    expect(after.products.filter((p) => p.category === 'BRUSH')).toHaveLength(4);
    expect(after.products.filter((p) => p.category === 'KING')).toHaveLength(0);
    expect(after.products).toHaveLength(4); // nothing lost
  });

  it('seeded RTC categories are deletable like any other', () => {
    const s = deleteCategory(emptyState(), 'Asian paints');
    expect(allCategories(s)).not.toContain('Asian paints');
  });

  it('last remaining category cannot be deleted', () => {
    let s = emptyState();
    for (const c of [...allCategories(s)].slice(1)) s = deleteCategory(s, c);
    expect(allCategories(s)).toHaveLength(1);
    expect(() => deleteCategory(s, allCategories(s)[0])).toThrow(/at least one category/);
  });

  it('server enforces owner-only delete + threshold settings (SQL guard)', () => {
    const fresh = freshSql;
    const upgrade = upgradeSql;
    for (const sql of [fresh, upgrade]) {
      expect(sql).toContain('create or replace function public.delete_category(');
      expect(sql).toContain('p_move_to text default null');
      const fn = sql.slice(sql.indexOf('function public.delete_category'));
      expect(fn.slice(0, 400)).toContain('require_owner()');
      expect(sql).toContain('p_low_stock_qty numeric default null');
    }
    // Settings write policy is owner-only; employees only read.
    expect(fresh).toContain('create policy settings_update');
    expect(fresh).toMatch(/settings_update[\s\S]{0,160}is_owner\(\)/);
    expect(fresh).toContain('default_low_stock numeric(12,2) not null default 10');
  });
});
