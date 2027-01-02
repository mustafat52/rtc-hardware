import { describe, expect, it } from 'vitest';
import {
  activeSalesReturns, addCategory, addEstimate, addExpense, addParty, addProduct,
  addPurchase, addSale, addSalesReturn, applyCustomerAdvance, customerAdvance,
  deleteSalesReturn, returnableLines,
  adjustStock, archiveProduct, billDue, billShareText, cancelEstimate, dayClosing,
  deleteCategory, deleteEstimate, deleteExpense, deleteParty, deletePayment,
  deletePurchase, deleteSale, discountAmount, dueReminderText, emptyState,
  estimateRateChanges, estimateShareText, fmtMoney, homeSummary, importProducts,
  normalizePartyPhone, normalizeState, parseProductCsv, partyDue, partySummaries,
  profitLoss, recordPayment, renameCategory, reorderListText, round2,
  searchProducts, updateEstimate, updateExpense, updateParty, updatePayment,
  updateProduct, updatePurchase, updateSale, voidPurchase, voidSale, whatsappLink,
  type State,
} from '../src/store';

const D = '2026-12-29';
const phone = (n: number) => `98${String(10000000 + n).slice(-8)}`;
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function base(): State {
  let s = addCategory(addCategory(emptyState(), 'General'), 'Tools');
  for (let i = 1; i <= 8; i++) {
    s = addProduct(s, {
      name: `Product ${i}`, code: String(100 + i), category: i % 2 ? 'General' : 'Tools',
      brand: 'Brand', unit: i % 3 ? 'pcs' : 'kg', sellingPrice: 100 + i * 10,
      openingStock: 50, openingCost: 60 + i,
    });
  }
  return s;
}
let invariantChecks = 0;
function invariants(s: State) {
  invariantChecks++;
  const billNos = s.sales.map((x) => x.billNo);
  expect(new Set(billNos).size).toBe(billNos.length);
  const estNos = (s.estimates || []).map((x) => x.estimateNo);
  expect(new Set(estNos).size).toBe(estNos.length);
  for (const e of s.estimates || []) {
    if (e.status === 'converted') {
      expect(e.convertedSaleId).toBeTruthy();
      expect(s.sales.filter((x) => x.estimateId === e.id).length).toBeLessThanOrEqual(1);
    }
  }
  for (const p of s.products) {
    expect(p.stock).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(p.stock)).toBe(true);
    expect(Number.isFinite(p.avgCost)).toBe(true);
    const purchased = s.purchases.filter((x) => x.status === 'active')
      .flatMap((x) => x.items).filter((i) => i.productId === p.id)
      .reduce((a, i) => a + i.qty, 0);
    const sold = s.sales.filter((x) => x.status === 'active')
      .flatMap((x) => x.items).filter((i) => i.productId === p.id)
      .reduce((a, i) => a + i.qty, 0);
    const adjustments = s.movements.filter((m) => m.productId === p.id && m.type === 'adjustment')
      .reduce((a, m) => a + m.qty, 0);
    const returned = activeSalesReturns(s)
      .flatMap((r) => r.items).filter((i) => i.productId === p.id)
      .reduce((a, i) => a + i.qty, 0);
    // Import-update sets stock via adjustment, preserving this identity.
    expect(round2(p.stock)).toBe(round2(p.openingStock + purchased - sold + returned + adjustments));
    const movementSum = s.movements.filter((m) => m.productId === p.id)
      .reduce((a, m) => a + m.qty, 0);
    // Opening movement may or may not be present depending on creation path;
    // where movements exist, last balance must equal stock.
    const moves = s.movements.filter((m) => m.productId === p.id);
    if (moves.length) expect(round2(moves[moves.length - 1].balanceAfter)).toBe(round2(p.stock));
    expect(Number.isFinite(movementSum)).toBe(true);
  }
  for (const type of ['customer', 'supplier'] as const) {
    for (const sum of partySummaries(s, type)) {
      expect(sum.due).toBeGreaterThanOrEqual(0);
      expect(sum.advance).toBeGreaterThanOrEqual(0);
      if (type === 'supplier') {
        expect(round2(sum.due)).toBe(round2(Math.max(sum.totalBilled - sum.totalPaid, 0)));
      } else {
        expect(sum.advance).toBe(customerAdvance(s, sum.party.id));
        // Net billed = received - refunds already inside totalPaid, plus due,
        // less return adjustments/advance credits not yet used.
        expect(sum.due).toBeLessThanOrEqual(Math.max(sum.totalBilled + sum.returnsTotal, 0) + 0.01);
      }
      expect(partyDue(s, type, sum.party.id)).toBe(sum.due);
    }
  }
  for (const bill of [...s.sales, ...s.purchases]) {
    if (bill.status !== 'active') expect(billDue(s, bill)).toBe(0);
    else expect(billDue(s, bill)).toBeGreaterThanOrEqual(0);
    expect(round2(bill.subtotal - bill.discount)).toBe(round2(bill.total));
  }
  const pl = profitLoss(s, '2000-01-01', '2999-12-31');
  const activeSales = s.sales.filter((x) => x.status === 'active');
  const returns = activeSalesReturns(s);
  expect(pl.grossSales).toBe(round2(activeSales.reduce((a, x) => a + x.total, 0)));
  expect(pl.salesReturns).toBe(round2(returns.reduce((a, r) => a + r.total, 0)));
  expect(pl.salesTotal).toBe(round2(pl.grossSales - pl.salesReturns));
  expect(pl.cogs).toBe(round2(
    activeSales.flatMap((x) => x.items).reduce((a, i) => a + i.qty * i.avgCost, 0)
    - returns.flatMap((r) => r.items).reduce((a, i) => a + i.qty * i.avgCost, 0),
  ));
  const retNos = (s.salesReturns || []).map((r) => r.returnNo);
  expect(new Set(retNos).size).toBe(retNos.length);
  for (const sale of activeSales) {
    for (const line of returnableLines(s, sale)) {
      expect(line.returnedQty).toBeLessThanOrEqual(line.soldQty + 0.0001);
    }
  }
  expect(pl.expensesTotal).toBe(round2(s.expenses.reduce((a, x) => a + x.amount, 0)));
  const dc = dayClosing(s, D);
  expect(dc.salesTotal).toBe(round2(
    activeSales.filter((x) => x.date === D).reduce((a, x) => a + x.total, 0)
    - returns.filter((r) => r.date === D).reduce((a, r) => a + r.total, 0),
  ));
  const employeeHome = homeSummary(s, D, false);
  expect(employeeHome.netProfitToday).toBeNull();
  expect(employeeHome.receivable).toBeNull();
  expect(employeeHome.payable).toBeNull();
}

