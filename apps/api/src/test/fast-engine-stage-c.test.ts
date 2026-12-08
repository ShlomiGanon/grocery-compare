import { Writable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fastEngineChains } from '../compare/service';
import { pinChainSource } from '../prices/files/fitness';
import { PriceFileRepository } from '../prices/files/repo';
import { AREA_NOW, basketOf, CENTRE, syntheticArea, unit, type AreaOptions, type SyntheticArea } from './synthetic-area';

/**
 * Phase 11 Layer 3, stage C (docs/PHASE11_LAYER3_DESIGN.md sections 5, 7, 8 and 9; DECISIONS.md D-47): FAST_ENGINE=shadow (the
 * classic answer is sent; for a sample the fast path runs afterwards, with no side effect, and differences are logged and counted),
 * FAST_ENGINE_CHAINS (per-chain control, R7), the `snapshots` block of /v1/health and the area list of /v1/status (R8).
 */
const open: SyntheticArea[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const a of open.splice(0)) await a.close();
});
async function area(o: AreaOptions = {}) {
  const a = await syntheticArea(o);
  open.push(a);
  return a;
}
const post = async (a: SyntheticArea, payload: object) => {
  const res = await a.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload });
  expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
  return res.json();
};
const health = async (a: SyntheticArea) => (await a.app.inject({ url: '/v1/health' })).json();
/** waits until every sampled shadow run has a verdict */
async function shadowDone(a: SyntheticArea) {
  for (let i = 0; i < 200; i++) {
    const sh = (await health(a)).snapshots.shadow;
    if (sh.same + sh.differences + sh.skipped + sh.errors >= sh.sampled) return sh;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('shadow run did not finish');
}
function logSink() {
  const lines: any[] = [];
  const logStream = new Writable({
    write(chunk, _enc, done) {
      for (const l of String(chunk).split('\n').filter(Boolean)) lines.push(JSON.parse(l));
      done();
    },
  });
  return { lines, logStream };
}
/** the answer without the fields that say how it was produced */
function strip(body: any) {
  const b = structuredClone(body);
  for (const k of ['sourceCalls', 'engine', 'snapshotAgeMs', 'durationMs']) delete b.meta[k];
  return b;
}

describe('FAST_ENGINE=shadow (stage C)', () => {
  it('the classic answer is sent; the sampled fast run agrees, and leaves no trace: no compare log, no job, no source call', async () => {
    const run = async (a: SyntheticArea, shadow: boolean) => {
      const before = a.s.fake.calls.length;
      for (let r = 0; r < 6; r++) {
        const body = await post(a, { items: basketOf(a, `shadow${r}`, 3 + r * 8), location: CENTRE, radiusKm: [3, 10][r % 2], preferences: { rankingMode: (['cheapest', 'nearest', 'balanced'] as const)[r % 3] } });
        expect(body.meta.engine).toBe('classic');
        if (shadow) await shadowDone(a);
      }
      return a.s.fake.calls.slice(before).map((c) => c.path);
    };
    // the same comparisons without shadow: what the classic path alone asks PriceIL (pack sizes of name-matched items)
    const plain = await area();
    const classicCalls = await run(plain, false);
    const a = await area({ env: { FAST_ENGINE: 'shadow', FAST_ENGINE_SHADOW_RATE: '1' } });
    const logCompare = vi.spyOn(a.s.prices.cache, 'logCompare');
    const enqueue = vi.spyOn(a.s.prices.cache, 'enqueue');
    const plainEnqueue = vi.spyOn(plain.s.prices.cache, 'enqueue');
    expect(await run(a, true)).toEqual(classicCalls);
    const sh = (await health(a)).snapshots.shadow;
    expect(sh).toMatchObject({ sampled: 6, same: 6, differences: 0, errors: 0 });
    expect(logCompare).toHaveBeenCalledTimes(6); // the classic path's, once per comparison
    await run(plain, false);
    expect(enqueue.mock.calls.length).toBe(plainEnqueue.mock.calls.length); // the classic path's stale refreshes only
  });

  it('a difference is counted and logged with the request inputs (a path, never values, Hebrew or the exact location)', async () => {
    const sink = logSink();
    const a = await area({ env: { FAST_ENGINE: 'shadow', FAST_ENGINE_SHADOW_RATE: '1', LOG_LEVEL: 'warn' }, deps: { logStream: sink.logStream } });
    // only the fast path reads through the snapshots: a changed row there makes its answer differ
    const real = a.snapshots.prices.bind(a.snapshots);
    vi.spyOn(a.snapshots, 'prices').mockImplementation(async (...args) => {
      const r = await real(...args);
      for (const m of r.prices.values()) for (const [p, row] of m) m.set(p, { ...row, price: (row.price ?? 0) + 7 });
      return r;
    });
    const body = await post(a, { items: basketOf(a, 'diff', 10), location: CENTRE, radiusKm: 10 });
    expect(body.meta.engine).toBe('classic');
    const sh = await shadowDone(a);
    expect(sh).toMatchObject({ sampled: 1, differences: 1, same: 0 });
    expect(sh.lastDifferenceAt).toBe(AREA_NOW.toISOString());
    expect((await health(a)).snapshots.shadowDifferences).toBe(1);
    const line = sink.lines.find((l) => /shadow difference/.test(l.msg));
    expect(line).toBeTruthy();
    expect(line.at).toMatch(/^\$\./);
    expect(line.area).toBe('32.09,34.89,r10'); // the 0.01° cell, not the location sent
    expect(line.items).toHaveLength(10);
    expect(JSON.stringify(line)).not.toMatch(/[֐-׿]/);
  });

  it('FAST_ENGINE_SHADOW_RATE=0: nothing is sampled', async () => {
    const a = await area({ env: { FAST_ENGINE: 'shadow', FAST_ENGINE_SHADOW_RATE: '0' } });
    await post(a, { items: basketOf(a, 'none', 5), location: CENTRE, radiusKm: 10 });
    expect((await health(a)).snapshots.shadow.sampled).toBe(0);
  });

  it('the sample follows the rate (the draw is injected)', async () => {
    const draws = [0.05, 0.5, 0.09, 0.95];
    const a = await area({ env: { FAST_ENGINE: 'shadow', FAST_ENGINE_SHADOW_RATE: '0.1' }, deps: { random: () => draws.shift() ?? 1 } });
    for (let r = 0; r < 4; r++) {
      await post(a, { items: basketOf(a, `rate${r}`, 5), location: CENTRE, radiusKm: 10 });
      await shadowDone(a);
    }
    expect((await health(a)).snapshots.shadow).toMatchObject({ sampled: 2, same: 2 });
  });
});

describe('FAST_ENGINE_CHAINS (R7, stage C)', () => {
  it('parses all, chain keys and chain ids', () => {
    expect(fastEngineChains('all')).toBeNull();
    expect(fastEngineChains('')).toBeNull();
    expect(fastEngineChains('victory, 7290058140886 ,c1')).toEqual(new Set(['7290696200003', '7290058140886', 'c1']));
  });

  it('a served chain\'s unknown store is pending (no source call); another chain\'s unknown store is fetched as on the classic path', async () => {
    const a = await area({ env: { FAST_ENGINE: 'on', FAST_ENGINE_CHAINS: 'c1,cf,cg' } });
    const items = basketOf(a, 'chains', 10, false);
    const served = a.stores.find((s) => s.chainId === 'c1')!.id;
    // every c3 store loses a basket product's row: no c3 store is complete, so the classic way fetches one (chain diversity)
    const others = a.stores.filter((s) => s.chainId === 'c3').map((s) => s.id);
    const del = a.s.h.raw.prepare('DELETE FROM price_cache WHERE store_id = ? AND product_id = ?');
    for (const id of [served, ...others]) del.run(id, items[0].productId);
    a.snapshots.invalidate('all');
    const before = a.s.fake.calls.length;
    const body = await post(a, { items, location: CENTRE, radiusKm: 10 });
    expect(body.meta.engine).toBe('fast');
    expect(body.pending).toContain(served);
    const totals = a.s.fake.calls.slice(before).filter((c) => c.path === '/basket/total').map((c) => String(c.body.storeId));
    expect(totals.some((id) => others.includes(id))).toBe(true);
    expect(totals).not.toContain(served);
    for (const id of totals) expect(body.pending).not.toContain(id);
    expect(body.meta.sourceCalls.networkRequests).toBeGreaterThan(0);
    expect((await health(a)).snapshots.chains).toEqual(['c1', 'cf', 'cg']);
  });

  it('with every store known, a chain subset gives the classic answer (seeded cases)', async () => {
    const a = await area({ env: { FAST_ENGINE: 'on', FAST_ENGINE_CHAINS: 'c1,cf', FAST_ENGINE_STORES: '40' } });
    for (let c = 0; c < 24; c++) {
      const payload = {
        items: basketOf(a, `sub${c}`, [1, 3, 25, 50][c % 4]),
        location: CENTRE,
        radiusKm: [1, 3, 5, 10][Math.floor(unit(`r${c}`) * 4)],
        preferences: { rankingMode: (['cheapest', 'nearest', 'balanced'] as const)[c % 3] },
      };
      a.s.env.FAST_ENGINE = 'off';
      const classic = await post(a, payload);
      a.s.env.FAST_ENGINE = 'on';
      const fast = await post(a, payload);
      expect(fast.meta.engine).toBe('fast');
      expect(strip(fast), `case ${c}`).toEqual(strip(classic));
    }
  });
});

describe("the owner's pin (R7, stage C)", () => {
  it('pinning a files chain to PriceIL takes effect at the next comparison, no restart; both paths agree before and after', async () => {
    const a = await area({ env: { FAST_ENGINE: 'on', FAST_ENGINE_STORES: '40' } });
    const payload = { items: basketOf(a, 'pin', 10), location: CENTRE, radiusKm: 10, topN: 20 };
    const sources = (b: any) => new Set(b.options.filter((o: any) => o.store.chainId === 'cf').map((o: any) => o.priceSource));
    const before = await post(a, payload);
    expect(sources(before).has('files')).toBe(true);
    const files = new PriceFileRepository(a.s.h.raw);
    const { since: _s, ...state } = files.chainSourceOf('cf');
    files.setChainSource('cf', pinChainSource(state, 'priceil'), AREA_NOW); // what pnpm prices:pin writes
    const after = await post(a, payload);
    expect(after.meta.engine).toBe('fast');
    expect([...sources(after)]).toEqual(['priceil']);
    // the classic path agrees once it has looked up the pack sizes of the PriceIL name matches the pin brought in (the fast path
    // never asks on the request path, D-45: it has them from the next comparison on)
    a.s.env.FAST_ENGINE = 'off';
    const classic = await post(a, payload);
    a.s.env.FAST_ENGINE = 'on';
    expect(strip(await post(a, payload))).toEqual(strip(classic));
  });
});

describe('health and status (R8, stage C)', () => {
  it('FAST_ENGINE=off: no snapshots block, no fastEngine in status', async () => {
    const a = await area();
    expect((await health(a)).snapshots).toBeNull();
    expect((await a.app.inject({ url: '/v1/status' })).json().fastEngine).toBeNull();
  });

  it('on: areas, size, age, hit rate and answers; status lists the areas by an opaque id', async () => {
    const a = await area({ env: { FAST_ENGINE: 'on' } });
    const payload = { items: basketOf(a, 'health', 10), location: CENTRE, radiusKm: 10 };
    await post(a, payload);
    a.setClock(new Date(AREA_NOW.getTime() + 90_000));
    await post(a, payload);
    const h = await health(a);
    expect(h.status).toBe('ok');
    expect(h.snapshots).toMatchObject({ engine: 'on', chains: 'all', areas: 1, paused: false, oldestAgeSeconds: 90, hitRate: 0.5, fastAnswers: 2, fallbacks: 0, lastFallback: null });
    expect(h.snapshots.memoryMb).toBeGreaterThanOrEqual(0);
    const st = (await a.app.inject({ url: '/v1/status' })).json().fastEngine;
    expect(st.areaList).toHaveLength(1);
    expect(st.areaList[0]).toMatchObject({ radiusKm: 10, ageSeconds: 90, idleSeconds: 0 });
    expect(st.areaList[0].id).toMatch(/^[0-9a-f]{10}$/);
    expect(JSON.stringify(st)).not.toContain('32.09');
  });

  it('snapshots paused (heap above 80 %): comparisons still answer; health turns degraded only after 10 minutes', async () => {
    let heap = 0.9;
    const a = await area({ env: { FAST_ENGINE: 'off' }, heapUse: () => heap });
    const payload = { items: basketOf(a, 'pause', 10), location: CENTRE, radiusKm: 10 };
    // the classic path first: it looks up the pack sizes the fast path then finds locally (D-45)
    const classic = await post(a, payload);
    a.s.env.FAST_ENGINE = 'on';
    const paused = await post(a, payload);
    expect(paused.meta.engine).toBe('fast');
    expect(strip(paused)).toEqual(strip(classic));
    expect(a.snapshots.stats().rows).toBe(0); // nothing kept
    let h = await health(a);
    expect(h.snapshots.paused).toBe(true);
    expect(h.status).toBe('ok');
    a.setClock(new Date(AREA_NOW.getTime() + 11 * 60_000));
    h = await health(a);
    expect(h.snapshots.pausedSeconds).toBe(660);
    expect(h.status).toBe('degraded');
    // the heap goes down: rows are kept again, the answers stay the classic path's
    heap = 0.3;
    a.setClock(AREA_NOW);
    expect(strip(await post(a, payload))).toEqual(strip(classic));
    expect(a.snapshots.stats().rows).toBeGreaterThan(0);
    h = await health(a);
    expect(h.snapshots.paused).toBe(false);
    expect(h.status).toBe('ok');
  });
});
