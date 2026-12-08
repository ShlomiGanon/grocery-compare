import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { basketOf, CENTRE, syntheticArea, type SyntheticArea } from './synthetic-area';

/**
 * Phase 11 Layer 3 speed guard (docs/PHASE11_LAYER3_DESIGN.md section 6, R1): a 50-item basket over 300 stores on the fast path,
 * snapshot warm and cold, p95 under 200 ms: twice the R1 target, so a slower CI machine passes and a regression of the kind stage B
 * removed (a full detail for every store, a slow cold read) still fails. The measured numbers are in README "Performance" and come
 * from `pnpm --filter @grocery/api engine:measure`, not from this test.
 */
const LIMIT_MS = 200;
const RUNS = 15;
let a: SyntheticArea;
beforeAll(async () => {
  a = await syntheticArea({ stores: 300, products: 60, spacingKm: 9.5 / 300, env: { FAST_ENGINE: 'on' } });
}, 120_000);
afterAll(async () => {
  await a?.close();
});

const p95 = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.ceil(0.95 * xs.length) - 1];

async function timed(snapshot: 'warm' | 'cold') {
  const ms: number[] = [];
  for (let r = -2; r < RUNS; r++) {
    const payload = { items: basketOf(a, `perf${snapshot}:${r}`, 50), location: CENTRE, radiusKm: 10 };
    if (snapshot === 'warm') await a.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload });
    else a.snapshots.invalidate('all');
    const t = performance.now();
    const res = await a.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload });
    const dt = performance.now() - t;
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.meta.engine).toBe('fast');
    expect(body.meta.snapshotAgeMs === null).toBe(snapshot === 'cold');
    if (r >= 0) ms.push(dt);
  }
  return p95(ms);
}

describe('fast path speed, 50 items × 300 stores (Phase 11 Layer 3, R1 guard)', () => {
  it(`snapshot warm: p95 under ${LIMIT_MS} ms`, async () => {
    expect(await timed('warm')).toBeLessThan(LIMIT_MS);
  }, 60_000);
  it(`snapshot cold (slice read from SQLite): p95 under ${LIMIT_MS} ms`, async () => {
    expect(await timed('cold')).toBeLessThan(LIMIT_MS);
  }, 60_000);
});
