import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../../db/database';
import { freshDb } from '../../test/context';
import type { CheckResult } from './fitness';
import type { PriceRecord } from './price-record';
import { localToUtc, PriceFileRepository, type FileMeta } from './repo';

const CHAIN = '7290696200003';
const NOW = new Date('2026-12-09T05:30:00Z');
const rec = (barcode: string, price: number, extra: Partial<PriceRecord> = {}): PriceRecord => ({
  barcode,
  price,
  isWeighted: false,
  internalCode: false,
  name: `פריט ${barcode}`,
  manufacturer: null,
  unitOfMeasure: null,
  quantity: null,
  priceUpdatedAtLocal: '2026-12-08T10:00:00.000',
  ...extra,
});
const file = (name: string, kind: 'PriceFull' | 'Price' = 'PriceFull', publishedAt = '2026-12-09T03:00:00Z', hash = `h-${name}`): FileMeta => ({
  chainId: CHAIN,
  fileStoreId: '75',
  kind,
  fileName: name,
  publishedAt: new Date(publishedAt),
  hash,
  bytes: 1000,
});

let h: DbHandle;
let repo: PriceFileRepository;
const rows = (storeId: string) => h.raw.prepare('SELECT barcode, price, promo_price, club_price, club_id FROM store_prices WHERE store_id = ? ORDER BY barcode').all(storeId) as Array<{ barcode: string; price: number; promo_price: number | null; club_price: number | null; club_id: string | null }>;
const count = (t: string) => (h.raw.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;

beforeEach(() => {
  h = freshDb();
  h.raw.exec(`
    INSERT INTO chains(id, name_he) VALUES ('${CHAIN}', 'ויקטורי'), ('other', 'רשת');
    INSERT INTO stores(id, chain_id, name, lat, lng) VALUES ('s1', '${CHAIN}', 'א', 32.1, 34.8), ('s1b', '${CHAIN}', 'א (כפול)', 32.1, 34.8), ('s2', '${CHAIN}', 'ב', 32.2, 34.9), ('x', 'other', 'ג', 32.3, 34.9);
  `);
  repo = new PriceFileRepository(h.raw);
});
afterEach(() => h.close());

describe('full files', () => {
  it("replaces exactly the mapped stores' rows (one branch can feed two DB stores), and nothing else", () => {
    const run = repo.startRun(CHAIN, 'full', NOW);
    repo.applyFull(run, file('f-s2'), ['s2'], [rec('1111', 5)], NOW);
    repo.applyFull(run, file('f1'), ['s1', 's1b'], [rec('1000', 10), rec('2000', 20), rec('3000', 30)], NOW);
    repo.applyFull(run, file('f2', 'PriceFull', '2026-12-10T03:00:00Z'), ['s1', 's1b'], [rec('1000', 11), rec('4000', 40)], NOW);
    expect(rows('s1').map((r) => [r.barcode, r.price])).toEqual([
      ['1000', 11],
      ['4000', 40],
    ]);
    expect(rows('s1b')).toEqual(rows('s1'));
    expect(rows('s2').map((r) => r.barcode)).toEqual(['1111']);
    const state = repo.stateOf(['s1']).get('s1')!;
    expect(state).toMatchObject({ fullHash: 'h-f2', fullPublishedAt: '2026-12-10T03:00:00.000Z', servedFrom: 'files', deltaPublishedAt: null });
    // the chain's items keep when they were first seen and gain the newest names
    expect(count('chain_items')).toBe(5);
  });

  it('keeps one row per barcode when a file lists a code twice (the last wins)', () => {
    repo.applyFull(repo.startRun(CHAIN, 'full', NOW), file('f1'), ['s1'], [rec('1000', 10), rec('1000', 12)], NOW);
    expect(rows('s1').map((r) => r.price)).toEqual([12]);
  });

  it('a failure after the delete rolls everything back: the store keeps its rows, state and no new file', () => {
    const run = repo.startRun(CHAIN, 'full', NOW);
    repo.applyFull(run, file('f1'), ['s1'], [rec('1000', 10), rec('2000', 20)], NOW);
    const before = { rows: rows('s1'), state: repo.stateOf(['s1']).get('s1'), files: count('source_files') };
    // the second item cannot be written (price is NOT NULL): the insert throws after the store's rows were deleted
    expect(() => repo.applyFull(run, file('f2'), ['s1'], [rec('1000', 11), rec('2000', null as unknown as number)], NOW)).toThrow();
    expect({ rows: rows('s1'), state: repo.stateOf(['s1']).get('s1'), files: count('source_files') }).toEqual(before);
  });

  it('writes a large file in chunks', () => {
    const many = Array.from({ length: 1234 }, (_, i) => rec(String(100000 + i), 1 + i / 100));
    repo.applyFull(repo.startRun(CHAIN, 'full', NOW), file('big'), ['s1'], many, NOW);
    expect(count('store_prices')).toBe(1234);
  });

  it('the hash skip: an unchanged file is recorded as such and writes no price', () => {
    const run = repo.startRun(CHAIN, 'full', NOW);
    repo.applyFull(run, file('f1', 'PriceFull', '2026-12-09T03:00:00Z', 'same'), ['s1', 's1b'], [rec('1000', 10)], NOW);
    expect(repo.isUnchanged(['s1', 's1b'], 'same')).toBe(true);
    expect(repo.isUnchanged(['s1', 's2'], 'same')).toBe(false); // s2 has no file yet
    expect(repo.isUnchanged([], 'same')).toBe(false);
    const fileId = repo.recordFile(run, file('f1-again', 'PriceFull', '2026-12-10T03:00:00Z', 'same'), 'unchanged', NOW);
    expect(h.raw.prepare('SELECT status FROM source_files WHERE id = ?').get(fileId)).toEqual({ status: 'unchanged' });
    expect(rows('s1').map((r) => r.price)).toEqual([10]);
  });

  it('records a file seen again once, with its latest outcome', () => {
    const run = repo.startRun(CHAIN, 'full', NOW);
    const a = repo.recordFile(run, file('f1'), 'failed', NOW, 'HTTP 503');
    const b = repo.recordFile(run, file('f1'), 'rejected', NOW, 'F1');
    expect(b).toBe(a);
    expect(h.raw.prepare('SELECT status, reason FROM source_files').all()).toEqual([{ status: 'rejected', reason: 'F1' }]);
  });
});

describe('price deltas', () => {
  it('upsert the changed items and never delete one', () => {
    const run = repo.startRun(CHAIN, 'full', NOW);
    repo.applyFull(run, file('f1'), ['s1'], [rec('1000', 10), rec('2000', 20)], NOW);
    repo.applyDelta(run, file('d1', 'Price', '2026-12-09T06:20:00Z'), ['s1'], [rec('2000', 19.9), rec('5000', 50)], NOW);
    expect(rows('s1').map((r) => [r.barcode, r.price])).toEqual([
      ['1000', 10],
      ['2000', 19.9],
      ['5000', 50],
    ]);
    expect(repo.stateOf(['s1']).get('s1')!.deltaPublishedAt).toBe('2026-12-09T06:20:00.000Z');
  });

  it('are refused for a store with no full file', () => {
    expect(() => repo.applyDelta(repo.startRun(CHAIN, 'delta', NOW), file('d1', 'Price'), ['s2'], [rec('1000', 1)], NOW)).toThrow(/no full file applied yet for store\(s\) s2/);
    expect(count('source_files')).toBe(0);
  });

  it('a gap is marked once and cleared by the next full file', () => {
    const run = repo.startRun(CHAIN, 'full', NOW);
    repo.applyFull(run, file('f1'), ['s1'], [rec('1000', 10)], NOW);
    repo.markGap(['s1'], new Date('2026-12-09T07:20:00Z'));
    repo.markGap(['s1'], new Date('2026-12-09T08:20:00Z'));
    expect(repo.stateOf(['s1']).get('s1')!.deltaGapSince).toBe('2026-12-09T07:20:00.000Z');
    repo.applyFull(run, file('f2', 'PriceFull', '2026-12-09T09:00:00Z'), ['s1'], [rec('1000', 10)], NOW);
    expect(repo.stateOf(['s1']).get('s1')).toMatchObject({ deltaGapSince: null, deltaPublishedAt: null });
  });
});

describe('promotion shortcuts', () => {
  function promo(key: string, o: { rule: 'unit_price' | 'percent' | 'bundle'; price?: number; rate?: number; club?: string; minQty?: number; ends?: string; stores?: string[]; barcodes?: string[] }) {
    h.raw
      .prepare('INSERT INTO promotions(promo_key, chain_id, promo_id, club_id, reward_type, rule, discounted_price, discount_rate, min_qty, starts_at, ends_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)')
      .run(key, CHAIN, key, o.club ?? '0', o.rule, o.price ?? null, o.rate ?? null, o.minQty ?? null, '2026-12-01T00:00:00Z', o.ends ?? '2026-12-31T00:00:00Z');
    for (const s of o.stores ?? ['s1']) h.raw.prepare('INSERT INTO promotion_stores(promo_key, store_id) VALUES (?, ?)').run(key, s);
    for (const b of o.barcodes ?? ['1000']) h.raw.prepare('INSERT INTO promotion_items(promo_key, barcode) VALUES (?, ?)').run(key, b);
  }

  it('take the best running single-unit offer for everyone and for a club; bundles and weighted items get none', () => {
    promo('a', { rule: 'unit_price', price: 8 });
    promo('b', { rule: 'percent', rate: 30 }); // 10 → 7: better than a
    promo('c', { rule: 'unit_price', price: 5, club: '1' });
    promo('d', { rule: 'bundle', price: 15, minQty: 3 }); // not a single-unit offer
    promo('e', { rule: 'unit_price', price: 1, ends: '2026-12-05T00:00:00Z' }); // over
    promo('w', { rule: 'unit_price', price: 1, barcodes: ['2000'] });
    repo.applyFull(repo.startRun(CHAIN, 'full', NOW), file('f1'), ['s1'], [rec('1000', 10), rec('2000', 30, { isWeighted: true }), rec('3000', 3)], NOW);
    expect(rows('s1')).toEqual([
      { barcode: '1000', price: 10, promo_price: 7, club_price: 5, club_id: '1' },
      { barcode: '2000', price: 30, promo_price: null, club_price: null, club_id: null },
      { barcode: '3000', price: 3, promo_price: null, club_price: null, club_id: null },
    ]);
  });

  it('follow a change of the promotions', () => {
    repo.applyFull(repo.startRun(CHAIN, 'full', NOW), file('f1'), ['s1'], [rec('1000', 10)], NOW);
    expect(rows('s1')[0].promo_price).toBeNull();
    promo('a', { rule: 'unit_price', price: 8 });
    repo.refreshShortcuts(['s1'], NOW);
    expect(rows('s1')[0].promo_price).toBe(8);
    h.raw.exec("DELETE FROM promotions WHERE promo_key = 'a'");
    repo.refreshShortcuts(['s1'], NOW);
    expect(rows('s1')[0].promo_price).toBeNull();
  });
});

describe('orphan cleanup', () => {
  it('drops unkept stores, items unseen for 30 days and old files, runs and results, but never a file behind current rows', () => {
    const old = new Date('2026-11-01T05:00:00Z');
    const oldRun = repo.startRun(CHAIN, 'full', old);
    repo.applyFull(oldRun, file('f-old'), ['s1'], [rec('1000', 10)], old); // s1's current file: kept however old
    repo.recordFile(oldRun, file('f-rejected'), 'rejected', old, 'F2');
    const fail: CheckResult = { check: 'F1', level: 'file', value: 0.5, threshold: '≥ 99 %', passed: false, action: 'reject-file', evaluated: true };
    repo.recordFitness(oldRun, CHAIN, 's1', [fail], old);
    const run = repo.startRun(CHAIN, 'full', NOW);
    repo.applyFull(run, file('f-s2'), ['s2'], [rec('2000', 20)], NOW);

    const removed = repo.cleanup(NOW, ['s1']);
    expect(removed).toEqual({ prices: 1, states: 1, chainItems: 1, sourceFiles: 1, fitness: 1, runs: 0 });
    expect(rows('s1')).toHaveLength(1);
    expect(rows('s2')).toEqual([]);
    expect(h.raw.prepare('SELECT file_name FROM source_files ORDER BY file_name').all()).toEqual([{ file_name: 'f-old' }, { file_name: 'f-s2' }]);
  });

  it('a deleted store takes its prices and state with it', () => {
    repo.applyFull(repo.startRun(CHAIN, 'full', NOW), file('f1'), ['s1'], [rec('1000', 10)], NOW);
    h.raw.exec("DELETE FROM stores WHERE id = 's1'");
    expect([count('store_prices'), count('store_price_state')]).toEqual([0, 0]);
  });
});

it('PriceUpdateTime (Israel local time) is stored in UTC', () => {
  expect(localToUtc('2026-12-04T11:39:41.000')).toBe('2026-12-04T09:39:41.000Z');
  expect(localToUtc('2026-07-04 11:39')).toBe('2026-07-04T08:39:00.000Z');
  expect(localToUtc('יום ראשון')).toBeNull();
  expect(localToUtc(null)).toBeNull();
});
