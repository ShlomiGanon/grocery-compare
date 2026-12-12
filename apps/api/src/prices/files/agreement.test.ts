import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../../db/database';
import { freshDb } from '../../test/context';
import { agreementPlan, runAgreement, type FreshPrice } from './agreement';
import type { PriceRecord } from './price-record';
import { PriceFileRepository } from './repo';

const CHAIN = '7290696200003';
const NOW = new Date('2026-12-09T05:30:00Z');
const rec = (barcode: string, price: number): PriceRecord => ({ barcode, price, isWeighted: false, internalCode: false, name: barcode, manufacturer: null, unitOfMeasure: null, quantity: null, priceUpdatedAtLocal: null });

let h: DbHandle;
let repo: PriceFileRepository;

/** 40 barcodes at s1 and 20 at s2, priced the same in the file and in PriceIL's cache */
beforeEach(() => {
  h = freshDb();
  h.raw.exec(`
    INSERT INTO chains(id, name_he) VALUES ('${CHAIN}', 'ויקטורי');
    INSERT INTO stores(id, chain_id, name, lat, lng) VALUES ('s1', '${CHAIN}', 'א', 32.1, 34.8), ('s2', '${CHAIN}', 'ב', 32.2, 34.9);
  `);
  repo = new PriceFileRepository(h.raw);
  const run = repo.startRun(CHAIN, 'full', NOW);
  const meta = (name: string) => ({ chainId: CHAIN, fileStoreId: name, kind: 'PriceFull' as const, fileName: name, publishedAt: new Date('2026-12-09T03:00:00Z'), hash: name, bytes: 1 });
  const codes = (n: number) => Array.from({ length: n }, (_, i) => String(7290000000000 + i));
  repo.applyFull(run, meta('1'), ['s1'], codes(40).map((c, i) => rec(c, 10 + i)), NOW);
  repo.applyFull(run, meta('2'), ['s2'], codes(20).map((c, i) => rec(c, 10 + i)), NOW);
  const ins = h.raw.prepare("INSERT INTO price_cache(store_id, product_id, price, match_kind, item_code, item_name, fetched_at) VALUES (?, ?, ?, 'exact', ?, NULL, '2026-12-09T04:00:00.000Z')");
  codes(40).forEach((c, i) => ins.run('s1', `p${i}`, 10 + i, c));
  codes(20).forEach((c, i) => ins.run('s2', `p${i}`, 10 + i, c));
});
afterEach(() => h.close());

/** PriceIL as the stub answers it: the cached price times `factor`, same barcode */
const priceil = (factor: (i: number) => number, calls: string[] = []) => async (storeId: string, productIds: string[]): Promise<FreshPrice[]> => {
  calls.push(storeId);
  return productIds.map((pid) => {
    const i = Number(pid.slice(1));
    return { productId: pid, price: Math.round((10 + i) * factor(i) * 100) / 100, matchKind: 'exact', itemCode: String(7290000000000 + i) };
  });
};

describe('agreement check (C6)', () => {
  it('the plan (dry run): 50 pairs from as few stores as possible, and the request count; nothing written', () => {
    const plan = agreementPlan(repo, CHAIN, 50, 30);
    expect(plan.pairs).toHaveLength(50);
    expect(plan.stores.map((s) => [s.storeId, s.productIds.length])).toEqual([['s1', 40], ['s2', 10]]);
    expect(plan.requests).toBe(3); // s1: 2 batches of ≤ 30, s2: 1
    expect(h.raw.prepare('SELECT count(*) FROM fitness_results').pluck().get()).toBe(0);
  });

  it('agreeing prices pass: one C6 row for the chain, and the chain is cleared for files without moving its source', async () => {
    const calls: string[] = [];
    const out = await runAgreement({ repo, fetch: priceil(() => 1, calls), now: () => NOW }, agreementPlan(repo, CHAIN, 50, 30));
    expect(calls).toEqual(['s1', 's2']); // one call per store
    expect(out.compared).toHaveLength(50);
    expect(out.check).toMatchObject({ check: 'C6', passed: true, median: 0, withinShare: 1 });
    expect(h.raw.prepare('SELECT "check", passed, run_id, store_id FROM fitness_results').all()).toEqual([{ check: 'C6', passed: 1, run_id: null, store_id: null }]);
    expect(repo.chainSourceOf(CHAIN)).toMatchObject({ servedFrom: 'priceil', agreementPassedAt: NOW.toISOString() });
    // a second pass keeps the first clearance time
    await runAgreement({ repo, fetch: priceil(() => 1), now: () => new Date(NOW.getTime() + 60_000) }, agreementPlan(repo, CHAIN, 50, 30));
    expect(repo.chainSourceOf(CHAIN).agreementPassedAt).toBe(NOW.toISOString());
  });

  it('a chain whose prices disagree fails and stays as it was', async () => {
    const out = await runAgreement({ repo, fetch: priceil((i) => (i % 2 ? 1.1 : 1)), now: () => NOW }, agreementPlan(repo, CHAIN, 50, 30));
    expect(out.check.passed).toBe(false); // half the pairs are 10 % off: only 50 % within 5 %
    expect(repo.chainSourceOf(CHAIN)).toMatchObject({ servedFrom: 'priceil', agreementPassedAt: null });
    expect(repo.lastAgreement(CHAIN)).toMatchObject({ passed: false });
  });

  it('pairs PriceIL no longer prices as exact under the same barcode, or of a store that failed, are dropped; too few pairs fail', async () => {
    const fetch = async (storeId: string, productIds: string[]): Promise<FreshPrice[]> => {
      if (storeId === 's2') throw new Error('timeout');
      return productIds.map((pid, i) => ({ productId: pid, price: 10 + Number(pid.slice(1)), matchKind: i % 4 === 0 ? 'name' : 'exact', itemCode: String(7290000000000 + Number(pid.slice(1))) }));
    };
    const out = await runAgreement({ repo, fetch, now: () => NOW }, agreementPlan(repo, CHAIN, 50, 30));
    expect(out.compared).toHaveLength(30); // 40 at s1 minus every 4th; s2's 10 dropped
    expect(out.dropped).toBe(20);
    expect(out.check.passed).toBe(true); // exactly the 30-pair minimum
    const fewer = await runAgreement({ repo, fetch, now: () => NOW }, agreementPlan(repo, CHAIN, 20, 30));
    expect(fewer.check.passed).toBe(false);
  });
});
