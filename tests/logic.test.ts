import { describe, expect, it } from 'vitest';
import {
  allCategories,
  addCategory,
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
  let s = addCategory(emptyState(), 'Cement');
  s = addProduct(s, {
    name: 'Cement 50kg Bag', code: 'CEM-50', category: 'Cement', brand: 'UltraTech',
    unit: 'bag', sellingPrice: 420, openingStock: 10, openingCost: 300,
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
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1',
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
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 4000, paymentMode: 'Cash', createdBy: 'owner',
    }).state;
    const saleRes = addSale(state, {
      customerName: '', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 5, rate: 500 }],
      discount: 0, paid: 2500, paymentMode: 'Cash', createdBy: 'employee',
    });
    state = saleRes.state;
    expect(state.products[0].stock).toBe(15);
    expect(saleRes.sale.items[0].avgCost).toBe(350);
    expect(saleRes.sale.billNo).toBe('ORD-0001');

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
        customerName: '', customerPhone: '9820011223', date: todayStr(),
        items: [{ productId: pid, qty: 11, rate: 500 }],
        discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'employee',
      }),
    ).toThrow(/Only 10/);
  });

  it('void sale restores stock and removes it from P&L', () => {
    const { s, pid } = baseWithProduct();
    const { state, sale } = addSale(s, {
      customerName: 'A', customerPhone: '9820011223', date: todayStr(),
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
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'owner',
    }).state;
    const second = addPurchase(state, {
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P2',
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
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'owner',
    });
    const afterSale = addSale(state, {
      customerName: '', customerPhone: '9820011223', date: todayStr(),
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
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1',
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
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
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
    expect(s.products.some((p) => p.stock <= s.settings.defaultLowStock)).toBe(true);
    // no seed credentials ship in the app; real logins are Supabase Auth
    for (const u of s.users) expect(u.passwordHash).toBe('');
    // RTC's exact 14 categories, exact spelling and order
    expect(allCategories(s)).toEqual([
      'Asian paints', 'Birla opus', 'F cpvc', 'F upvc', 'K cpvc', 'K upvc',
      'KING', 'ASTRAL', 'PIDILITE', 'LOCK', 'DEEP PAINTS', 'AQ', 'BIRLA', 'BRUSH',
    ]);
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

  it('reorder suggestion brings stock to about double the shop threshold', () => {
    const { s } = baseWithProduct(); // stock 10
    expect(suggestedReorderQty(s.products[0], 5)).toBe(1); // already at 2x threshold, min 1
    const low = { ...s.products[0], stock: 2 };
    expect(suggestedReorderQty(low, 6)).toBe(10); // 12 - 2
    const out = { ...s.products[0], stock: 0 };
    expect(suggestedReorderQty(out)).toBe(20); // default threshold 10
  });

  it('whatsapp link normalises Indian numbers and rejects short ones', () => {
    expect(normalizePhone('98200 11223')).toBe('919820011223');
    expect(normalizePhone('+91 98200 11223')).toBe('919820011223');
    expect(normalizePhone('09820011223')).toBe('919820011223');
    expect(whatsappLink('9820011223', 'Order ORD-1')).toContain('https://wa.me/919820011223?text=');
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
    expect(text).toContain('ORD-0001');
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
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 1000, paymentMode: 'UPI', createdBy: 'owner',
    }).state;
    state = addSale(state, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 4, rate: 500 }],
      discount: 0, paid: 1500, paymentMode: 'Cash', createdBy: 'employee',
    }).state;
    state = addSale(state, {
      customerName: '', customerPhone: '9820011223', date: todayStr(),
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
    expect(fresh.find((x) => x.key === 'shop')?.done).toBe(true); // RTC Hardware defaults
    expect(fresh.filter((x) => !['shop', 'employee'].includes(x.key)).every((x) => !x.done)).toBe(true);
    const seeded = setupChecklist(seedState());
    expect(seeded.find((x) => x.key === 'product')?.done).toBe(true);
    expect(seeded.find((x) => x.key === 'sale')?.done).toBe(true);
    expect(seeded.find((x) => x.key === 'shop')?.done).toBe(true); // RTC Hardware + phone seeded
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
      customerName: '', customerPhone: '9820011223', date: '2020-01-02',
      items: [{ productId: pid, qty: 1, rate: 500 }],
      discount: 0, paid: 500, paymentMode: 'Cash', createdBy: 'owner',
    }).state;
    const act = recentActivity(state, todayStr(), true);
    expect(act.isToday).toBe(false);
    expect(act.items[0].title).toContain('Order ORD-');
    expect(act.items[0].date).toBe('2020-01-02');
  });
});

