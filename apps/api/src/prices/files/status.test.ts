import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../../db/database';
import { freshDb } from '../../test/context';
import { filePriceSource } from './compare-source';
import type { PriceRecord } from './price-record';
import { PriceFileRepository, type FileMeta } from './repo';
import { priceFilesStatus, priceFilesTrouble } from './status';

const CHAIN = '7290696200003';
const NOW = new Date('2026-12-09T05:30:00Z');
const rec = (barcode: string, price: number): PriceRecord => ({ barcode, price, isWeighted: false, internalCode: false, name: barcode, manufacturer: null, unitOfMeasure: null, quantity: null, priceUpdatedAtLocal: null });
const file = (name: string, publishedAt = '2026-12-09T03:00:00Z'): FileMeta => ({ chainId: CHAIN, fileStoreId: '75', kind: 'PriceFull', fileName: name, publishedAt: new Date(publishedAt), hash: `h-${name}`, bytes: 1 });

let h: DbHandle;
let repo: PriceFileRepository;
const cache = (storeId: string, productId: string, price: number, code: string, kind = 'exact', at = '2026-12-09T04:00:00.000Z') =>
  h.raw.prepare('INSERT INTO price_cache(store_id, product_id, price, match_kind, item_code, item_name, fetched_at) VALUES (?, ?, ?, ?, ?, NULL, ?)').run(storeId, productId, price, kind, code, at);

beforeEach(() => {
  h = freshDb();
  h.raw.exec(`
    INSERT INTO chains(id, name_he) VALUES ('${CHAIN}', 'ויקטורי'), ('other', 'רשת');
    INSERT INTO stores(id, chain_id, name, lat, lng) VALUES ('s1', '${CHAIN}', 'א', 32.1, 34.8), ('s2', '${CHAIN}', 'ב', 32.2, 34.9), ('x', 'other', 'ג', 32.3, 34.9);
  `);
  repo = new PriceFileRepository(h.raw);
  const run = repo.startRun(CHAIN, 'full', NOW);
  repo.applyFull(run, file('f1'), ['s1'], [rec('1000', 10), rec('2000', 20), rec('3000', 30)], NOW);
  repo.applyFull(run, file('f2'), ['s2'], [rec('1000', 11)], NOW);
});
afterEach(() => h.close());

describe('reads for the compare path', () => {
  it('pricesAt: only the listed barcodes at the asked stores', () => {
    const got = repo.pricesAt(['s1', 's2', 'x'], ['1000', '3000', '9999']);
    expect([...got.keys()].sort()).toEqual(['s1', 's2']);
    expect([...got.get('s1')!].map(([b, r]) => [b, r.price])).toEqual([['1000', 10], ['3000', 30]]);
    expect([...got.get('s2')!.keys()]).toEqual(['1000']);
  });

  it('filesStores: chain on files, store on files, file within the age limit, chain enabled', () => {
    const on = { servedFrom: 'files' as const, reason: null, passStreak: 2, agreementPassedAt: NOW.toISOString(), pinned: false };
    const stores = [{ id: 's1', chainId: CHAIN }, { id: 's2', chainId: CHAIN }, { id: 'x', chainId: 'other' }];
    const src = (chains = [CHAIN], maxAgeHours = 36) => filePriceSource(repo, { chains: new Set(chains), maxAgeHours });
    expect(src().filesStores(stores, NOW).size).toBe(0); // the chain is on PriceIL (never checked)
    repo.setChainSource(CHAIN, on, NOW);
    expect([...src().filesStores(stores, NOW)].map(([id, at]) => [id, at.toISOString()])).toEqual([['s1', '2026-12-09T03:00:00.000Z'], ['s2', '2026-12-09T03:00:00.000Z']]);
    expect(src([]).filesStores(stores, NOW).size).toBe(0); // not in PRICE_FILES_CHAINS
    expect(src([CHAIN], 2).filesStores(stores, NOW).size).toBe(0); // 2.5 h old file, 2 h limit
    repo.setServedFrom(['s2'], 'priceil', 'S1');
    expect([...src().filesStores(stores, NOW).keys()]).toEqual(['s1']);
  });
});

