import { describe, expect, it } from 'vitest';
import {
  activeSalesReturns,
  addProduct,
  addSale,
  addSalesReturn,
  applyCustomerAdvance,
  billDue,
  billShareText,
  customerAdvance,
  dayClosing,
  deleteParty,
  deletePayment,
  deleteSale,
  deleteSalesReturn,
  emptyState,
  homeSummary,
  netOrderTotal,
  normalizeState,
  orderReturnStatus,
  partyDue,
  partySummaries,
  profitLoss,
  returnShareText,
  updatePayment,
  updateSale,
  updateSalesReturn,
  type State,
} from '../src/store';
import { rowsToState } from '../src/backend';
import appSource from '../src/App.tsx?raw';
import freshSql from '../supabase/migrations/0001_secure_backend.sql?raw';
import upgradeSql from '../supabase/migrations/0009_sales_returns.sql?raw';

const D = '2027-01-02';

function shop(): State {
  let s = emptyState();
  s = addProduct(s, {
    name: 'Pipe 1 inch', code: '101', category: 'F cpvc', brand: '',
    unit: 'pcs', sellingPrice: 560, openingStock: 20, openingCost: 500,
  });
  s = addProduct(s, {
    name: 'Elbow', code: '102', category: 'F cpvc', brand: '',
    unit: 'pcs', sellingPrice: 100, openingStock: 20, openingCost: 60,
  });
  return s;
}
const pipe = (s: State) => s.products.find((p) => p.code === '101')!;
const elbow = (s: State) => s.products.find((p) => p.code === '102')!;

