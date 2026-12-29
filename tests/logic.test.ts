import { describe, expect, it } from 'vitest';
import {
  addExpense,
  addProduct,
  addPurchase,
  addSale,
  billDue,
  emptyState,
  partySummaries,
  profitLoss,
  recordPayment,
  seedState,
  todayStr,
  voidPurchase,
  voidSale,
  weightedAvg,
  type State,
} from '../src/store';

function baseWithProduct(): { s: State; pid: string } {
  let s = emptyState();
  s = addProduct(s, {
    name: 'Cement 50kg Bag', code: 'CEM-50', category: 'Cement', brand: 'UltraTech',
    unit: 'bag', sellingPrice: 420, openingStock: 10, openingCost: 300, lowStockQty: 5,
  });
  return { s, pid: s.products[0].id };
}

describe('weighted average purchase price', () => {
  it('blends old stock and new purchase', () => {
    expect(weightedAvg(10, 300, 10, 400)).toBe(350);
    expect(weightedAvg(0, 0, 10, 400)).toBe(400);
    expect(weightedAvg(-5, 300, 10, 400)).toBe(400);
  });

  it('purchase increases stock and updates avg price', () => {
    const { s, pid } = baseWithProduct();
    const { state } = addPurchase(s, {
      supplierName: 'Patel', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 4000, paymentMode: 'Cash', createdBy: 'owner',
    });
    expect(state.products[0].stock).toBe(20);
    expect(state.products[0].avgCost).toBe(350);
  });
});

describe('sales, stock and profit', () => {
  it('sale deducts stock, snapshots avg cost, profit = sales - COGS - expenses', () => {
    const { s, pid } = baseWithProduct();
    let state = addPurchase(s, {
      supplierName: 'Patel', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 4000, paymentMode: 'Cash', createdBy: 'owner',
    }).state;
    const saleRes = addSale(state, {
      customerName: '', customerPhone: '', date: todayStr(),
      items: [{ productId: pid, qty: 5, rate: 500 }],
      discount: 0, paid: 2500, paymentMode: 'Cash', createdBy: 'employee',
    });
    state = saleRes.state;
    expect(state.products[0].stock).toBe(15);
    expect(saleRes.sale.items[0].avgCost).toBe(350);
    expect(saleRes.sale.billNo).toBe('INV-0001');

    state = addExpense(state, { date: todayStr(), category: 'Transport', amount: 200, paymentMode: 'Cash', note: '', createdBy: 'owner' });
    const pl = profitLoss(state, todayStr(), todayStr());
    expect(pl.salesTotal).toBe(2500);
    expect(pl.cogs).toBe(1750);
    expect(pl.grossProfit).toBe(750);
    expect(pl.netProfit).toBe(550);
  });

  it('refuses to sell more than stock', () => {
    const { s, pid } = baseWithProduct();
    expect(() =>
      addSale(s, {
        customerName: '', customerPhone: '', date: todayStr(),
        items: [{ productId: pid, qty: 11, rate: 500 }],
        discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'employee',
      }),
    ).toThrow(/Only 10/);
  });

  it('void sale restores stock and removes it from P&L', () => {
    const { s, pid } = baseWithProduct();
    const { state, sale } = addSale(s, {
      customerName: 'A', customerPhone: '', date: todayStr(),
      items: [{ productId: pid, qty: 4, rate: 500 }],
      discount: 0, paid: 2000, paymentMode: 'Cash', createdBy: 'owner',
    });
    const after = voidSale(state, sale.id);
    expect(after.products[0].stock).toBe(10);
    expect(profitLoss(after, todayStr(), todayStr()).salesTotal).toBe(0);
  });
});