describe('the status block', () => {
  it('per chain: the source by the checks, stores, newest files, shadow differences against cached exact PriceIL prices', () => {
    cache('s1', 'p1', 10, '1000'); // same
    cache('s1', 'p2', 21, '2000'); // 1/21 ≈ 4.8 % off
    cache('s1', 'p3', 25, '3000'); // 20 % off
    cache('s1', 'p4', 9, '1000', 'name'); // not exact: ignored
    cache('s1', 'p5', 5, '7777'); // the file does not list it: ignored
    const st = priceFilesStatus({ repo, chains: [{ key: 'victory', chainId: CHAIN }], mode: 'shadow' });
    expect(st.chains[0]).toMatchObject({
      chain: 'victory',
      servedFrom: 'priceil',
      since: null,
      stores: 2,
      storesOnFiles: 2,
      lastFullAt: '2026-12-09T03:00:00.000Z',
      lastDeltaAt: null,
      agreement: null,
      meantForFiles: false,
      shadow: { pairs: 3, medianDiff: 0.0476, within5pct: 0.6667 },
    });
    expect(priceFilesTrouble(st)).toBe(false);
  });

  it('a chain cleared for files (C6 passed) but on PriceIL makes health degraded only with PRICE_FILES_MODE=on', () => {
    repo.setChainSource(CHAIN, { servedFrom: 'priceil', reason: 'C1', passStreak: 0, agreementPassedAt: NOW.toISOString(), pinned: false }, NOW);
    const chains = [{ key: 'victory', chainId: CHAIN }];
    expect(priceFilesTrouble(priceFilesStatus({ repo, chains, mode: 'shadow' }))).toBe(false);
    const on = priceFilesStatus({ repo, chains, mode: 'on' });
    expect(on.chains[0]).toMatchObject({ meantForFiles: true, reason: 'C1' });
    expect(priceFilesTrouble(on)).toBe(true);
    // pinned to PriceIL by the owner: meant to be there
    repo.setChainSource(CHAIN, { servedFrom: 'priceil', reason: 'owner', passStreak: 0, agreementPassedAt: NOW.toISOString(), pinned: true }, NOW);
    expect(priceFilesTrouble(priceFilesStatus({ repo, chains, mode: 'on' }))).toBe(false);
  });

  it('failing chain checks of the newest pass (C5 is a warning) and the newest agreement result', () => {
    const r1 = repo.startRun(CHAIN, 'full', NOW);
    const res = (check: string, passed: boolean) => ({ check, level: 'chain', value: 0.5, threshold: 'x', passed, action: 'chain-priceil' }) as never;
    repo.recordFitness(r1, CHAIN, null, [res('C1', false), res('C2', true)], NOW);
    const r2 = repo.startRun(CHAIN, 'full', new Date(NOW.getTime() + 1000));
    repo.recordFitness(r2, CHAIN, null, [res('C1', true), res('C3', false), res('C5', false)], NOW);
    repo.recordFitness(null, CHAIN, null, [res('C6', true)], new Date(NOW.getTime() + 2000));
    const st = priceFilesStatus({ repo, chains: [{ key: 'victory', chainId: CHAIN }], mode: 'shadow' }).chains[0];
    expect(st.failingChecks).toEqual(['C3']);
    expect(st.agreement).toMatchObject({ passed: true, medianDiff: 0.5 });
  });
});

describe('agreement-check pairs (C6)', () => {
  it('exact PriceIL prices whose barcode the file lists, from as few stores as possible, newest first', () => {
    cache('s1', 'p1', 10, '1000', 'exact', '2026-12-09T01:00:00.000Z');
    cache('s1', 'p2', 20, '2000', 'exact', '2026-12-09T02:00:00.000Z');
    cache('s1', 'p3', 30, '3000', 'name');
    cache('s2', 'p1', 11, '1000', 'exact', '2026-12-09T04:00:00.000Z');
    cache('x', 'p1', 11, '1000'); // another chain
    expect(repo.agreementPairs(CHAIN, 2).map((p) => [p.storeId, p.productId, p.barcode, p.filePrice, p.cachedPrice])).toEqual([
      ['s1', 'p2', '2000', 20, 20],
      ['s1', 'p1', '1000', 10, 10],
    ]);
    expect(repo.agreementPairs(CHAIN, 10).map((p) => p.storeId)).toEqual(['s1', 's1', 's2']);
  });
});
