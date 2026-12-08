import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { StoreRepository } from '../repos/stores';
import { freshDb } from '../test/context';
import { CAPABILITIES, type ChainAdapter, type RemoteFile } from './adapters';
import { israelClock, parseChainList, TransparencyIngest, TransparencyScheduler, type ChainRunReport } from './ingest';
import { PromotionRepository } from './repo';
import type { TransparencyStoresFile } from './stores';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const NOW = new Date('2026-12-06T08:00:00Z'); // 10:00 Israel time
const SHUF = '7290027600007';
const RAMI = '7290058140886';
const gz = (name: string) => gzipSync(readFileSync(join(FIX, name)));

const mapping: TransparencyStoresFile = {
  generated: '2026-12-06',
  chains: {
    [SHUF]: { name: 'שופרסל', fileStores: 3, dbStores: 3, matchedDbStores: 3, stores: { '1': ['525', '9525'], '2': ['526'], '99': ['999'] }, manual: {}, unmatched: [] },
    [RAMI]: { name: 'רמי לוי', fileStores: 1, dbStores: 1, matchedDbStores: 1, stores: { '733': ['489'] }, manual: {}, unmatched: [] },
  },
};

/** stores near the one compared area: 525 and 526 (Shufersal) and 489 (Rami Levy); 999 is far away */
const stores = {
  near: async () =>
    [
      { id: '525', chainId: SHUF, chainName: 'שופרסל', name: 'שלי בן יהודה', city: 'תל אביב', distanceKm: 0.5 },
      { id: '526', chainId: SHUF, chainName: 'שופרסל', name: 'דיל', city: 'תל אביב', distanceKm: 1.2 },
      { id: '489', chainId: RAMI, chainName: 'רמי לוי', name: 'בן יהודה', city: 'תל אביב', distanceKm: 0.8 },
    ] as never,
} as unknown as StoreRepository;
const compareLog = { comparesSince: async () => [{ productIds: ['p'], lat: 32.08, lng: 34.78, radiusKm: 3, comparedAt: NOW }] };

function adapter(chainId: string, key: 'shufersal' | 'rami_levy', files: Record<string, () => Uint8Array>, opts: { listFails?: boolean } = {}) {
  const downloads: string[] = [];
  const a: ChainAdapter = {
    key,
    chainId,
    capabilities: CAPABILITIES[key],
    listFiles: async (_kind, ids = []) => {
      if (opts.listFails) throw new Error('HTTP 503 from portal');
      return ids.filter((id) => files[id]).map((id): RemoteFile => ({ chainId, kind: 'PromoFull', name: `PromoFull${chainId}-001-${id}-20261206-030000.gz`, url: `u/${id}`, fileStoreId: id, publishedAt: new Date('2026-12-06T01:00:00Z') }));
    },
    download: async (f) => {
      downloads.push(f.fileStoreId!);
      return files[f.fileStoreId!]();
    },
  };
  return { a, downloads };
}

describe('daily promotions ingest', () => {
  it('fetches only mapped branches inside the compared areas, stores their promotions for every DB row, and skips an unchanged file by checksum', async () => {
    const h = freshDb();
    const repo = new PromotionRepository(h.db);
    let shufBytes = gz('promofull-shufersal.xml');
    const shuf = adapter(SHUF, 'shufersal', { '1': () => shufBytes, '2': () => shufBytes });
    const rami = adapter(RAMI, 'rami_levy', { '733': () => gz('promofull-rami-levy.xml') });
    const ingest = new TransparencyIngest({ repo, adapters: [shuf.a, rami.a], mapping, stores, compareLog, config: { REFRESH_LOG_DAYS: 30, REFRESH_STORES_PER_AREA: 40, CITY_LEVEL_MIN_DISTANCE_KM: 0 }, now: () => NOW });

    const first = await ingest.run();
    expect(first.map((r) => [r.chain, r.stores, r.stored, r.unchanged, r.failed, r.ok])).toEqual([
      ['shufersal', 2, 2, 0, 0, true],
      ['rami_levy', 1, 1, 0, 0, true],
    ]);
    expect(first[0].kept).toBe(6); // 3 per file, two files
    expect(first[0].skipped).toMatchObject({ coupon: 2, weighted_bundle: 2, reward_type: 2 });
    expect(first[1].clubLabels).toEqual({ '1': ['מועדון שיווק השקמה', 'מועדון חברתי'] });
    expect(shuf.downloads.sort()).toEqual(['1', '2']); // file store 99 (DB 999) is outside every compared area
    const at525 = await repo.forStores(['525', '9525', '526', '489'], ['7290000000101', '7290000000201'], NOW, 36);
    expect([...at525.keys()].sort()).toEqual(['489', '525', '526', '9525']);
    expect(at525.get('9525')!.promos.map((p) => p.promoId)).toEqual(['900101']);

    // same bytes again: downloaded, not parsed; the publish time stays
    const again = await ingest.run();
    expect(again.map((r) => [r.stored, r.unchanged])).toEqual([[0, 2], [0, 1]]);
    // a changed file is stored again
    shufBytes = gzipSync(readFileSync(join(FIX, 'promofull-shufersal.xml'), 'utf8').replace('<DiscountedPrice>19.90</DiscountedPrice>', '<DiscountedPrice>18.90</DiscountedPrice>'));
    expect((await ingest.run())[0]).toMatchObject({ stored: 2, unchanged: 0 });
    await h.close();
  });

  it('a chain whose portal fails keeps its earlier data, is reported as failed, and does not stop the other chains; a branch with no file is a failure', async () => {
    const h = freshDb();
    const repo = new PromotionRepository(h.db);
    const shuf = adapter(SHUF, 'shufersal', {}, { listFails: true });
    const rami = adapter(RAMI, 'rami_levy', {}); // lists nothing for 733
    const ingest = new TransparencyIngest({ repo, adapters: [shuf.a, rami.a], mapping, stores, compareLog, config: { REFRESH_LOG_DAYS: 30, REFRESH_STORES_PER_AREA: 40, CITY_LEVEL_MIN_DISTANCE_KM: 0 }, now: () => NOW });
    const [s, r] = await ingest.run();
    expect(s).toMatchObject({ ok: false, failed: 2, error: 'HTTP 503 from portal' });
    expect(r).toMatchObject({ ok: false, failed: 1, error: 'every store file failed' });
    expect(ingest.chainFailed(SHUF)).toBe(true);
    const summary = await repo.summary();
    expect(summary).toEqual([expect.objectContaining({ chainId: RAMI, stores: 1, failedStores: 1, promotions: 0 })]);
    await h.close();
  });

  it('TRANSPARENCY_CHAINS: known chain names only, once each', () => {
    expect(parseChainList(' shufersal, RAMI_LEVY ,nope,shufersal')).toEqual(['shufersal', 'rami_levy']);
  });
});