import {
  addEstimate,
  cancelEstimate,
  deleteCategory,
  deleteEstimate,
  deleteParty,
  deletePayment,
  deletePurchase,
  deleteSale,
  estimateAgeDays,
  estimateRateChanges,
  estimateShareText,
  estimateStatus,
  findPartyByPhone,
  importProducts,
  normalizePartyPhone,
  parseProductCsv,
  renameCategory,
  renameUser,
  searchProducts,
  updateParty,
  updatePayment,
  updatePurchase,
  updateSale,
} from '../src/store';

describe('owner changes: phone identity, codes, categories, CSV import', () => {
  it('normalises +91/spaces/0 and rejects invalid party phones', () => {
    expect(normalizePartyPhone('+91 98200 11223')).toBe('9820011223');
    expect(normalizePartyPhone('098200-11223')).toBe('9820011223');
    expect(normalizePartyPhone('919820011223')).toBe('9820011223');
    expect(normalizePartyPhone('12345')).toBe('');
    expect(normalizePartyPhone('5820011223')).toBe('');
    expect(normalizePartyPhone('')).toBe('');
  });

  it('sale requires phone, name optional, existing phone reuses customer and due identity', () => {
    const { s, pid } = baseWithProduct();
    expect(() => addSale(s, {
      customerName: 'No Phone', customerPhone: '', date: todayStr(),
      items: [{ productId: pid, qty: 1, rate: 500 }],
      discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'owner',
    })).toThrow(/mobile number/);

    const first = addSale(s, {
      customerName: '', customerPhone: '+91 98200 11223', date: todayStr(),
      items: [{ productId: pid, qty: 2, rate: 500 }],
      discount: 0, paid: 400, paymentMode: 'Cash', createdBy: 'owner',
    });
    expect(first.state.customers).toHaveLength(1);
    expect(first.state.customers[0].name).toBe('9820011223');
    expect(first.sale.customerPhone).toBe('9820011223');
    expect(billDue(first.state, first.sale)).toBe(600);

    const second = addSale(first.state, {
      customerName: 'Ramesh', customerPhone: '98200 11223', date: todayStr(),
      items: [{ productId: pid, qty: 1, rate: 500 }],
      discount: 0, paid: 500, paymentMode: 'Cash', createdBy: 'employee',
    });
    expect(second.state.customers).toHaveLength(1);
    expect(second.state.customers[0].name).toBe('Ramesh');
    expect(findPartyByPhone(second.state, 'customer', '+919820011223')?.id)
      .toBe(second.state.customers[0].id);
    expect(partySummaries(second.state, 'customer')[0].due).toBe(600);
  });

  it('purchase requires supplier phone and upserts by phone', () => {
    const { s, pid } = baseWithProduct();
    expect(() => addPurchase(s, {
      supplierName: 'Patel', supplierPhone: '', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 1, rate: 300 }],
      discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'owner',
    })).toThrow(/mobile number/);
    const one = addPurchase(s, {
      supplierName: '', supplierPhone: '98110 22334', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 1, rate: 300 }],
      discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'owner',
    });
    const two = addPurchase(one.state, {
      supplierName: 'Patel Building Materials', supplierPhone: '+91 9811022334',
      date: todayStr(), billNo: 'P2',
      items: [{ productId: pid, qty: 1, rate: 320 }],
      discount: 0, paid: 320, paymentMode: 'Cash', createdBy: 'owner',
    });
    expect(two.state.suppliers).toHaveLength(1);
    expect(two.state.suppliers[0].name).toBe('Patel Building Materials');
  });

  it('code search ranks exact numeric code, then prefix, partial, then name', () => {
    const s = seedState();
    expect(searchProducts(s.products, '101')[0].code).toBe('101');
    expect(searchProducts(s.products, '10').map((p) => p.code).slice(0, 3))
      .toEqual(['101', '102', '103']);
    expect(searchProducts(s.products, '14')[0].code).toBe('114');
    expect(searchProducts(s.products, 'cement')[0].code).toBe('101');
    expect(s.products.every((p) => /^\d+$/.test(p.code))).toBe(true);
  });

  it('category create dedupes case-insensitively; rename/delete rules hold', () => {
    let s = seedState();
    s = addCategory(s, 'Sanitaryware');
    s = addCategory(s, 'sanitaryware');
    expect(allCategories(s).filter((c) => c.toLowerCase() === 'sanitaryware'))
      .toHaveLength(1);
    s = renameCategory(s, 'Sanitaryware', 'Bath Fittings');
    expect(allCategories(s)).toContain('Bath Fittings');
    expect(() => renameCategory(s, 'Bath Fittings', 'Asian paints')).toThrow(/already exists/);
    expect(() => deleteCategory(s, 'Asian paints')).toThrow(/product/);
    s = deleteCategory(s, 'Bath Fittings');
    expect(allCategories(s)).not.toContain('Bath Fittings');
  });

  it('CSV import parses errors/duplicates and skip/update modes are exact', () => {
    const { s } = baseWithProduct(); // code CEM-50 exists
    const csv = [
      'name,code,category,brand,unit,selling price,opening stock,opening cost,low stock alert',
      'New Hammer,201,Tools,Stanley,pcs,450,12,300,4',
      'Cement Updated,CEM-50,Cement,UltraTech,bag,430,25,310,5',
      ',202,Tools,,pcs,100,1,50,1',
      'Bad Price,203,Tools,,pcs,0,1,50,1',
      'Duplicate In File,201,Tools,,pcs,460,2,320,1',
    ].join('\n');
    const rows = parseProductCsv(csv);
    expect(rows).toHaveLength(5);
    // No column is compulsory: blank name and ₹0 price import as blank.
    expect(rows[2].error).toBeUndefined();
    expect(rows[2].name).toBe('');
    expect(rows[3].error).toBeUndefined();
    expect(rows[3].sellingPrice).toBe(0);

    const skipped = importProducts(s, rows, 'skip');
    expect(skipped.summary.added).toBe(3);
    expect(skipped.summary.updated).toBe(0);
    expect(skipped.summary.skipped).toBe(1);
    expect(skipped.summary.errors.length).toBe(1); // only the duplicate code
    expect(skipped.state.products.find((p) => p.code === '201')?.stock).toBe(12);
    expect(skipped.state.products.find((p) => p.code === 'CEM-50')?.sellingPrice).toBe(420);

    const updated = importProducts(s, rows, 'update');
    expect(updated.summary.added).toBe(3);
    expect(updated.summary.updated).toBe(1);
    const cement = updated.state.products.find((p) => p.code === 'CEM-50')!;
    expect(cement.name).toBe('Cement Updated');
    expect(cement.stock).toBe(25);
    expect(cement.avgCost).toBe(310);
  });
});