describe('random shop simulation', () => {
  it('4 seeds x 300 operations preserve invariants after every operation', () => {
    let operations = 0;
    invariantChecks = 0;
    for (const seed of [11, 42, 777, 20261229]) {
      const rnd = mulberry32(seed);
      let s = base();
      let seq = 0;
      const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
      for (let step = 0; step < 300; step++) {
        seq++;
        const before = JSON.stringify(s);
        const activeProducts = s.products.filter((p) => !p.archived);
        const stocked = activeProducts.filter((p) => p.stock >= 1);
        const op = Math.floor(rnd() * 21);
        try {
          if (op === 0 && activeProducts.length) {
            const p = pick(activeProducts);
            const qty = 1 + Math.floor(rnd() * 10);
            const rate = 40 + Math.floor(rnd() * 120);
            const total = round2(qty * rate);
            const paid = pick([0, total, round2(total / 2)]);
            s = addPurchase(s, {
              supplierName: `Supplier ${seq % 5}`, supplierPhone: phone(100 + (seq % 5)),
              date: D, billNo: `P-${seed}-${seq}`, items: [{ productId: p.id, qty, rate }],
              discount: 0, paid, paymentMode: paid === 0 ? 'Credit' : pick(['Cash', 'UPI']),
              createdBy: 'owner',
            }).state;
          } else if (op === 1 && stocked.length) {
            const p = pick(stocked);
            const qty = Math.min(p.stock, 1 + Math.floor(rnd() * 5));
            const rate = p.sellingPrice + Math.floor(rnd() * 20);
            const subtotal = round2(qty * rate);
            const discount = pick([0, round2(subtotal * 0.1), 10]);
            const total = round2(subtotal - discount);
            const paid = pick([0, total, round2(total / 2)]);
            s = addSale(s, {
              customerName: `Customer ${seq % 7}`, customerPhone: phone(200 + (seq % 7)),
              date: D, items: [{ productId: p.id, qty, rate }], discount, paid,
              paymentMode: paid === 0 ? 'Credit' : pick(['Cash', 'UPI', 'Card']),
              createdBy: pick(['owner', 'employee']),
            }).state;
          } else if (op === 2 && activeProducts.length) {
            const p = pick(activeProducts);
            s = addEstimate(s, {
              customerName: 'Estimate Customer', customerPhone: phone(300 + (seq % 4)),
              date: D, validityDays: 7, items: [{ productId: p.id, qty: 2, rate: p.sellingPrice }],
              discount: 0, createdBy: 'employee',
            }).state;
          } else if (op === 3) {
            const open = (s.estimates || []).filter((e) => e.status === 'open');
            if (open.length) {
              const e = pick(open);
              const canFulfil = e.items.every((i) => {
                const p = s.products.find((x) => x.id === i.productId);
                return p && !p.archived && p.stock >= i.qty;
              });
              if (canFulfil) {
                const basis = pick(['estimate', 'current'] as const);
                s = addSale(s, {
                  customerName: e.customerName, customerPhone: e.customerPhone, date: D,
                  items: e.items.map((i) => ({
                    productId: i.productId, qty: i.qty,
                    rate: basis === 'current'
                      ? s.products.find((p) => p.id === i.productId)!.sellingPrice : i.rate,
                  })),
                  discount: e.discount, paid: 0, paymentMode: 'Credit',
                  createdBy: 'owner', estimateId: e.id, priceBasis: basis,
                }).state;
              } else s = cancelEstimate(s, e.id);
            }
          } else if (op === 4) {
            const open = (s.estimates || []).filter((e) => e.status === 'open');
            if (open.length) {
              const e = pick(open);
              if (rnd() < 0.5) s = cancelEstimate(s, e.id);
              else s = deleteEstimate(s, e.id);
            }
          } else if (op === 5) {
            const active = s.sales.filter((x) => x.status === 'active');
            if (active.length) s = rnd() < 0.5 ? deleteSale(s, pick(active).id) : voidSale(s, pick(active).id);
          } else if (op === 6) {
            const active = s.purchases.filter((x) => x.status === 'active');
            if (active.length) {
              const p = pick(active);
              s = rnd() < 0.5 ? deletePurchase(s, p.id) : voidPurchase(s, p.id);
            }
          } else if (op === 7) {
            s = addExpense(s, {
              date: D, category: pick(['Rent', 'Transport', 'Tea/Food']),
              amount: 10 + Math.floor(rnd() * 500), paymentMode: pick(['Cash', 'UPI']),
              note: '', createdBy: 'employee',
            });
          } else if (op === 8 && s.expenses.length) {
            const e = pick(s.expenses);
            s = rnd() < 0.5
              ? updateExpense(s, e.id, { amount: e.amount + 10 })
              : deleteExpense(s, e.id);
          } else if (op === 9) {
            const type = pick(['customer', 'supplier'] as const);
            const dueParties = partySummaries(s, type).filter((x) => x.due > 0);
            if (dueParties.length) {
              const party = pick(dueParties);
              s = recordPayment(s, {
                partyType: type, partyId: party.party.id,
                amount: Math.min(party.due, 1 + Math.floor(rnd() * 200)),
                mode: pick(['Cash', 'UPI']), date: D,
              });
            }
          } else if (op === 10 && s.payments.length) {
            const payment = pick(s.payments);
            s = rnd() < 0.5 ? deletePayment(s, payment.id)
              : updatePayment(s, payment.id, { amount: Math.max(1, payment.amount - 1) });
          } else if (op === 11 && activeProducts.length) {
            const p = pick(activeProducts);
            const delta = pick([-2, -1, 1, 3]);
            if (p.stock + delta >= 0) s = adjustStock(s, p.id, delta, 'count');
          } else if (op === 12) {
            const code = String(9000 + seed % 1000) + String(seq);
            s = addCategory(s, 'Extra');
            s = addProduct(s, {
              name: `Extra ${seed}-${seq}`, code, category: 'Extra', brand: '',
              unit: 'pcs', sellingPrice: 99, openingStock: 5, openingCost: 50,
            });
          } else if (op === 13 && activeProducts.length) {
            const p = pick(activeProducts);
            s = updateProduct(s, p.id, { sellingPrice: p.sellingPrice + 1 });
          } else if (op === 14) {
            const csv = `name,code,category,brand,unit,selling price,opening stock,opening cost,low stock alert\nImport ${seed}-${seq},${700000 + seq},Imported,,pcs,123,7,80,2`;
            s = importProducts(s, parseProductCsv(csv), rnd() < 0.5 ? 'skip' : 'update').state;
          } else if (op === 15) {
            const active = s.sales.filter((x) => x.status === 'active');
            if (active.length) {
              const sale = pick(active);
              s = updateSale(s, sale.id, {
                customerName: sale.customerName, customerPhone: sale.customerPhone,
                date: sale.date,
                items: sale.items.map((i) => ({ productId: i.productId, qty: i.qty, rate: i.rate + 1 })),
                discount: sale.discount, paid: Math.min(sale.paid, sale.total),
                paymentMode: sale.paid === 0 ? 'Credit' : sale.paymentMode === 'Credit' ? 'Cash' : sale.paymentMode,
                createdBy: 'owner',
              });
            }
          } else if (op === 16) {
            const active = s.purchases.filter((x) => x.status === 'active');
            if (active.length) {
              const purchase = pick(active);
              const supplier = s.suppliers.find((x) => x.id === purchase.supplierId);
              s = updatePurchase(s, purchase.id, {
                supplierName: purchase.supplierName, supplierPhone: supplier?.phone || phone(999),
                date: purchase.date, billNo: purchase.billNo,
                items: purchase.items.map((i) => ({ productId: i.productId, qty: i.qty, rate: i.rate + 1 })),
                discount: purchase.discount, paid: Math.min(purchase.paid, purchase.total),
                paymentMode: purchase.paid === 0 ? 'Credit' : purchase.paymentMode === 'Credit' ? 'Cash' : purchase.paymentMode,
                createdBy: 'owner',
              });
            }
          } else if (op === 18) {
            const active = s.sales.filter((x) => x.status === 'active'
              && returnableLines(s, x).some((l) => l.remainingQty >= 1));
            if (active.length) {
              const sale = pick(active);
              const line = pick(returnableLines(s, sale).filter((l) => l.remainingQty >= 1));
              s = addSalesReturn(s, {
                saleId: sale.id, date: D,
                items: [{ productId: line.item.productId, rate: line.item.rate, qty: 1 }],
                settlement: pick(['adjust', 'refund'] as const),
                refundMode: pick(['Cash', 'UPI'] as const),
                reason: 'random', createdBy: pick(['owner', 'employee']),
              }).state;
            }
          } else if (op === 19) {
            const active = activeSalesReturns(s);
            if (active.length) s = deleteSalesReturn(s, pick(active).id);
          } else if (op === 20) {
            const withAdvance = s.customers.filter((c) => customerAdvance(s, c.id) > 0
              && partyDue(s, 'customer', c.id) > 0);
            if (withAdvance.length) {
              const c = pick(withAdvance);
              s = applyCustomerAdvance(s, c.id,
                Math.min(customerAdvance(s, c.id), partyDue(s, 'customer', c.id)), D);
            } else {
              s = addCategory(s, `Category ${seq % 6}`);
            }
          } else {
            s = addCategory(s, `Category ${seq % 6}`);
          }
        } catch (err) {
          // Invalid random operations must be plain errors and leave state unchanged.
          expect(err).toBeInstanceOf(Error);
          expect(JSON.stringify(s)).toBe(before);
        }
        operations++;
        invariants(s);
      }
    }
    expect(operations).toBe(1200);
    expect(invariantChecks).toBe(1200);
  });
});

