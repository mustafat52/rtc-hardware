import { describe, expect, it } from 'vitest';
import appSource from '../src/App.tsx?raw';

// Mustafa 1 Jan 2027: product card should show the code with the
// other details, so it can be remembered from here while billing.

describe('product code on card and detail', () => {
  it('card has a Code row before Stock, outside the owner-only block', () => {
    const card = appSource.indexOf('className="product-card"');
    const codeRow = appSource.indexOf('<span className="k">Code</span>', card);
    const stockRow = appSource.indexOf('<span className="k">Stock</span>', card);
    const ownerBlock = appSource.indexOf('{isOwner && (', card);
    expect(card).toBeGreaterThan(-1);
    expect(codeRow).toBeGreaterThan(card);
    expect(codeRow).toBeLessThan(stockRow);
    expect(codeRow).toBeLessThan(ownerBlock); // employee sees it too
    expect(appSource).toContain('{p.code ? p.code : DASH}');
  });

  it('detail header shows a Code badge, or Code dash', () => {
    expect(appSource).toContain('product.code ? `Code ${product.code}` : `Code ${DASH}`');
  });

  it('order/purchase search dropdown labels the code', () => {
    expect(appSource).toContain('prod.code ? `Code ${prod.code} · ` : `Code ${DASH} · `');
  });
});