describe('sales return exact figures', () => {
  it('10 @560, 10% discount, paid full, return 3 = 1512, stock +3, COGS -1500', () => {
    let s = shop();
    const sale = addSale(s, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: D,
      items: [{ productId: pipe(s).id, qty: 10, rate: 560 }],
      discount: 560, paid: 5040, paymentMode: 'Cash', createdBy: 'owner',
    });
    s = sale.state;
    expect(sale.sale.billNo).toBe('ORD-0001');
    expect(sale.sale.total).toBe(5040);
    expect(pipe(s).stock).toBe(10);
    let pl = profitLoss(s, D, D);
    expect(pl.salesTotal).toBe(5040);
    expect(pl.cogs).toBe(5000);
    expect(pl.grossProfit).toBe(40);

    const ret = addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 560, qty: 3 }],
      settlement: 'refund', refundMode: 'Cash', reason: 'Wrong size',
      createdBy: 'employee',
    });
    s = ret.state;
    expect(ret.salesReturn.returnNo).toBe('RET-0001');
    expect(ret.salesReturn.subtotal).toBe(1680);
    expect(ret.salesReturn.discountShare).toBe(168);
    expect(ret.salesReturn.total).toBe(1512);
    expect(ret.salesReturn.refundAmount).toBe(1512);
    expect(ret.salesReturn.adjustedAmount).toBe(0);
    expect(ret.salesReturn.items[0].netAmount).toBe(1512);
    expect(ret.salesReturn.items[0].avgCost).toBe(500);
    // stock back, average untouched, value rises by qty x avg
    expect(pipe(s).stock).toBe(13);
    expect(pipe(s).avgCost).toBe(500);
    expect(pipe(s).stock * pipe(s).avgCost).toBe(6500);
    const move = s.movements[s.movements.length - 1];
    expect(move.type).toBe('sales-return');
    expect(move.qty).toBe(3);
    expect(move.ref).toBe('Sales return RET-0001 against ORD-0001');
    expect(move.note).toBe('Wrong size');
    // P&L net on return date
    pl = profitLoss(s, D, D);
    expect(pl.grossSales).toBe(5040);
    expect(pl.salesReturns).toBe(1512);
    expect(pl.salesReturnsCount).toBe(1);
    expect(pl.salesTotal).toBe(3528);
    expect(pl.cogs).toBe(3500); // 5000 - 3 x 500
    expect(pl.grossProfit).toBe(28);
    // order + customer + dashboard + day closing
    expect(orderReturnStatus(s, s.sales[0])).toBe('partial');
    expect(netOrderTotal(s, s.sales[0])).toBe(3528);
    expect(billDue(s, s.sales[0])).toBe(0);
    const cust = partySummaries(s, 'customer')[0];
    expect(cust.totalBilled).toBe(3528);
    expect(cust.totalPaid).toBe(3528); // 5040 received - 1512 refunded
    expect(cust.returnsTotal).toBe(1512);
    expect(cust.due).toBe(0);
    expect(cust.advance).toBe(0);
    expect(homeSummary(s, D, true).salesToday).toBe(3528);
    expect(homeSummary(s, D, false).netProfitToday).toBeNull();
    const dc = dayClosing(s, D);
    expect(dc.grossSales).toBe(5040);
    expect(dc.returnsTotal).toBe(1512);
    expect(dc.salesTotal).toBe(3528);
    expect(dc.refundsTotal).toBe(1512);
    expect(dc.refundsByMode.Cash).toBe(1512);
    expect(dc.collectionTotal).toBe(5040);
    expect(dc.netCash).toBe(3528);
    // share texts
    expect(returnShareText(s, ret.salesReturn)).toContain('Sales Return RET-0001');
    expect(returnShareText(s, ret.salesReturn)).toContain('Against Order ORD-0001');
    expect(billShareText(s, s.sales[0])).toContain('Less: Sales return');
    expect(billShareText(s, s.sales[0])).toContain('Net Total');
  });

  it('part-paid order: adjust against due first, excess becomes advance', () => {
    let s = shop();
    const sale = addSale(s, {
      customerName: 'Imran', customerPhone: '9820011333', date: D,
      items: [{ productId: pipe(s).id, qty: 10, rate: 560 }],
      discount: 0, paid: 4000, paymentMode: 'UPI', createdBy: 'owner',
    });
    s = sale.state;
    expect(billDue(s, s.sales[0])).toBe(1600);
    const ret = addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 560, qty: 4 }],
      settlement: 'adjust', refundMode: 'Cash', reason: '', createdBy: 'employee',
    });
    s = ret.state;
    expect(ret.salesReturn.total).toBe(2240);
    expect(ret.salesReturn.adjustedAmount).toBe(1600);
    expect(ret.salesReturn.advanceAmount).toBe(640);
    expect(ret.salesReturn.refundAmount).toBe(0);
    expect(billDue(s, s.sales[0])).toBe(0);
    const custId = s.customers[0].id;
    expect(partyDue(s, 'customer', custId)).toBe(0);
    expect(customerAdvance(s, custId)).toBe(640);
    // advance is not cash collection
    expect(dayClosing(s, D).collectionTotal).toBe(4000);
    expect(dayClosing(s, D).netCash).toBe(4000);
    // next order uses the advance
    const sale2 = addSale(s, {
      customerName: 'Imran', customerPhone: '9820011333', date: D,
      items: [{ productId: elbow(s).id, qty: 10, rate: 100 }],
      discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'owner',
    });
    s = sale2.state;
    expect(partyDue(s, 'customer', custId)).toBe(1000);
    s = applyCustomerAdvance(s, custId, 640, D);
    expect(customerAdvance(s, custId)).toBe(0);
    expect(partyDue(s, 'customer', custId)).toBe(360);
    expect(billDue(s, s.sales.find((x) => x.id === sale2.sale.id)!)).toBe(360);
    // advance already used: return cannot be deleted or edited now
    expect(() => deleteSalesReturn(s, ret.salesReturn.id)).toThrow(/advance/i);
    expect(() => updateSalesReturn(s, ret.salesReturn.id, {
      date: D, items: [{ productId: pipe(s).id, rate: 560, qty: 2 }],
      settlement: 'adjust', refundMode: 'Cash', reason: '',
    })).toThrow(/advance/i);
  });

  it('refund while due exists leaves the due untouched', () => {
    let s = shop();
    const sale = addSale(s, {
      customerName: 'Asha', customerPhone: '9820011444', date: D,
      items: [{ productId: pipe(s).id, qty: 5, rate: 560 }],
      discount: 0, paid: 1000, paymentMode: 'Cash', createdBy: 'owner',
    });
    s = sale.state;
    const ret = addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 560, qty: 1 }],
      settlement: 'refund', refundMode: 'UPI', reason: 'Damaged', createdBy: 'owner',
    });
    s = ret.state;
    expect(ret.salesReturn.refundAmount).toBe(560);
    expect(billDue(s, s.sales[0])).toBe(1800);
    expect(dayClosing(s, D).refundsByMode.UPI).toBe(560);
  });

  it('over-return blocked, second partial ok, full return credits exact order total', () => {
    let s = shop();
    const sale = addSale(s, {
      customerName: 'Vijay', customerPhone: '9820011555', date: D,
      items: [{ productId: pipe(s).id, qty: 3, rate: 333 }],
      discount: 99, paid: 900, paymentMode: 'Cash', createdBy: 'owner',
    });
    s = sale.state;
    expect(sale.sale.total).toBe(900);
    expect(() => addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 333, qty: 4 }],
      settlement: 'refund', refundMode: 'Cash', reason: '', createdBy: 'owner',
    })).toThrow(/Only 3/);
    const r1 = addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 333, qty: 1 }],
      settlement: 'refund', refundMode: 'Cash', reason: '', createdBy: 'owner',
    });
    s = r1.state;
    expect(r1.salesReturn.total).toBe(300);
    expect(() => addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 333, qty: 3 }],
      settlement: 'refund', refundMode: 'Cash', reason: '', createdBy: 'owner',
    })).toThrow(/Only 2/);
    const r2 = addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 333, qty: 2 }],
      settlement: 'refund', refundMode: 'Cash', reason: '', createdBy: 'owner',
    });
    s = r2.state;
    expect(r2.salesReturn.returnNo).toBe('RET-0002');
    expect(r1.salesReturn.total + r2.salesReturn.total).toBe(900);
    expect(orderReturnStatus(s, s.sales[0])).toBe('full');
    expect(netOrderTotal(s, s.sales[0])).toBe(0);
    expect(pipe(s).stock).toBe(20);
    expect(profitLoss(s, D, D).salesTotal).toBe(0);
    expect(profitLoss(s, D, D).cogs).toBe(0);
  });

  it('delete return reverses stock, due, advance, profit; RET number never reused', () => {
    let s = shop();
    const sale = addSale(s, {
      customerName: 'Nikhil', customerPhone: '9820011666', date: D,
      items: [{ productId: pipe(s).id, qty: 10, rate: 560 }],
      discount: 560, paid: 2000, paymentMode: 'Cash', createdBy: 'owner',
    });
    s = sale.state;
    const before = {
      stock: pipe(s).stock, due: billDue(s, s.sales[0]),
      pl: profitLoss(s, D, D), dc: dayClosing(s, D),
    };
    const ret = addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 560, qty: 3 }],
      settlement: 'adjust', refundMode: 'Cash', reason: '', createdBy: 'employee',
    });
    s = ret.state;
    expect(pipe(s).stock).toBe(before.stock + 3);
    s = deleteSalesReturn(s, ret.salesReturn.id);
    expect(activeSalesReturns(s).length).toBe(0);
    expect(pipe(s).stock).toBe(before.stock);
    expect(billDue(s, s.sales[0])).toBe(before.due);
    expect(customerAdvance(s, s.customers[0].id)).toBe(0);
    expect(profitLoss(s, D, D)).toEqual(before.pl);
    expect(dayClosing(s, D).salesTotal).toBe(before.dc.salesTotal);
    expect(dayClosing(s, D).netCash).toBe(before.dc.netCash);
    expect(orderReturnStatus(s, s.sales[0])).toBe('none');
    const ret2 = addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 560, qty: 1 }],
      settlement: 'adjust', refundMode: 'Cash', reason: '', createdBy: 'owner',
    });
    expect(ret2.salesReturn.returnNo).toBe('RET-0002');
  });

  it('edit return recomputes qty and settlement, keeps RET number', () => {
    let s = shop();
    const sale = addSale(s, {
      customerName: 'Farah', customerPhone: '9820011777', date: D,
      items: [{ productId: pipe(s).id, qty: 10, rate: 560 }],
      discount: 0, paid: 5600, paymentMode: 'Cash', createdBy: 'owner',
    });
    s = sale.state;
    const ret = addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 560, qty: 2 }],
      settlement: 'refund', refundMode: 'Cash', reason: '', createdBy: 'employee',
    });
    s = ret.state;
    expect(pipe(s).stock).toBe(12);
    s = updateSalesReturn(s, ret.salesReturn.id, {
      date: D, items: [{ productId: pipe(s).id, rate: 560, qty: 5 }],
      settlement: 'adjust', refundMode: 'Cash', reason: 'More came back',
    });
    const edited = activeSalesReturns(s)[0];
    expect(edited.returnNo).toBe('RET-0001');
    expect(edited.total).toBe(2800);
    expect(edited.refundAmount).toBe(0);
    expect(edited.advanceAmount).toBe(2800);
    expect(pipe(s).stock).toBe(15);
    expect(dayClosing(s, D).refundsTotal).toBe(0);
    expect(customerAdvance(s, s.customers[0].id)).toBe(2800);
  });

  it('order edit/delete and customer delete locked while a return exists', () => {
    let s = shop();
    const sale = addSale(s, {
      customerName: 'Omar', customerPhone: '9820011888', date: D,
      items: [{ productId: pipe(s).id, qty: 2, rate: 560 }],
      discount: 0, paid: 1120, paymentMode: 'Cash', createdBy: 'owner',
    });
    s = sale.state;
    const ret = addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 560, qty: 1 }],
      settlement: 'adjust', refundMode: 'Cash', reason: '', createdBy: 'owner',
    });
    s = ret.state;
    expect(() => deleteSale(s, sale.sale.id)).toThrow(/sales return/i);
    expect(() => updateSale(s, sale.sale.id, {
      customerName: 'Omar', customerPhone: '9820011888', date: D,
      items: [{ productId: pipe(s).id, qty: 2, rate: 560 }],
      discount: 0, paid: 1120, paymentMode: 'Cash', createdBy: 'owner',
    })).toThrow(/sales return/i);
    expect(() => deleteParty(s, 'customer', s.customers[0].id)).toThrow(/sales return/i);
    const adjPayment = s.payments.find((p) => p.mode === 'Sales Return');
    if (adjPayment) {
      expect(() => deletePayment(s, adjPayment.id)).toThrow(/sales return/i);
      expect(() => updatePayment(s, adjPayment.id, { amount: 1 })).toThrow(/sales return/i);
    }
    // return date before order date blocked; empty return blocked
    expect(() => addSalesReturn(s, {
      saleId: sale.sale.id, date: '2027-01-01',
      items: [{ productId: pipe(s).id, rate: 560, qty: 1 }],
      settlement: 'refund', refundMode: 'Cash', reason: '', createdBy: 'owner',
    })).toThrow(/before the order date/);
    expect(() => addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 560, qty: 0 }],
      settlement: 'refund', refundMode: 'Cash', reason: '', createdBy: 'owner',
    })).toThrow(/at least one/);
  });

  it('old backup without returns restores; new backup keeps RET sequence', () => {
    let s = shop();
    const sale = addSale(s, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: D,
      items: [{ productId: pipe(s).id, qty: 2, rate: 560 }],
      discount: 0, paid: 1120, paymentMode: 'Cash', createdBy: 'owner',
    });
    s = sale.state;
    const oldBackup = JSON.parse(JSON.stringify(s));
    delete oldBackup.salesReturns;
    delete oldBackup.settings.nextReturnSeq;
    const restoredOld = normalizeState(oldBackup);
    expect(restoredOld.salesReturns).toEqual([]);
    expect(restoredOld.settings.nextReturnSeq).toBe(1);

    const ret = addSalesReturn(s, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(s).id, rate: 560, qty: 1 }],
      settlement: 'refund', refundMode: 'Cash', reason: '', createdBy: 'owner',
    });
    s = deleteSalesReturn(ret.state, ret.salesReturn.id);
    const restored = normalizeState(JSON.parse(JSON.stringify(s)));
    expect(restored.settings.nextReturnSeq).toBe(2);
    const ret2 = addSalesReturn(restored, {
      saleId: sale.sale.id, date: D,
      items: [{ productId: pipe(restored).id, rate: 560, qty: 1 }],
      settlement: 'refund', refundMode: 'Cash', reason: '', createdBy: 'owner',
    });
    expect(ret2.salesReturn.returnNo).toBe('RET-0002');
  });
});