describe('scripted client scenarios with exact figures', () => {
  it('counter sale, part payment, balance, day closing and P&L tie exactly', () => {
    let s = base();
    const p = s.products[0]; // opening 50 @61, sell 110
    const sale = addSale(s, {
      customerName: '', customerPhone: '+91 98200 11223', date: D,
      items: [{ productId: p.id, qty: 2, rate: 110 }], discount: 20,
      paid: 100, paymentMode: 'Cash', createdBy: 'employee',
    });
    s = sale.state;
    expect(sale.sale.total).toBe(200);
    expect(billDue(s, sale.sale)).toBe(100);
    s = recordPayment(s, { partyType: 'customer', partyId: s.customers[0].id, amount: 100, mode: 'UPI', date: D });
    expect(billDue(s, s.sales[0])).toBe(0);
    const dc = dayClosing(s, D);
    expect(dc.collectionByMode.Cash).toBe(100);
    expect(dc.collectionByMode.UPI).toBe(100);
    expect(dc.duesCreated).toBe(0);
    const pl = profitLoss(s, D, D);
    expect(pl.salesTotal).toBe(200);
    expect(pl.cogs).toBe(122);
    expect(pl.grossProfit).toBe(78);
  });

  it('estimate does not deduct stock; rate change is visible; both bases convert once', () => {
    for (const basis of ['estimate', 'current'] as const) {
      let s = base();
      const p = s.products[0];
      const est = addEstimate(s, {
        customerName: 'A', customerPhone: phone(1), date: D, validityDays: 7,
        items: [{ productId: p.id, qty: 3, rate: 110 }], discount: 0, createdBy: 'employee',
      });
      s = est.state;
      expect(s.products[0].stock).toBe(50);
      s = updateProduct(s, p.id, { sellingPrice: 130 });
      expect(estimateRateChanges(s, s.estimates![0])[0]).toMatchObject({
        estimateRate: 110, currentRate: 130, changed: true,
      });
      const rate = basis === 'estimate' ? 110 : 130;
      const sale = addSale(s, {
        customerName: 'A', customerPhone: phone(1), date: D,
        items: [{ productId: p.id, qty: 3, rate }], discount: 0, paid: rate * 3,
        paymentMode: 'Cash', createdBy: 'owner', estimateId: est.estimate.id, priceBasis: basis,
      });
      expect(sale.sale.total).toBe(rate * 3);
      expect(sale.state.products[0].stock).toBe(47);
      expect(() => addSale(sale.state, {
        customerName: 'A', customerPhone: phone(1), date: D,
        items: [{ productId: p.id, qty: 1, rate }], discount: 0, paid: rate,
        paymentMode: 'Cash', createdBy: 'owner', estimateId: est.estimate.id,
      })).toThrow(/already converted/);
    }
  });

  it('supplier credit, wrong-rate edit, phone correction, delete and backup round-trip', () => {
    let s = base();
    const p = s.products[0];
    const purchase = addPurchase(s, {
      supplierName: 'Patel', supplierPhone: phone(2), date: D, billNo: 'PB-1',
      items: [{ productId: p.id, qty: 10, rate: 100 }], discount: 0, paid: 0,
      paymentMode: 'Credit', createdBy: 'employee',
    });
    s = purchase.state;
    expect(partySummaries(s, 'supplier')[0].due).toBe(1000);
    s = updatePurchase(s, purchase.purchase.id, {
      supplierName: 'Patel', supplierPhone: phone(2), date: D, billNo: 'PB-1',
      items: [{ productId: p.id, qty: 10, rate: 90 }], discount: 0, paid: 0,
      paymentMode: 'Credit', createdBy: 'owner',
    });
    expect(s.purchases[0].total).toBe(900);
    s = updateParty(s, 'supplier', s.suppliers[0].id, { phone: phone(3) });
    expect(s.suppliers[0].phone).toBe(phone(3));
    const restored = normalizeState(JSON.parse(JSON.stringify(s)));
    expect(restored.purchases[0].total).toBe(900);
    expect(restored.settings.nextBillSeq).toBeGreaterThanOrEqual(1);
    s = deletePurchase(s, purchase.purchase.id);
    expect(s.products[0].stock).toBe(50);
    expect(partySummaries(s, 'supplier')[0].due).toBe(0);
  });

  it('WhatsApp/share/reorder text and links are encoded and status-stamped', () => {
    let s = base();
    const p = s.products[0];
    const sale = addSale(s, {
      customerName: 'A & B "Traders"', customerPhone: phone(4), date: D,
      items: [{ productId: p.id, qty: 1, rate: 110 }], discount: 0, paid: 0,
      paymentMode: 'Credit', createdBy: 'owner',
    });
    s = sale.state;
    expect(whatsappLink(phone(4), billShareText(s, sale.sale))).toContain('https://wa.me/91');
    expect(dueReminderText(s, 'A & B', 110)).toContain('110');
    expect(reorderListText(s)).toBeTypeOf('string');
    const deleted = deleteSale(s, sale.sale.id);
    expect(billShareText(deleted, deleted.sales[0])).toMatch(/DELETED/);
    const est = addEstimate(s, {
      customerName: 'A', customerPhone: phone(4), date: D, validityDays: 3,
      items: [{ productId: p.id, qty: 1, rate: 110 }], discount: 0, createdBy: 'owner',
    });
    const cancelled = cancelEstimate(est.state, est.estimate.id);
    expect(estimateShareText(cancelled, cancelled.estimates![0])).toMatch(/CANCELLED/);
  });
});