describe('void purchase', () => {
  it('reverses stock and recomputes avg from opening + remaining purchases', () => {
    const { s, pid } = baseWithProduct(); // opening 10 @ 300
    let state = addPurchase(s, {
      supplierName: 'Patel', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'owner',
    }).state;
    const second = addPurchase(state, {
      supplierName: 'Patel', date: todayStr(), billNo: 'P2',
      items: [{ productId: pid, qty: 20, rate: 500 }],
      discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'owner',
    });
    state = voidPurchase(second.state, second.purchase.id);
    expect(state.products[0].stock).toBe(20);
    // (10*300 + 10*400) / 20 = 350
    expect(state.products[0].avgCost).toBe(350);
  });

  it('blocks void when stock already sold below purchase qty', () => {
    const { s, pid } = baseWithProduct();
    const { state, purchase } = addPurchase(s, {
      supplierName: 'Patel', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'owner',
    });
    const afterSale = addSale(state, {
      customerName: '', customerPhone: '', date: todayStr(),
      items: [{ productId: pid, qty: 15, rate: 500 }],
      discount: 0, paid: 7500, paymentMode: 'Cash', createdBy: 'owner',
    }).state;
    expect(() => voidPurchase(afterSale, purchase.id)).toThrow(/Cannot void/);
  });
});

describe('dues and payments', () => {
  it('tracks supplier due and allocates part payments to oldest bill', () => {
    const { s, pid } = baseWithProduct();
    let state = addPurchase(s, {
      supplierName: 'Patel', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 1000, paymentMode: 'Cash', createdBy: 'owner',
    }).state;
    const supplier = state.suppliers[0];
    expect(billDue(state, state.purchases[0])).toBe(3000);
    state = recordPayment(state, { partyType: 'supplier', partyId: supplier.id, amount: 2000, mode: 'UPI' });
    expect(billDue(state, state.purchases[0])).toBe(1000);
    const summary = partySummaries(state, 'supplier')[0];
    expect(summary.totalBilled).toBe(4000);
    expect(summary.totalPaid).toBe(3000);
    expect(summary.due).toBe(1000);
    expect(() =>
      recordPayment(state, { partyType: 'supplier', partyId: supplier.id, amount: 5000, mode: 'UPI' }),
    ).toThrow(/more than total due/);
  });

  it('tracks customer due from credit sale', () => {
    const { s, pid } = baseWithProduct();
    const { state, sale } = addSale(s, {
      customerName: 'Ramesh', customerPhone: '999', date: todayStr(),
      items: [{ productId: pid, qty: 2, rate: 500 }],
      discount: 100, paid: 400, paymentMode: 'Cash', createdBy: 'owner',
    });
    expect(sale.total).toBe(900);
    expect(billDue(state, sale)).toBe(500);
    const after = recordPayment(state, {
      partyType: 'customer', partyId: state.customers[0].id, amount: 500, mode: 'UPI',
    });
    expect(billDue(after, after.sales[0])).toBe(0);
  });
});

describe('seed data', () => {
  it('is internally consistent: stock never negative, sales today exist, avg prices set', () => {
    const s = seedState();
    expect(s.products.length).toBe(14);
    for (const p of s.products) {
      expect(p.stock).toBeGreaterThanOrEqual(0);
      expect(p.avgCost).toBeGreaterThan(0);
    }
    const today = todayStr();
    expect(s.sales.some((x) => x.date === today)).toBe(true);
    expect(s.purchases.some((x) => x.date === today)).toBe(true);
    const pl = profitLoss(s, '2000-01-01', '2999-12-31');
    expect(pl.salesTotal).toBeGreaterThan(0);
    expect(pl.stockValue).toBeGreaterThan(0);
    // low-stock items exist for the dashboard demo
    expect(s.products.some((p) => p.stock <= p.lowStockQty)).toBe(true);
    // passwords are hashed, never plain
    for (const u of s.users) {
      expect(u.passwordHash).not.toContain('123');
      expect(u.passwordHash.length).toBeGreaterThan(8);
    }
  });
});

import {
  billShareText,
  dayClosing,
  discountAmount,
  homeSummary,
  recentActivity,
  normalizePhone,
  normalizeState,
  reorderListText,
  setupChecklist,
  suggestedReorderQty,
  whatsappLink,
} from '../src/store';

