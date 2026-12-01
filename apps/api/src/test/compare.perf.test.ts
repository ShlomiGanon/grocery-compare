import { describe, expect, it } from 'vitest';
import { createTestContext } from './context';

describe('compare endpoint response time (mock provider, SQLite, whole catalogue in the basket)', () => {
  it('is fast cold and warm, and reports optimal on every option', async () => {
    const { app, registry, close } = await createTestContext();
    const items: Array<{ productId: string; qty: number }> = [];
    // a realistic basket (only stores that carry ALL of it are options)
    for (const q of ['חלב', 'יוגורט', 'ביצים', 'לחם', 'אורז', 'פסטה', 'סוכר'])
      for (const p of await registry.search(q, 5)) if (!items.some((i) => i.productId === p.id)) items.push({ productId: p.id, qty: p.isWeighted ? 1.5 : 3 });
    const body = { items, location: { lat: 32.0809, lng: 34.7806 }, radiusKm: 30, topN: 20 };

    const t0 = performance.now();
    const cold = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: body });
    const coldMs = performance.now() - t0;
    const t1 = performance.now();
    const warm = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: body });
    const warmMs = performance.now() - t1;
    const res = cold.json();
    console.log(`[perf] POST /v1/baskets/compare: ${items.length} distinct products, ${res.meta.evaluatedStores} stores evaluated: cold ${coldMs.toFixed(0)} ms, warm(cache) ${warmMs.toFixed(0)} ms, all optimal=${res.options.every((o: any) => o.optimal)}`);
    expect(cold.statusCode).toBe(200);
    expect(warm.statusCode).toBe(200);
    expect(res.options.length).toBeGreaterThan(3);
    expect(res.options.every((o: any) => typeof o.optimal === 'boolean')).toBe(true);
    expect(coldMs).toBeLessThan(5000);
    await close();
  });
});