describe('estimates', () => {
  it('estimate does not change stock, dues, profit or day closing', () => {
    const { s, pid } = baseWithProduct(); // stock 10, avg 300
    const beforePl = profitLoss(s, todayStr(), todayStr());
    const beforeClosing = dayClosing(s, todayStr());
    const { state, estimate } = addEstimate(s, {
      customerName: '', customerPhone: '9820011223', date: todayStr(),
      validityDays: 7,
      items: [{ productId: pid, qty: 4, rate: 400 }],
      discount: 100, createdBy: 'employee',
    });
    expect(estimate.estimateNo).toBe('EST-0001');
    expect(estimate.total).toBe(1500);
    expect(state.products[0].stock).toBe(10);
    expect(state.sales).toHaveLength(0);
    expect(partySummaries(state, 'customer')[0].due).toBe(0);
    expect(profitLoss(state, todayStr(), todayStr())).toEqual(beforePl);
    expect(dayClosing(state, todayStr()).salesTotal).toBe(beforeClosing.salesTotal);
    expect(estimateShareText(state, estimate)).toContain('ESTIMATE');
    expect(estimateShareText(state, estimate)).toContain('not an order');
  });

  it('rate changes, expiry/age and seeded old estimate are demonstrable', () => {
    const s = seedState();
    expect((s.estimates || []).length).toBe(3);
    const old = (s.estimates || []).find((e) => estimateStatus(e) === 'expired')!;
    expect(old).toBeTruthy();
    expect(estimateAgeDays(old)).toBeGreaterThanOrEqual(10);
    const changes = estimateRateChanges(s, old);
    expect(changes.some((c) => c.changed && c.estimateRate === 400 && c.currentRate === 420))
      .toBe(true);
  });

  it('convert with estimate rates and current rates; double/cancelled blocked', () => {
    const { s, pid } = baseWithProduct(); // selling 420, stock 10, avg 300
    const est = addEstimate(s, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
      validityDays: 7, items: [{ productId: pid, qty: 2, rate: 400 }],
      discount: 0, createdBy: 'owner',
    });
    const converted = addSale(est.state, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 2, rate: 400 }],
      discount: 0, paid: 800, paymentMode: 'Cash', createdBy: 'owner',
      estimateId: est.estimate.id, priceBasis: 'estimate',
    });
    expect(converted.state.products[0].stock).toBe(8);
    expect(converted.sale.total).toBe(800);
    const marked = converted.state.estimates![0];
    expect(marked.status).toBe('converted');
    expect(marked.convertedBillNo).toBe(converted.sale.billNo);
    expect(marked.conversionBasis).toBe('estimate');
    expect(() => addSale(converted.state, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 1, rate: 400 }],
      discount: 0, paid: 400, paymentMode: 'Cash', createdBy: 'owner',
      estimateId: est.estimate.id, priceBasis: 'estimate',
    })).toThrow(/already converted/);
    expect(() => deleteEstimate(converted.state, est.estimate.id)).toThrow(/cannot be deleted/);

    const est2 = addEstimate(s, {
      customerName: '', customerPhone: '9930144556', date: todayStr(),
      validityDays: 7, items: [{ productId: pid, qty: 2, rate: 400 }],
      discount: 0, createdBy: 'employee',
    });
    const current = addSale(est2.state, {
      customerName: '', customerPhone: '9930144556', date: todayStr(),
      items: [{ productId: pid, qty: 2, rate: 420 }],
      discount: 0, paid: 840, paymentMode: 'Cash', createdBy: 'owner',
      estimateId: est2.estimate.id, priceBasis: 'current',
    });
    expect(current.sale.total).toBe(840);
    expect(current.state.estimates![0].conversionBasis).toBe('current');

    const cancelled = cancelEstimate(est2.state, est2.estimate.id);
    expect(() => addSale(cancelled, {
      customerName: '', customerPhone: '9930144556', date: todayStr(),
      items: [{ productId: pid, qty: 1, rate: 420 }],
      discount: 0, paid: 420, paymentMode: 'Cash', createdBy: 'owner',
      estimateId: est2.estimate.id, priceBasis: 'current',
    })).toThrow(/cancelled/);
  });
});