describe('polish pass: discount, reorder, sharing', () => {
  it('discount % converts to rupees and caps at subtotal', () => {
    expect(discountAmount(1000, 10, 'pct')).toBe(100);
    expect(discountAmount(1000, 150, 'pct')).toBe(1000);
    expect(discountAmount(1000, 250, 'rs')).toBe(250);
    expect(discountAmount(1000, 2000, 'rs')).toBe(1000);
    expect(discountAmount(0, 10, 'pct')).toBe(0);
  });

  it('reorder suggestion brings stock to about double the alert level', () => {
    const { s } = baseWithProduct(); // stock 10, alert 5
    expect(suggestedReorderQty(s.products[0])).toBe(1); // already at 2x alert, min 1
    const low = { ...s.products[0], stock: 2, lowStockQty: 6 };
    expect(suggestedReorderQty(low)).toBe(10); // 12 - 2
    const out = { ...s.products[0], stock: 0, lowStockQty: 10 };
    expect(suggestedReorderQty(out)).toBe(20);
  });

  it('whatsapp link normalises Indian numbers and rejects short ones', () => {
    expect(normalizePhone('98200 11223')).toBe('919820011223');
    expect(normalizePhone('+91 98200 11223')).toBe('919820011223');
    expect(normalizePhone('09820011223')).toBe('919820011223');
    expect(whatsappLink('9820011223', 'Bill INV-1')).toContain('https://wa.me/919820011223?text=');
    expect(whatsappLink('12345', 'hi')).toBeNull();
    expect(whatsappLink('', 'hi')).toBeNull();
  });

  it('bill share text has items/total/due and never cost or profit', () => {
    const { s, pid } = baseWithProduct();
    const { state, sale } = addSale(s, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 2, rate: 500 }],
      discount: 100, paid: 400, paymentMode: 'Cash', createdBy: 'owner',
    });
    const text = billShareText(state, sale);
    expect(text).toContain('INV-0001');
    expect(text).toContain('Cement 50kg Bag x 2');
    expect(text).toContain('Total: ₹900');
    expect(text).toContain('Due: ₹500');
    expect(text.toLowerCase()).not.toContain('avg');
    expect(text.toLowerCase()).not.toContain('profit');
    expect(text).not.toContain('300'); // opening cost must not leak
  });

  it('reorder list text names low items with suggested qty', () => {
    const s = seedState();
    const text = reorderListText(s);
    expect(text).toContain('Reorder list');
    expect(text).toContain('order');
  });
});

describe('polish pass: day closing', () => {
  it('collection by mode, expenses, purchases paid and net cash tie out', () => {
    const { s, pid } = baseWithProduct(); // opening 10 @300
    let state = addPurchase(s, {
      supplierName: 'Patel', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 1000, paymentMode: 'UPI', createdBy: 'owner',
    }).state;
    state = addSale(state, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 4, rate: 500 }],
      discount: 0, paid: 1500, paymentMode: 'Cash', createdBy: 'employee',
    }).state;
    state = addSale(state, {
      customerName: '', customerPhone: '', date: todayStr(),
      items: [{ productId: pid, qty: 2, rate: 500 }],
      discount: 0, paid: 1000, paymentMode: 'UPI', createdBy: 'employee',
    }).state;
    state = addExpense(state, {
      date: todayStr(), category: 'Transport', amount: 200, paymentMode: 'Cash', note: '', createdBy: 'owner',
    });
    // Later payment today against Ramesh due (500)
    state = recordPayment(state, {
      partyType: 'customer', partyId: state.customers[0].id, amount: 500, mode: 'UPI', date: todayStr(),
    });

    const d = dayClosing(state, todayStr());
    expect(d.salesTotal).toBe(3000);
    expect(d.billsCount).toBe(2);
    expect(d.collectionByMode.Cash).toBe(1500);
    expect(d.collectionByMode.UPI).toBe(1500); // 1000 bill + 500 later payment
    expect(d.collectionTotal).toBe(3000);
    expect(d.expensesTotal).toBe(200);
    expect(d.purchasesPaid).toBe(1000);
    expect(d.netCash).toBe(1800); // 3000 - 200 - 1000
    expect(d.duesCreated).toBe(0);
  });

  it('seed day closing matches known today figures', () => {
    const s = seedState();
    const d = dayClosing(s, todayStr());
    expect(d.salesTotal).toBe(12700);
    expect(d.collectionByMode.Cash).toBe(5580);
    expect(d.collectionByMode.UPI).toBe(7120);
    expect(d.expensesTotal).toBe(400);
    expect(d.purchasesPaid).toBe(9200);
    expect(d.netCash).toBe(3100);
  });
});

