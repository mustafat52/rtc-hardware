import { describe, expect, it } from 'vitest';
import {
  addEstimate,
  addProduct,
  addSale,
  billShareText,
  emptyState,
  estimateShareText,
  normalizeState,
  todayStr,
  type State,
} from '../src/store';
import { plainError, rowsToState } from '../src/backend';
import appSource from '../src/App.tsx?raw';
import freshSql from '../supabase/migrations/0001_secure_backend.sql?raw';
import upgradeSql from '../supabase/migrations/0005_order_prefix.sql?raw';

function shopWithOrder(): { state: State; sale: State['sales'][number] } {
  let s = emptyState();
  s = addProduct(s, {
    name: 'Asian Paints Apex 10L', code: '101', category: 'Asian paints',
    brand: 'Asian Paints', unit: 'pcs', sellingPrice: 2500,
    openingStock: 10, openingCost: 2000,
  });
  const res = addSale(s, {
    customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
    items: [{ productId: s.products[0].id, qty: 2, rate: 2500 }],
    discount: 0, paid: 5000, paymentMode: 'Cash', createdBy: 'owner',
  });
  return { state: res.state, sale: res.sale };
}

describe('order wording and ORD- prefix', () => {
  it('default prefix is ORD- and first order is ORD-0001', () => {
    expect(emptyState().settings.invoicePrefix).toBe('ORD-');
    const { state, sale } = shopWithOrder();
    expect(sale.billNo).toBe('ORD-0001');
    expect(state.movements.some((m) => m.ref === 'Order ORD-0001')).toBe(true);
  });

  it('WhatsApp/copy order text: RTC Hardware, ESTIMATE below, no invoice/INV', () => {
    const { state, sale } = shopWithOrder();
    const text = billShareText(state, sale);
    const lines = text.split('\n');
    expect(lines[0]).toBe('*RTC Hardware*');
    expect(lines[1]).toBe('*ESTIMATE*');
    expect(text).toContain('Order ORD-0001');
    expect(text.toLowerCase()).not.toContain('invoice');
    expect(text).not.toContain('INV-');
  });

  it('WhatsApp/copy estimate text: same heading, EST- numbering kept', () => {
    let s = emptyState();
    s = addProduct(s, {
      name: 'Lock', code: '7', category: 'LOCK', brand: '', unit: 'pcs',
      sellingPrice: 500, openingStock: 5, openingCost: 300,
    });
    const res = addEstimate(s, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: s.products[0].id, qty: 1, rate: 500 }],
      discount: 0, validityDays: 7, createdBy: 'owner',
    });
    expect(res.estimate.estimateNo).toBe('EST-0001');
    const text = estimateShareText(res.state, res.estimate);
    const lines = text.split('\n');
    expect(lines[0]).toBe('*RTC Hardware*');
    expect(lines[1]).toBe('*ESTIMATE*');
    expect(text).toContain('Estimate EST-0001');
    expect(text.toLowerCase()).not.toContain('invoice');
  });

  it('old backup with INV- default becomes ORD-, custom prefix and sequence kept', () => {
    const old = JSON.parse(JSON.stringify(emptyState())) as State;
    old.settings.invoicePrefix = 'INV-';
    old.settings.nextBillSeq = 6;
    const restored = normalizeState(old);
    expect(restored.settings.invoicePrefix).toBe('ORD-');
    expect(restored.settings.nextBillSeq).toBe(6); // next is ORD-0006, no reuse

    const custom = JSON.parse(JSON.stringify(emptyState())) as State;
    custom.settings.invoicePrefix = 'RTC/';
    expect(normalizeState(custom).settings.invoicePrefix).toBe('RTC/');
  });

  it('backend rows: INV- default maps to ORD-, historical numbers kept as printed', () => {
    const rows = (prefix: string) => ({
      profiles: [], categories: [],
      settings: {
        shop_name: 'RTC Hardware', phone: '', address: '', gstin: '',
        invoice_prefix: prefix, default_low_stock: 10, next_bill_seq: 9,
        next_estimate_seq: 1, receipt_size: 'a4', last_backup_at: null,
        setup_dismissed: true, backup_nudge_dismissed_until: null,
      },
      products: [], productCosts: [], suppliers: [], customers: [],
      purchases: [], purchaseItems: [],
      sales: [{
        id: 's1', bill_no: 'INV-0008', customer_id: null,
        customer_name: 'Ramesh', customer_phone: '9820011223',
        date: '2026-12-29', subtotal: 100, discount: 0, total: 100,
        paid: 100, payment_mode: 'Cash', status: 'active',
        created_by_name: 'owner', edited_at: null, estimate_id: null,
      }],
      saleItems: [], saleItemCosts: [], estimates: [], estimateItems: [],
      expenses: [], payments: [], movements: [], movementRates: [],
    });
    const migrated = rowsToState(rows('INV-'));
    expect(migrated.settings.invoicePrefix).toBe('ORD-');
    expect(migrated.sales[0].billNo).toBe('INV-0008'); // history not renumbered
    expect(rowsToState(rows('RTC/')).settings.invoicePrefix).toBe('RTC/');
  });

  it('older database error wording is shown as order, never invoice', () => {
    expect(plainError(new Error('Only an active invoice can be deleted')))
      .toBe('Only an active order can be deleted');
    expect(plainError(new Error('This estimate became invoice INV-0008 and cannot be deleted.')))
      .toContain('became order INV-0008');
  });

  it('UI source: Order everywhere, ESTIMATE print heading, no invoice/INV strings', () => {
    expect(appSource).toContain("label: 'New Order'");
    expect(appSource).toContain("label: 'Orders'");
    expect(appSource).toContain('Convert to Order');
    expect(appSource).toContain('<Field label="Order prefix" hint="order numbers like ORD-0001">');
    // Printed order, estimate AND sales return slip carry ESTIMATE heading.
    expect(appSource.match(/<div className="doc-title">ESTIMATE<\/div>/g)).toHaveLength(3);
    // Only the internal settings key invoicePrefix may remain; never rendered.
    expect(appSource.replace(/invoicePrefix/g, '')).not.toMatch(/invoice/i);
    expect(appSource).not.toContain('INV-');
  });

  it('SQL: fresh 0001 defaults ORD-; 0005 changes only the old default, never renumbers', () => {
    expect(freshSql).toContain("invoice_prefix text not null default 'ORD-'");
    expect(freshSql).not.toContain("default 'INV-'");
    expect(upgradeSql).toMatch(/upper\(trim\(invoice_prefix\)\) in \('INV-', 'INV'\)/);
    expect(upgradeSql).toContain("alter column invoice_prefix set default 'ORD-'");
    expect(upgradeSql).not.toMatch(/update public\.sales\s+set bill_no/i);
    expect(upgradeSql).toContain('old_inv_numbers_kept_in_history');
  });
});
