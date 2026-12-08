import { describe, expect, it } from 'vitest';
import { validateCompareResponse } from '@grocery/shared';
import { AREA_NOW, basketOf, CENTRE, CLUB, OLD_FILE_STORE, syntheticArea, unit, type SyntheticArea } from './synthetic-area';

/**
 * Phase 11 Layer 3, stage A: the golden corpus (docs/PHASE11_LAYER3_DESIGN.md section 5, DECISIONS.md D-45). One synthetic area,
 * seeded and fully known locally (synthetic-area.ts): 40 stores of five chains from 0.2 to 12 km (PriceIL-cached, one chain from its files, one files
 * chain on fallback, a files store past the 36 h age, a stale PriceIL store, an unlocated store), 60 products (weighted ones, sizes
 * that differ between name-matched items, borrowed prices, one item no store carries), promotions of every Phase 10 rule. 300
 * seeded requests vary basket size, ranking mode, clubs, radius and `now`; each runs the classic path, then the fast path, against
 * the same in-memory database, and the two answers must be identical but for the fields that say how they were produced.
 */
const H = 3_600_000;

let w: SyntheticArea;

interface Case { id: number; lines: number; mode: 'cheapest' | 'nearest' | 'balanced'; clubs: boolean; radiusKm: number; at: number; unlocated: boolean }

/** 300 seeded cases over the section 5 grid: every combination of mode, clubs, radius and time for each basket size, sampled */
function corpus(): Case[] {
  const out: Case[] = [];
  const AT = [0, -10 * 24 * H, 21 * 24 * H, 40 * H]; // NOW; before the promotions; after them; past the 36 h file and promotion age
  let id = 0;
  for (const lines of [1, 3, 25, 50])
    for (const mode of ['cheapest', 'nearest', 'balanced'] as const)
      for (const clubs of [false, true])
        for (const radiusKm of [1, 3, 5, 10])
          for (const at of AT) {
            id++;
            if (unit(`case${id}`) < 0.22) continue; // ~300 of 384
            out.push({ id, lines, mode, clubs, radiusKm, at, unlocated: unit(`u${id}`) < 0.3 });
          }
  return out;
}

/** the answer without the fields that say how it was produced */
function strip(body: any) {
  const b = structuredClone(body);
  delete b.meta.sourceCalls;
  delete b.meta.engine;
  delete b.meta.snapshotAgeMs;
  delete b.meta.durationMs;
  return b;
}

function firstDifference(a: unknown, b: unknown, path = '$'): string | null {
  if (Object.is(a, b)) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return `${path}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const d = firstDifference((a as any)[k], (b as any)[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

/** one case on one path */
async function run(c: Case, engine: 'off' | 'on') {
  w.s.env.FAST_ENGINE = engine;
  w.setClock(new Date(AREA_NOW.getTime() + c.at));
  const payload = { items: basketOf(w, String(c.id), c.lines), location: CENTRE, radiusKm: c.radiusKm, preferences: { rankingMode: c.mode, clubs: c.clubs ? [CLUB] : [], includeUnlocated: c.unlocated } };
  const res = await w.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload });
  expect(res.statusCode, `case ${c.id}: ${res.body.slice(0, 600)}`).toBe(200);
  return res.json();
}

describe('fast path golden corpus (Phase 11 Layer 3, stage A)', () => {
  const cases = corpus();

  it('the corpus covers the section 5 grid', () => {
    expect(cases).toHaveLength(300); // seeded: the same 300 every run
    for (const lines of [1, 3, 25, 50]) expect(cases.some((c) => c.lines === lines)).toBe(true);
    expect(new Set(cases.map((c) => `${c.mode}:${c.clubs}:${c.radiusKm}:${c.at}`)).size).toBe(96);
    expect(cases.some((c) => c.unlocated)).toBe(true);
  });

  it('every case: the fast answer, read from the database and then from the area snapshot, equals the classic answer, and asks the source nothing', async () => {
    // the same store set on both paths (D-45): the classic 40
    w = await syntheticArea({ env: { FAST_ENGINE_STORES: '40' } });
    let checked = 0;
    let warm = 0;
    let sizeLookups = 0; // the classic path's product-details calls: the fast path answered the same from pack_sizes
    for (const c of cases) {
      const classic = await run(c, 'off');
      const fast = await run(c, 'on');
      const again = await run(c, 'on'); // everything it needs is in the snapshot now
      expect(classic.meta.engine, `case ${c.id}`).toBe('classic');
      for (const f of [fast, again]) {
        expect(f.meta.engine, `case ${c.id}`).toBe('fast');
        expect(f.meta.sourceCalls, `case ${c.id}`).toEqual({ compare: 0, totals: 0, productDetails: 0, networkRequests: 0 });
        expect(validateCompareResponse(f).ok, `case ${c.id}`).toBe(true);
        const diff = firstDifference(strip(classic), strip(f));
        expect(diff, `case ${JSON.stringify(c)}${f === again ? ' (warm)' : ''}`).toBeNull();
      }
      expect(again.meta.snapshotAgeMs, `case ${c.id}`).not.toBeNull();
      if (fast.meta.snapshotAgeMs !== null) warm++;
      sizeLookups += classic.meta.sourceCalls.productDetails;
      checked++;
    }
    expect(checked).toBe(cases.length);
    expect(sizeLookups).toBeGreaterThan(0);
    // both ways were taken: some first fast answers read the database, the rest were already warm
    expect(warm).toBeGreaterThan(0);
    expect(warm).toBeLessThan(cases.length);
    expect(w.snapshots.stats()).toMatchObject({ invalidations: 0 });
    await w.close();
  }, 300_000);

  it('the corpus is not vacuous: it reaches files prices, promotions, club prices, borrowed and name-matched items, missing items, partial and unlocated stores', async () => {
    w = await syntheticArea();
    const seen = new Set<string>();
    for (const c of cases.filter((x) => x.lines >= 25 && x.radiusKm >= 5)) {
      const r = await run(c, 'on');
      for (const o of [...r.options, ...r.unlocatedOptions]) {
        if (o.priceSource === 'files') seen.add('files');
        if (o.store.id === OLD_FILE_STORE) seen.add(`old file → ${o.priceSource}`);
        if (o.store.chainId === 'cg') seen.add(`fallback chain → ${o.priceSource}`);
        if (!o.complete) seen.add('partial store');
        if (o.missingItems?.length) seen.add('missing items');
        for (const i of o.items) {
          if (i.promo) seen.add(i.promo.clubOnly ? 'club promotion' : 'promotion');
          if (i.priceSource) seen.add(`item ${i.priceSource}`);
          if (i.isStale) seen.add('stale price');
        }
      }
      if (r.unlocatedOptions.length) seen.add('unlocated');
    }
    await w.close();
    for (const k of ['files', 'old file → priceil', 'fallback chain → priceil', 'partial store', 'missing items', 'promotion', 'club promotion', 'unlocated', 'item name', 'item chain', 'stale price']) expect([...seen], k).toContain(k);
  }, 120_000);
});