describe('polish pass: migration + setup checklist', () => {
  it('first-draft saved data (no new settings fields) loads with defaults', () => {
    const old = seedState();
    delete old.settings.receiptSize;
    delete old.settings.lastBackupAt;
    delete old.settings.setupDismissed;
    delete old.settings.backupNudgeDismissedUntil;
    const migrated = normalizeState(old);
    expect(migrated.settings.receiptSize).toBe('a4');
    expect(migrated.settings.setupDismissed).toBe(true); // has data: no checklist nag
    expect(migrated.products.length).toBe(14);
  });

  it('setup checklist reflects seed vs fresh state', () => {
    const fresh = setupChecklist(emptyState());
    expect(fresh.every((x) => !x.done)).toBe(true);
    const seeded = setupChecklist(seedState());
    expect(seeded.find((x) => x.key === 'product')?.done).toBe(true);
    expect(seeded.find((x) => x.key === 'sale')?.done).toBe(true);
    expect(seeded.find((x) => x.key === 'shop')?.done).toBe(false); // placeholder name
  });
});

describe('simple mobile home', () => {
  it('home summary ties to seed today figures; employee gets no profit or dues', () => {
    const s = seedState();
    const owner = homeSummary(s, todayStr(), true);
    expect(owner.salesToday).toBe(12700);
    expect(owner.billsToday).toBeGreaterThan(0);
    expect(owner.netProfitToday).toBe(profitLoss(s, todayStr(), todayStr()).netProfit);
    expect(owner.lowStockCount).toBe(2);
    expect(owner.receivable).toBeGreaterThan(0);
    expect(owner.payable).toBeGreaterThan(0);

    const employee = homeSummary(s, todayStr(), false);
    expect(employee.salesToday).toBe(12700);
    expect(employee.netProfitToday).toBeNull();
    expect(employee.receivable).toBeNull();
    expect(employee.payable).toBeNull();
    expect(employee.lowStockCount).toBe(2);
  });

  it("activity shows today's entries for owner, sales only for employee", () => {
    const s = seedState();
    const owner = recentActivity(s, todayStr(), true);
    expect(owner.isToday).toBe(true);
    expect(owner.items.length).toBeLessThanOrEqual(4);
    expect(owner.items.every((x) => x.date === todayStr())).toBe(true);
    expect(owner.items.some((x) => x.kind === 'sale')).toBe(true);

    const employee = recentActivity(s, todayStr(), false);
    expect(employee.items.every((x) => x.kind === 'sale')).toBe(true);
  });

  it('activity falls back to most recent when nothing happened today', () => {
    const { s, pid } = baseWithProduct();
    const state = addSale(s, {
      customerName: '', customerPhone: '', date: '2020-01-02',
      items: [{ productId: pid, qty: 1, rate: 500 }],
      discount: 0, paid: 500, paymentMode: 'Cash', createdBy: 'owner',
    }).state;
    const act = recentActivity(state, todayStr(), true);
    expect(act.isToday).toBe(false);
    expect(act.items[0].title).toContain('Sale INV-');
    expect(act.items[0].date).toBe('2020-01-02');
  });
});