describe('edit/delete everywhere (demo logic mirrors server)', () => {
  it('edit order reverses stock/due/profit exactly and keeps order number', () => {
    const { s, pid } = baseWithProduct(); // stock 10 avg 300
    const saleRes = addSale(s, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 4, rate: 500 }],
      discount: 0, paid: 1000, paymentMode: 'Cash', createdBy: 'owner',
    });
    expect(saleRes.state.products[0].stock).toBe(6);
    expect(billDue(saleRes.state, saleRes.sale)).toBe(1000);
    expect(profitLoss(saleRes.state, todayStr(), todayStr()).grossProfit).toBe(800);

    const edited = updateSale(saleRes.state, saleRes.sale.id, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 2, rate: 550 }],
      discount: 100, paid: 600, paymentMode: 'UPI', createdBy: 'owner',
    });
    const sale = edited.sales[0];
    expect(sale.billNo).toBe(saleRes.sale.billNo);
    expect(sale.editedAt).toBeTruthy();
    expect(edited.products[0].stock).toBe(8);
    expect(sale.total).toBe(1000);
    expect(billDue(edited, sale)).toBe(400);
    // COGS keeps original avg snapshot: 2 x 300; gross = 1000 - 600.
    expect(profitLoss(edited, todayStr(), todayStr()).grossProfit).toBe(400);
  });

  it('delete order restores stock/removes profit; delete purchase restores avg and blocks when sold', () => {
    const { s, pid } = baseWithProduct();
    const purchase = addPurchase(s, {
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 4000, paymentMode: 'Cash', createdBy: 'owner',
    });
    expect(purchase.state.products[0].stock).toBe(20);
    expect(purchase.state.products[0].avgCost).toBe(350);
    const saleRes = addSale(purchase.state, {
      customerName: '', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 15, rate: 500 }],
      discount: 0, paid: 7500, paymentMode: 'Cash', createdBy: 'owner',
    });
    expect(() => deletePurchase(saleRes.state, purchase.purchase.id)).toThrow(/already sold/);

    const afterDeleteSale = deleteSale(saleRes.state, saleRes.sale.id);
    expect(afterDeleteSale.sales[0].status).toBe('deleted');
    expect(afterDeleteSale.products[0].stock).toBe(20);
    expect(profitLoss(afterDeleteSale, todayStr(), todayStr()).salesTotal).toBe(0);

    const afterDeletePurchase = deletePurchase(afterDeleteSale, purchase.purchase.id);
    expect(afterDeletePurchase.purchases[0].status).toBe('deleted');
    expect(afterDeletePurchase.products[0].stock).toBe(10);
    expect(afterDeletePurchase.products[0].avgCost).toBe(300);
  });

  it('edit purchase recomputes stock and average exactly', () => {
    const { s, pid } = baseWithProduct(); // opening 10 @300
    const purchase = addPurchase(s, {
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1',
      items: [{ productId: pid, qty: 10, rate: 400 }],
      discount: 0, paid: 4000, paymentMode: 'Cash', createdBy: 'owner',
    });
    const edited = updatePurchase(purchase.state, purchase.purchase.id, {
      supplierName: 'Patel', supplierPhone: '9811022334', date: todayStr(), billNo: 'P1-R',
      items: [{ productId: pid, qty: 20, rate: 450 }],
      discount: 0, paid: 9000, paymentMode: 'Cash', createdBy: 'owner',
    });
    expect(edited.products[0].stock).toBe(30);
    // (10x300 + 20x450) / 30 = 400
    expect(edited.products[0].avgCost).toBe(400);
    expect(edited.purchases[0].editedAt).toBeTruthy();
  });

  it('party edit enforces unique phone; delete blocked with history', () => {
    const { s, pid } = baseWithProduct();
    const saleRes = addSale(s, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 1, rate: 500 }],
      discount: 0, paid: 500, paymentMode: 'Cash', createdBy: 'owner',
    });
    const customer = saleRes.state.customers[0];
    expect(() => deleteParty(saleRes.state, 'customer', customer.id)).toThrow(/Cannot delete/);
    const withOther = addSale(saleRes.state, {
      customerName: 'Sunita', customerPhone: '9930144556', date: todayStr(),
      items: [{ productId: pid, qty: 1, rate: 500 }],
      discount: 0, paid: 500, paymentMode: 'Cash', createdBy: 'owner',
    }).state;
    expect(() => updateParty(withOther, 'customer', customer.id, {
      name: 'Ramesh', phone: '9930144556', address: '',
    })).toThrow(/already has this mobile/);
    const renamed = updateParty(withOther, 'customer', customer.id, {
      name: 'Ramesh Contractor', phone: '9820011223', address: 'Site 4',
    });
    expect(renamed.sales.find((x) => x.customerId === customer.id)?.customerName)
      .toBe('Ramesh Contractor');
  });

  it('payment edit/delete reverses due; rename user works', () => {
    const { s, pid } = baseWithProduct();
    const saleRes = addSale(s, {
      customerName: 'Ramesh', customerPhone: '9820011223', date: todayStr(),
      items: [{ productId: pid, qty: 2, rate: 500 }],
      discount: 0, paid: 0, paymentMode: 'Credit', createdBy: 'owner',
    });
    let state = recordPayment(saleRes.state, {
      partyType: 'customer', partyId: saleRes.state.customers[0].id,
      amount: 600, mode: 'UPI', date: todayStr(),
    });
    expect(billDue(state, state.sales[0])).toBe(400);
    const payment = state.payments[0];
    state = updatePayment(state, payment.id, { amount: 250, date: todayStr(), mode: 'Cash' });
    expect(billDue(state, state.sales[0])).toBe(750);
    expect(() => updatePayment(state, payment.id, {
      amount: 1001, date: todayStr(), mode: 'Cash',
    })).toThrow(/more than the due/);
    state = deletePayment(state, payment.id);
    expect(billDue(state, state.sales[0])).toBe(1000);

    const renamed = renameUser(state, state.users[1].id, 'Raju Kumar');
    expect(renamed.users[1].name).toBe('Raju Kumar');
  });
});