describe('daily schedule (Israel time)', () => {
  const report = (ok: boolean) => [{ ok } as ChainRunReport];
  function setup(results: boolean[]) {
    const kv = new Map<string, string>();
    let now = new Date('2026-12-06T04:00:00Z'); // 06:00 Israel
    let runs = 0;
    const ingest = { run: async () => report(results[runs++] ?? true) };
    const make = () => new TransparencyScheduler(ingest, { runAt: '06:30', state: { get: async (k) => kv.get(k) ?? null, set: async (k, v) => void kv.set(k, v) }, now: () => now });
    return { make, set: (iso: string) => (now = new Date(iso)), runs: () => runs, kv };
  }

  it('waits for 06:30, runs once a day, and a restart the same day does not run again', async () => {
    const t = setup([true, true]);
    const s = t.make();
    expect(await s.tick()).toBe(false);
    t.set('2026-12-06T04:31:00Z'); // 06:31
    expect(await s.tick()).toBe(true);
    t.set('2026-12-06T09:00:00Z');
    expect(await s.tick()).toBe(false);
    expect(await t.make().tick()).toBe(false); // restarted API: the day is in the database
    expect(t.kv.get('transparency_last_run_day')).toBe('2026-12-06');
    t.set('2026-12-07T05:00:00Z'); // next day 07:00
    expect(await s.tick()).toBe(true);
    expect(t.runs()).toBe(2);
  });

  it('a run with a failed chain is repeated after an hour, not every check', async () => {
    const t = setup([false, true]);
    const s = t.make();
    t.set('2026-12-06T04:31:00Z');
    expect(await s.tick()).toBe(true);
    t.set('2026-12-06T05:00:00Z');
    expect(await s.tick()).toBe(false);
    t.set('2026-12-06T05:32:00Z');
    expect(await s.tick()).toBe(true);
    expect(t.kv.get('transparency_last_run_day')).toBe('2026-12-06');
    expect(t.runs()).toBe(2);
  });

  it('Israel clock across the summer-time change', () => {
    expect(israelClock(new Date('2026-07-01T03:30:00Z'))).toEqual({ date: '2026-07-01', minutes: 6 * 60 + 30 });
    expect(israelClock(new Date('2026-12-31T22:30:00Z'))).toEqual({ date: '2027-01-01', minutes: 30 });
  });
});

describe('area coverage (Phase 11 fitness check C2)', () => {
  it("counts each chain's stores in the compared areas and how many of them a file store feeds", async () => {
    const near = [
      { id: '525', chainId: SHUF, chainName: 'שופרסל', name: 'א', city: 'תל אביב', distanceKm: 0.5 },
      { id: '526', chainId: SHUF, chainName: 'שופרסל', name: 'ב', city: 'תל אביב', distanceKm: 1.2 },
      { id: '527', chainId: SHUF, chainName: 'שופרסל', name: 'ג (לא ממופה)', city: 'תל אביב', distanceKm: 1.5 },
      { id: '489', chainId: RAMI, chainName: 'רמי לוי', name: 'ד', city: 'תל אביב', distanceKm: 0.8 },
    ];
    const withUnmapped = {
      near: async () => near as never,
      allStores: async () => [...near, { id: '999', chainId: SHUF }] as never,
    } as unknown as StoreRepository;
    const h = freshDb();
    const shuf = adapter(SHUF, 'shufersal', {});
    const rami = adapter(RAMI, 'rami_levy', {});
    const ingest = new TransparencyIngest({ repo: new PromotionRepository(h.db), adapters: [shuf.a, rami.a], mapping, stores: withUnmapped, compareLog, config: { REFRESH_LOG_DAYS: 30, REFRESH_STORES_PER_AREA: 40, CITY_LEVEL_MIN_DISTANCE_KM: 0 }, now: () => NOW });
    expect(Object.fromEntries(await ingest.coverage())).toEqual({ [SHUF]: { inAreas: 3, mapped: 2 }, [RAMI]: { inAreas: 1, mapped: 1 } });
    expect([...(await ingest.targets()).get(SHUF)!.keys()]).toEqual(['1', '2']); // targets unchanged by the refactor
    await h.close();
  });
});
