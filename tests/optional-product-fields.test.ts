import { describe, expect, it } from 'vitest';
import {
  addProduct,
  addPurchase,
  addSale,
  DASH,
  emptyState,
  importProducts,
  normalizeState,
  parseProductCsv,
  productBillLabel,
  productDisplayName,
  profitLoss,
  reorderListText,
  searchProducts,
  todayStr,
  updateProduct,
} from '../src/store';
import { rowsToState } from '../src/backend';
import appSource from '../src/App.tsx?raw';
import freshSql from '../supabase/migrations/0001_secure_backend.sql?raw';
import upgradeSql from '../supabase/migrations/0010_optional_product_fields.sql?raw';

// Mustafa 2 Jan 2027: Add Product — no column compulsory. Staff may
// not know some details, but adding stock is important. Whatever is
// not entered shows a dash on the product card and can be added later.

const blank = {
  name: '', code: '', category: '', brand: '', unit: '',
  sellingPrice: 0, openingStock: 0, openingCost: 0,
};

describe('optional product fields', () => {
  it('saves with only opening qty — stock goes in, details blank', () => {
    const s = addProduct(emptyState(), { ...blank, openingStock: 10 });
    const p = s.products[0];
    expect(p.stock).toBe(10);
    expect(p.name).toBe('');
    expect(p.code).toBe('');
    expect(p.category).toBe(''); // not forced to first category
    expect(p.unit).toBe('pcs');
    expect(p.sellingPrice).toBe(0);
    expect(productDisplayName(p)).toBe(DASH);
    expect(productBillLabel(p)).toBe(DASH);
  });

  it('saves with only code, and only name', () => {
    let s = addProduct(emptyState(), { ...blank, code: '777', openingStock: 3 });
    expect(s.products[0].code).toBe('777');
    expect(productBillLabel(s.products[0])).toBe('Code 777');
    s = addProduct(s, { ...blank, name: 'Mystery Item' });
    expect(s.products[1].name).toBe('Mystery Item');
    expect(s.products[1].stock).toBe(0);
  });

  it('blank everything except qty, twice — blank codes never clash', () => {
    let s = addProduct(emptyState(), { ...blank, openingStock: 5 });
    s = addProduct(s, { ...blank, openingStock: 7 });
    expect(s.products).toHaveLength(2);
    expect(s.products.map((p) => p.stock)).toEqual([5, 7]);
  });

  it('duplicate entered code still blocked; negatives still blocked', () => {
    const s = addProduct(emptyState(), { ...blank, code: '101' });
    expect(() => addProduct(s, { ...blank, code: '101' })).toThrow(/already used/);
    expect(() => addProduct(s, { ...blank, sellingPrice: -5 })).toThrow(/negative/);
    expect(() => addProduct(s, { ...blank, openingStock: -1 })).toThrow();
    // Unknown category still cannot be invented from Add Product.
    expect(() => addProduct(s, { ...blank, category: 'Sanitary' }))
      .toThrow(/does not exist/);
  });

  it('edit fills missing details later, and can clear them back to dash', () => {
    let s = addProduct(emptyState(), { ...blank, openingStock: 10 });
    const id = s.products[0].id;
    s = updateProduct(s, id, {
      name: 'HQ 13 4 LTR', code: '201', category: 'Asian paints', sellingPrice: 560,
    });
    expect(s.products[0].name).toBe('HQ 13 4 LTR');
    expect(s.products[0].category).toBe('Asian paints');
    expect(s.products[0].sellingPrice).toBe(560);
    expect(s.products[0].stock).toBe(10);
    s = updateProduct(s, id, { name: '', category: '', sellingPrice: 0 });
    expect(s.products[0].name).toBe('');
    expect(s.products[0].category).toBe('');
    expect(productDisplayName(s.products[0])).toBe(DASH);
  });

  it('order + purchase work with missing name/price; bill label is code/dash', () => {
    let s = addProduct(emptyState(), { ...blank, code: '777', openingStock: 10 });
    const pid = s.products[0].id;
    // Search finds it by code and by category once filled.
    expect(searchProducts(s.products, '777')[0].id).toBe(pid);
    const sale = addSale(s, {
      customerName: '', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 2, rate: 100 }], // manual rate, no selling price
      discount: 0, paid: 200, paymentMode: 'Cash', createdBy: 'employee',
    });
    s = sale.state;
    expect(s.products[0].stock).toBe(8);
    expect(sale.sale.items[0].productName).toBe('Code 777');
    expect(reorderListText(s)).toContain('— (777)'); // dash name, code identifies it
    const purchase = addPurchase(s, {
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 5, rate: 60 }],
      discount: 0, paid: 300, paymentMode: 'Cash', createdBy: 'employee',
    });
    s = purchase.state;
    expect(s.products[0].stock).toBe(13);
    expect(purchase.purchase.items[0].productName).toBe('Code 777');
    // Reports/reorder never crash on blank name/category.
    const pl = profitLoss(s, todayStr(), todayStr());
    expect(pl.categorySales[0].category).toBe(DASH);
    expect(pl.topProducts[0].name).toBe('Code 777');
  });

  it('CSV: blank name/code/category/price import; update blanks keep known details', () => {
    const csv = [
      'name,code,category,brand,unit,selling price,opening stock,opening cost',
      ',,, ,pcs,,10,',
      'Only Code,888,,,,,4,',
    ].join('\n');
    const rows = parseProductCsv(csv);
    expect(rows.every((r) => !r.error)).toBe(true);
    const { state, summary } = importProducts(emptyState(), rows, 'skip');
    expect(summary.added).toBe(2);
    expect(state.products[0].stock).toBe(10);
    expect(state.products[0].category).toBe('');
    expect(state.products[1].code).toBe('888');
    // Update sheet with blanks does not wipe a known product.
    let s = addProduct(emptyState(), {
      name: 'Paint', code: '101', category: 'Asian paints', brand: '',
      unit: 'pcs', sellingPrice: 500, openingStock: 2, openingCost: 300,
    });
    const upd = parseProductCsv(
      'name,code,category,brand,unit,selling price,opening stock,opening cost\n,101,,,,,9,',
    );
    s = importProducts(s, upd, 'update').state;
    expect(s.products[0].name).toBe('Paint');
    expect(s.products[0].category).toBe('Asian paints');
    expect(s.products[0].sellingPrice).toBe(500);
    expect(s.products[0].stock).toBe(9);
  });

  it('backup restore keeps incomplete products blank (no forced defaults)', () => {
    const s = addProduct(emptyState(), { ...blank, openingStock: 6 });
    const restored = normalizeState(JSON.parse(JSON.stringify(s)));
    expect(restored.products[0].name).toBe('');
    expect(restored.products[0].category).toBe('');
    expect(restored.products[0].sellingPrice).toBe(0);
    expect(restored.products[0].stock).toBe(6);
  });

  it('backend row mapping keeps blank category/name (employee + owner)', () => {
    const rows = {
      profiles: [{
        id: 'employee-id', username: 'employee', display_name: 'Counter Staff',
        role: 'employee' as const, active: true,
      }],
      categories: [{ name: 'Asian paints', sort_order: 1 }],
      settings: null,
      products: [{
        id: 'p1', name: '', code: '', category: '', brand: '', unit: 'pcs',
        selling_price: 0, stock: 10, low_stock_qty: 10, archived: false,
      }],
      productCosts: [] as Record<string, unknown>[],
      suppliers: [], customers: [], purchases: [], purchaseItems: [],
      sales: [], saleItems: [], saleItemCosts: [], estimates: [],
      estimateItems: [], expenses: [], payments: [], movements: [],
      movementRates: [] as Record<string, unknown>[],
    };
    const state = rowsToState(rows as never);
    expect(state.products[0].name).toBe('');
    expect(state.products[0].category).toBe('');
    expect(state.products[0].stock).toBe(10);
  });

  it('UI: form has no required fields; card/detail show dashes', () => {
    const form = appSource.slice(
      appSource.indexOf('function ProductFormModal'),
      appSource.indexOf('function Products('),
    );
    expect(form).not.toContain('required');
    expect(form).not.toContain('Product name is required');
    expect(form).toContain('<option value="">{DASH}</option>');
    expect(form).toContain('Leave anything blank if not known');
    // Card dashes for every missing detail, owner and employee rows.
    expect(appSource).toContain('<div className="p-name">{productDisplayName(p)}</div>');
    expect(appSource).toContain('{p.code ? p.code : DASH}');
    expect(appSource).toContain('{p.sellingPrice > 0 ? fmtMoney(p.sellingPrice) : DASH}');
    expect(appSource).toContain('{p.avgCost > 0 ? fmtMoney(p.avgCost) : DASH}');
    expect(appSource).toContain('p.avgCost > 0 ? fmtMoney(round2(p.stock * p.avgCost)) : DASH');
    // Sale rate stays blank for manual entry when no selling price.
    expect(appSource).toContain("return product.sellingPrice > 0 ? String(product.sellingPrice) : '';");
  });

  it('SQL: fresh 0001 and 0010 both allow blank product details', () => {
    for (const sql of [freshSql, upgradeSql]) {
      expect(sql).not.toContain("raise exception 'Product name is required'");
      expect(sql).not.toContain("raise exception 'Selling price must be more than 0'");
      expect(sql).toContain("v_category := '';");
      expect(sql).toContain('fill_item_product_name');
    }
    expect(freshSql).toContain("name text not null default ''");
    expect(freshSql).toContain('check (selling_price >= 0)');
    expect(upgradeSql).toContain('drop constraint');
    expect(upgradeSql).toContain('products_selling_price_nonnegative');
  });
});
