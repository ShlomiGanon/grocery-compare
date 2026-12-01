import { describe, expect, it } from 'vitest';
import { priceBasket } from './promo';
import type { PricedLine, Promo, PromoContext } from './types';

/** deterministic PRNG so the benchmark is reproducible */
function rng(seed: number) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

const now = new Date('2026-06-10T10:00:00Z');
const base = { startsAt: new Date('2026-01-01T00:00:00Z'), endsAt: new Date('2027-01-01T00:00:00Z') };

function scenario(nLines: number, nPromos: number, seed = 7) {
  const r = rng(seed);
  const lines: PricedLine[] = Array.from({ length: nLines }, (_, i) => ({
    productId: `p${i}`,
    qty: 1 + Math.floor(r() * 3),
    unitPrice: Math.round((3 + r() * 40) * 10) / 10,
    isWeighted: false,
    priceUpdatedAt: now,
  }));
  const group = () => {
    const size = 4 + Math.floor(r() * 8);
    return [...new Set(Array.from({ length: size }, () => `p${Math.floor(r() * nLines)}`))];
  };
  const promos: Promo[] = Array.from({ length: nPromos }, (_, j): Promo => {
    const kind = j % 4;
    const productIds = group();
    if (kind === 0 || kind === 1) {
      const quantity = 2 + Math.floor(r() * 3);
      return { ...base, id: `b${j}`, label: `b${j}`, scope: 'item', rule: 'bundle', productIds, quantity, price: Math.round(quantity * (5 + r() * 12)) };
    }
    if (kind === 2) return { ...base, id: `p${j}`, label: `p${j}`, scope: 'item', rule: 'percent', productIds, percent: 10 + Math.floor(r() * 30), minQty: r() < 0.3 ? 3 : 1 };
    return { ...base, id: `u${j}`, label: `u${j}`, scope: 'item', rule: 'unit_price', productIds, price: Math.round((2 + r() * 8) * 10) / 10 };
  });
  return { lines, promos };
}

const ctx = (over: Partial<PromoContext> = {}): PromoContext => ({ now, userClubs: new Set(), maxStates: 50_000, maxMillis: 1500, ...over });

function checkValid(lines: PricedLine[], r: ReturnType<typeof priceBasket>) {
  expect(r.total).toBeGreaterThan(0);
  expect(r.total).toBeLessThanOrEqual(r.subtotal + 1e-9);
  r.lines.forEach((l, i) => {
    expect(l.finalTotal).toBeGreaterThanOrEqual(-1e-9);
    expect(l.finalTotal).toBeLessThanOrEqual(l.regularTotal + 1e-9);
    // a unit is never covered by more promos than the line has units (no double-use)
    expect(l.promos.reduce((s, p) => s + p.units, 0)).toBeLessThanOrEqual(lines[i].qty + 1e-9);
  });
  expect(r.lines.reduce((s, l) => s + l.finalTotal, 0)).toBeCloseTo(r.total, 1);
}

describe('promo optimiser performance (50-item basket, many overlapping promos)', () => {
  it('50 lines x 60 overlapping promos: bounded time, valid result, optimal flag reported', () => {
    const { lines, promos } = scenario(50, 60);
    const t0 = performance.now();
    const r = priceBasket(lines, promos, ctx());
    const ms = performance.now() - t0;
    console.log(`[perf] 50 lines x 60 promos (default bounds): ${ms.toFixed(0)} ms, states=${r.statesExplored}, optimal=${r.optimal}, savings=${r.savings.toFixed(2)} of ${r.subtotal.toFixed(2)}`);
    checkValid(lines, r);
    expect(ms).toBeLessThan(3000); // 1.5 s time budget + one batch overshoot
    expect(r.savings).toBeGreaterThan(0);
  });

  it('a tiny bound flags optimal=false and still returns a valid greedy-completed answer', () => {
    const { lines, promos } = scenario(50, 60);
    const r = priceBasket(lines, promos, ctx({ maxStates: 200 }));
    expect(r.optimal).toBe(false);
    checkValid(lines, r);
    expect(r.savings).toBeGreaterThan(0); // greedy completion, not "no promos"
  });

  it('realistic sparse structure: 50 lines, 40 category-local overlapping promos -> proven optimal, fast', () => {
    // promos only overlap within a 5-line "aisle" -> independent components, each solved exactly
    const r = rng(5);
    const lines: PricedLine[] = Array.from({ length: 50 }, (_, i) => ({ productId: 'p' + i, qty: 1 + Math.floor(r() * 3), unitPrice: Math.round((3 + r() * 30) * 10) / 10, isWeighted: false, priceUpdatedAt: now }));
    const promos: Promo[] = [];
    for (let aisle = 0; aisle < 10; aisle++) {
      const ids = [0, 1, 2, 3, 4].map((k) => 'p' + (aisle * 5 + k));
      promos.push({ ...base, id: 'b' + aisle, label: 'b', scope: 'item', rule: 'bundle', productIds: ids, quantity: 3, price: 20 });
      promos.push({ ...base, id: 'c' + aisle, label: 'c', scope: 'item', rule: 'bundle', productIds: ids.slice(0, 3), quantity: 2, price: 12 });
      promos.push({ ...base, id: 'p' + aisle, label: 'p', scope: 'item', rule: 'percent', productIds: ids.slice(1, 4), percent: 25 });
      promos.push({ ...base, id: 'u' + aisle, label: 'u', scope: 'item', rule: 'unit_price', productIds: ids.slice(2), price: 4.5 });
    }
    const t0 = performance.now();
    const res = priceBasket(lines, promos, ctx());
    const ms = performance.now() - t0;
    console.log(`[perf] 50 lines x 40 aisle-local promos: ${ms.toFixed(0)} ms, states=${res.statesExplored}, optimal=${res.optimal}`);
    expect(res.optimal).toBe(true);
    checkValid(lines, res);
    expect(ms).toBeLessThan(1500);
  });

  it('time bound is honoured', () => {
    const { lines, promos } = scenario(50, 120, 11);
    const t0 = performance.now();
    const r = priceBasket(lines, promos, ctx({ maxStates: 10_000_000, maxMillis: 300 }));
    const ms = performance.now() - t0;
    console.log(`[perf] 50 lines x 120 promos (300 ms budget): ${ms.toFixed(0)} ms, states=${r.statesExplored}, optimal=${r.optimal}`);
    checkValid(lines, r);
    expect(ms).toBeLessThan(1500);
  });

  it('small overlapping baskets are solved to proven optimality quickly', () => {
    const { lines, promos } = scenario(8, 6, 3);
    const t0 = performance.now();
    const r = priceBasket(lines, promos, ctx());
    expect(r.optimal).toBe(true);
    expect(performance.now() - t0).toBeLessThan(500);
    checkValid(lines, r);
  });
});
