import { describe, expect, it } from 'vitest';
import {
  addProduct,
  addPurchase,
  emptyState,
  importProducts,
  parseProductCsv,
  productByExactCode,
  purchaseRatePrefill,
  searchProducts,
  type State,
} from '../src/store';
import appSource from '../src/App.tsx?raw';

function shopState(): State {
  let s = emptyState();
  s = addProduct(s, {
    name: 'Wall Paint 10L', code: '101', category: 'Asian paints', brand: 'Asian Paints',
    unit: 'pcs', sellingPrice: 2650, openingStock: 5, openingCost: 2000,
  });
  s = addProduct(s, {
    name: 'CPVC Pipe 1 inch', code: '104', category: 'F cpvc', brand: '',
    unit: 'pcs', sellingPrice: 340, openingStock: 0, openingCost: 0,
  });
  const paint = s.products.find((p) => p.code === '101')!;
  s = addPurchase(s, {
    supplierName: 'Patel', supplierPhone: '9876543210', date: '2026-12-20', billNo: 'PB-1',
    items: [{ productId: paint.id, qty: 10, rate: 2100 }],
    discount: 0, paid: 21000, paymentMode: 'Cash', createdBy: 'Shop Owner',
  }).state;
  s = addPurchase(s, {
    supplierName: 'Patel', supplierPhone: '9876543210', date: '2026-12-28', billNo: 'PB-2',
    items: [{ productId: paint.id, qty: 4, rate: 2250 }],
    discount: 0, paid: 9000, paymentMode: 'Cash', createdBy: 'Counter Staff',
  }).state;
  return s;
}

describe('purchase code-first entry', () => {
  it('exact code fills the product; partial/unknown/archived codes do not guess', () => {
    const s = shopState();
    expect(productByExactCode(s.products, '101')?.name).toBe('Wall Paint 10L');
    expect(productByExactCode(s.products, ' 101 ')?.code).toBe('101');
    expect(productByExactCode(s.products, '10')).toBeUndefined();
    expect(productByExactCode(s.products, '999')).toBeUndefined();
    expect(productByExactCode(s.products, '')).toBeUndefined();
    const archived = s.products.map((p) => (p.code === '104' ? { ...p, archived: true } : p));
    expect(productByExactCode(archived, '104')).toBeUndefined();
  });

  it('rate prefills with the last purchase rate, blank when never purchased', () => {
    const s = shopState();
    const paint = s.products.find((p) => p.code === '101')!;
    const pipe = s.products.find((p) => p.code === '104')!;
    expect(purchaseRatePrefill(s, paint.id)).toBe('2250');
    // Never purchased: blank, not the selling price (340) or opening cost.
    expect(purchaseRatePrefill(s, pipe.id)).toBe('');
  });

  it('partial code and name search still find products for the name field', () => {
    const s = shopState();
    expect(searchProducts(s.products, '10').map((p) => p.code)).toContain('101');
    expect(searchProducts(s.products, 'cpvc pipe')[0]?.code).toBe('104');
    expect(searchProducts(s.products, 'wall')[0]?.code).toBe('101');
  });

  it('UI: Code box auto-fills name, unknown code is plain, Enter flows Code → Qty → Rate → next code', () => {
    const rows = appSource.slice(
      appSource.indexOf('function ItemRows('),
      appSource.indexOf('function rowsToItems'),
    );
    expect(rows).toContain('item-code-${mode}-${i}');
    expect(rows).toContain('<label>Code</label>');
    expect(rows).toContain('productByExactCode(state.products, code)');
    expect(rows).toContain('label: productDisplayName(product)');
    expect(rows).toContain('rate: defaultRateFor(product)');
    expect(rows).toContain('purchaseRatePrefill(state, product.id)');
    expect(rows).toContain('No product with code {row.code!.trim()}. Search by name');
    expect(rows).toContain("placeholder={isPurchase ? 'Search product name…' : undefined}");
    // Enter: empty code -> Discount, known code -> Qty, unknown -> name search.
    expect(rows).toContain('else if (!row.code?.trim() && !row.label.trim()) focusDiscount();');
    expect(rows).toContain('else if (product) focusQty(i);');
    expect(rows).toContain('else focusProductSearch(i);');
    // Rate + Enter adds the next row and lands on its Code box.
    expect(rows).toContain('`item-code-${mode}-${rows.length}`');
    // Duplicate product in another row is called out, not silently merged.
    expect(rows).toContain('Same product is already in row {duplicateRow + 1}.');
    // Employee rate is no longer blanked: purchase rates are visible to both.
    expect(rows).not.toContain('employee types rate from supplier bill');
  });

  it('edit / repeat / reorder purchase rows open with code + name filled', () => {
    expect(appSource).toContain('normalizePurchaseRows(');
    expect(appSource).toContain("code: prod?.code || '', productId: prod?.id, label: prod ? productDisplayName(prod) : it.productName");
    expect(appSource).toContain('code: product.code, productId: product.id, label: productDisplayName(product)');
    // Repeat purchase keeps the rate for employee too.
    expect(appSource).not.toContain('rate: isOwner ? String(it.rate) : \'\'');
  });
});

describe('no Brand field on Add/Edit Product', () => {
  it('form has no Brand input; stored brand is preserved on edit', () => {
    const form = appSource.slice(
      appSource.indexOf('function ProductFormModal'),
      appSource.indexOf('function Products('),
    );
    expect(form).not.toContain('label="Brand"');
    expect(form).not.toContain('setBrand');
    expect(form).toContain('const existingBrand = product?.brand || \'\';');
    expect(form).toContain('brand: existingBrand,');
  });

  it('product saves without a brand; old brand data still searches and imports', () => {
    const s = shopState();
    const pipe = s.products.find((p) => p.code === '104')!;
    expect(pipe.brand).toBe('');
    // Search by a brand stored earlier still works.
    expect(searchProducts(s.products, 'asian paints')[0]?.code).toBe('101');
    // CSV brand column remains accepted and stored.
    const csv = [
      'name,code,category,brand,unit,selling price,opening stock,opening cost',
      'Tap,901,LOCK,Supreme,pcs,500,4,300',
    ].join('\n');
    const { state, summary } = importProducts(emptyState(), parseProductCsv(csv), 'skip');
    expect(summary.added).toBe(1);
    expect(state.products[0].brand).toBe('Supreme');
  });
});