describe('edge inputs and regression fixes', () => {
  it('rejects invalid money, stock, phone, duplicate code and double void/delete', () => {
    const s = base();
    const p = s.products[0];
    expect(normalizePartyPhone('+91 98200 11223')).toBe('9820011223');
    expect(normalizePartyPhone('98abc20011223')).toBe('');
    expect(normalizePartyPhone('982001122')).toBe('');
    expect(() => addProduct(s, {
      name: 'Dup', code: ' 101 ', category: 'General', brand: '', unit: 'pcs',
      sellingPrice: 10, openingStock: 0, openingCost: 0,
    })).toThrow(/already used/);
    expect(() => addProduct(s, {
      name: 'Bad', code: '999', category: 'General', brand: '', unit: 'pcs',
      sellingPrice: 0, openingStock: -1, openingCost: 0,
    })).toThrow();
    expect(() => adjustStock(s, p.id, Number.NaN, 'x')).toThrow();
    expect(() => addSale(s, {
      customerName: '', customerPhone: phone(5), date: D,
      items: [{ productId: p.id, qty: 1, rate: 100 }], discount: 101,
      paid: 0, paymentMode: 'Credit', createdBy: 'owner',
    })).toThrow(/discount/i);
    expect(() => addSale(s, {
      customerName: '', customerPhone: phone(5), date: D,
      items: [{ productId: p.id, qty: 1, rate: 100 }], discount: 0,
      paid: 101, paymentMode: 'Cash', createdBy: 'owner',
    })).toThrow(/more than|change/i);
    expect(() => addSale(s, {
      customerName: '', customerPhone: phone(5), date: D,
      items: [{ productId: p.id, qty: 1, rate: 100 }], discount: 0,
      paid: 50, paymentMode: 'Credit', createdBy: 'owner',
    })).toThrow(/Credit/);
    const sale = addSale(s, {
      customerName: '', customerPhone: phone(5), date: D,
      items: [{ productId: p.id, qty: 1, rate: 100 }, { productId: p.id, qty: 1, rate: 200 }],
      discount: 0, paid: 300, paymentMode: 'Cash', createdBy: 'owner',
    });
    expect(sale.sale.items).toHaveLength(2);
    expect(sale.sale.total).toBe(300);
    const deleted = deleteSale(sale.state, sale.sale.id);
    expect(deleted.products[0].stock).toBe(50);
    expect(() => voidSale(deleted, sale.sale.id)).toThrow(/Only an active/);
    expect(billDue(deleted, deleted.sales[0])).toBe(0);
  });

  it('decimal qty, paise, exact code search, category archive guard and party delete', () => {
    let s = base();
    const kg = s.products.find((p) => p.unit === 'kg')!;
    const sale = addSale(s, {
      customerName: '', customerPhone: phone(6), date: D,
      items: [{ productId: kg.id, qty: 1.5, rate: 100.25 }], discount: 0,
      paid: 150.38, paymentMode: 'Cash', createdBy: 'owner',
    });
    expect(sale.sale.total).toBe(150.38);
    expect(fmtMoney(1500.5)).toContain('1,500.50');
    expect(searchProducts(s.products, '101', 8)[0].code).toBe('101');
    s = addCategory(s, 'Archived Only');
    s = addProduct(s, {
      name: 'Old', code: '555', category: 'Archived Only', brand: '', unit: 'pcs',
      sellingPrice: 10, openingStock: 0, openingCost: 0,
    });
    const old = s.products[s.products.length - 1];
    s = archiveProduct(s, old.id);
    expect(() => deleteCategory(s, 'Archived Only')).toThrow();
    s = addParty(s, 'customer', { name: 'Temp', phone: phone(7), address: '' });
    const temp = s.customers[s.customers.length - 1];
    expect(() => addParty(s, 'customer', { name: 'Dup', phone: phone(7), address: '' })).toThrow();
    s = deleteParty(s, 'customer', temp.id);
    expect(s.customers.some((c) => c.id === temp.id)).toBe(false);
    expect(discountAmount(1000, 10, 'pct')).toBe(100);
    s = renameCategory(s, 'Tools', 'Hand Tools');
    expect(s.products.some((p) => p.category === 'Hand Tools')).toBe(true);
  });

  it('CSV handles BOM, quoted multiline, duplicates, extra/missing columns and update invariant', () => {
    const csv = '\uFEFFname,code,category,brand,unit,selling price,opening stock,opening cost,low stock alert\r\n"Pipe, 1""\nlong",201,Plumbing,,Nos,250,10,180,2\r\nDup,201,Plumbing,,pcs,260,5,190,2\r\nBad,202,Plumbing,,pcs,abc,5,190,2,extra';
    const rows = parseProductCsv(csv);
    expect(rows[0].name).toContain('Pipe');
    expect(rows.some((r) => /duplicate|twice/i.test(r.error || ''))).toBe(true);
    expect(rows.some((r) => !!r.error)).toBe(true);
    let s = base();
    const updateCsv = 'name,code,category,brand,unit,selling price,opening stock,opening cost,low stock alert\nProduct 1,101,General,Brand,pcs,125,33,70,5';
    s = importProducts(s, parseProductCsv(updateCsv), 'update').state;
    expect(s.products[0].stock).toBe(33);
    expect(s.products[0].openingStock).toBe(50);
    invariants(s);
    // Missing price column is fine now: price imports blank (dash).
    const missing = parseProductCsv('name,code\nNo Price,301');
    expect(missing[0].error).toBeUndefined();
    expect(missing[0].sellingPrice).toBe(0);
  });

  it('malformed backup is rejected and sequences never go backwards', () => {
    expect(() => normalizeState({ version: 1 } as State)).toThrow();
    const s = base();
    const sale = addSale(s, {
      customerName: '', customerPhone: phone(8), date: D,
      items: [{ productId: s.products[0].id, qty: 1, rate: 110 }],
      discount: 0, paid: 110, paymentMode: 'Cash', createdBy: 'owner',
    }).state;
    const copy = JSON.parse(JSON.stringify(sale));
    copy.settings.nextBillSeq = 1;
    expect(normalizeState(copy).settings.nextBillSeq).toBe(2);
  });
});