describe('sales return backend mapping + SQL + UI wiring', () => {
  const rows = (withCosts: boolean) => ({
    profiles: [{ id: 'owner-id', username: 'owner', display_name: 'Owner', role: 'owner' as const, active: true }],
    categories: [{ name: 'F cpvc', sort_order: 3 }],
    settings: {
      shop_name: 'RTC Hardware', phone: '', address: '', gstin: '',
      invoice_prefix: 'ORD-', default_low_stock: 10, next_bill_seq: 2,
      next_estimate_seq: 1, next_return_seq: 2, receipt_size: '80mm',
      last_backup_at: null, setup_dismissed: true, backup_nudge_dismissed_until: null,
    },
    products: [{
      id: 'p1', name: 'Pipe', code: '101', category: 'F cpvc', brand: '',
      unit: 'pcs', selling_price: 560, stock: 13, opening_stock: 20,
      archived: false, created_at: '2027-01-02T00:00:00Z',
    }],
    productCosts: withCosts ? [{ product_id: 'p1', opening_cost: 500, avg_cost: 500 }] : [],
    customers: [{ id: 'c1', name: 'Ramesh', phone: '9820011223', address: '', created_at: '2027-01-02T00:00:00Z' }],
    suppliers: [],
    sales: [{
      id: 's1', bill_no: 'ORD-0001', customer_id: 'c1', customer_name: 'Ramesh',
      customer_phone: '9820011223', date: D, subtotal: 5600, discount: 560,
      total: 5040, paid: 5040, payment_mode: 'Cash', status: 'active',
      created_by: 'owner', estimate_id: null, price_basis: null,
      edited_at: null, created_at: '2027-01-02T00:00:00Z',
    }],
    saleItems: [{
      id: 'si1', sale_id: 's1', product_id: 'p1', product_name: 'Pipe',
      qty: 10, rate: 560, amount: 5600,
    }],
    saleItemCosts: withCosts ? [{ sale_item_id: 'si1', avg_cost: 500 }] : [],
    estimates: [], estimateItems: [],
    purchases: [], purchaseItems: [],
    expenses: [], payments: [], movements: [], movementRates: [],
    salesReturns: [{
      id: 'r1', return_no: 'RET-0001', sale_id: 's1', bill_no: 'ORD-0001',
      customer_id: 'c1', customer_name: 'Ramesh', customer_phone: '9820011223',
      date: D, subtotal: 1680, discount_share: 168, total: 1512,
      settlement: 'refund', adjusted_amount: 0, refund_amount: 1512,
      refund_mode: 'Cash', advance_amount: 0, reason: 'Wrong size',
      status: 'active', created_by: 'employee', edited_at: null,
      created_at: '2027-01-02T00:00:00Z',
    }],
    salesReturnItems: [{
      id: 'ri1', return_id: 'r1', sale_item_id: 'si1', product_id: 'p1',
      product_name: 'Pipe', qty: 3, rate: 560, amount: 1680, net_amount: 1512,
    }],
    salesReturnItemCosts: withCosts ? [{ return_item_id: 'ri1', avg_cost: 500 }] : [],
  });

  it('owner rows carry return cost snapshot; employee rows have none', () => {
    const owner = rowsToState(rows(true));
    expect(owner.salesReturns![0].returnNo).toBe('RET-0001');
    expect(owner.salesReturns![0].items[0].avgCost).toBe(500);
    expect(owner.settings.nextReturnSeq).toBe(2);
    const employee = rowsToState(rows(false));
    expect(employee.salesReturns![0].items[0].avgCost).toBe(0);
    expect(employee.salesReturns![0].total).toBe(1512);
  });

  it('SQL: RLS, owner-only costs, role-checked RPCs in fresh 0001 and 0009', () => {
    for (const sql of [freshSql, upgradeSql]) {
      expect(sql).toContain('create table if not exists public.sales_returns');
      expect(sql).toContain('create table if not exists public.sales_return_item_costs');
      expect(sql).toContain('alter table public.sales_return_item_costs enable row level security');
      expect(sql).toContain('sales_return_item_costs_owner');
      expect(sql).toMatch(/create or replace function public\.create_sales_return[\s\S]*?public\.require_active\(\)/);
      expect(sql).toMatch(/create or replace function public\.delete_sales_return[\s\S]*?public\.require_owner\(\)/);
      expect(sql).toMatch(/create or replace function public\.update_sales_return[\s\S]*?public\.require_owner\(\)/);
      expect(sql).toContain("'RET-'");
      expect(sql).toContain('Sales return');
    }
    expect(upgradeSql).toContain('AFTER 0008');
  });

  it('UI: Return Items entry, returns nav/list, no invoice wording added', () => {
    expect(appSource).toContain('Return Items');
    expect(appSource).toContain("label: 'Sales Returns'");
    expect(appSource).toContain('Partially Returned');
    expect(appSource).toContain('Fully Returned');
    expect(appSource).toContain('Adjust against due');
    expect(appSource).toContain('Refund now');
    expect(appSource.replace(/invoicePrefix/g, '')).not.toMatch(/invoice/i);
    expect(appSource).not.toContain('INV-');
  });
});
