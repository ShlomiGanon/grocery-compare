import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RegistryLearner } from '../catalog/learn';
import type { DbHandle } from '../db/database';
import { PriceFileRepository } from '../prices/files/repo';
import { freshDb } from '../test/context';
import { buildFilesSegment, buildPriceIlSegment, find, FLAG_CLUB, FLAG_WEIGHTED, MATCH_SHIFT, productIndex } from './segment';

const VIC = '7290696200003';
const NOW = new Date('2026-12-09T05:30:00Z');
const PUB = '2026-12-09T03:00:00.000Z';
let h: DbHandle;

beforeEach(() => {
  h = freshDb();
  h.raw.exec(`
    INSERT INTO chains(id, name_he) VALUES ('${VIC}', 'ויקטורי'), ('p', 'רשת');
    INSERT INTO stores(id, chain_id, name, lat, lng) VALUES ('s1', '${VIC}', 'א', 32.1, 34.8), ('p1', 'p', 'ב', 32.1, 34.8);
  `);
});
afterEach(() => h.close());

describe('store segments (Layer 2, section 3)', () => {
  it("a files segment equals the store's store_prices rows: weighted ×10, flags, sorted by product index; unlearned rows left out", () => {
    const repo = new PriceFileRepository(h.raw);
    const rec = (barcode: string, price: number, o: { weighted?: boolean; internal?: boolean } = {}) => ({ barcode, price, isWeighted: !!o.weighted, internalCode: !!o.internal, name: `n${barcode}`, manufacturer: null, unitOfMeasure: null, quantity: null, priceUpdatedAtLocal: '2026-12-01T10:00:00.000' });
    repo.applyFull(repo.startRun(VIC, 'full', NOW), { chainId: VIC, fileStoreId: '75', kind: 'PriceFull', fileName: 'f', publishedAt: new Date(PUB), hash: 'h', bytes: 1 }, ['s1'], [rec('7290000000011', 6.5), rec('4001', 0.79, { weighted: true, internal: true }), rec('7290000000028', 25)], NOW);
    h.raw.prepare("UPDATE store_prices SET club_price = 20, club_id = '1' WHERE barcode = '7290000000028'").run();
    new RegistryLearner(h.raw).learnChain(VIC, NOW);
    h.raw.prepare("INSERT INTO store_prices (store_id, barcode, price, source_file_id) VALUES ('s1', '7290000000099', 3, 1)").run(); // not learned yet
    const idx = productIndex(h.raw);
    const built = buildFilesSegment(h.raw, 's1', idx, { maxAgeHours: 36 })!;
    expect(built.unresolved).toBe(1);
    const seg = built.segment;
    expect(seg).toMatchObject({ storeId: 's1', chainId: VIC, source: 'files', validUntil: Date.parse(PUB) + 36 * 3_600_000 });
    expect([...seg.products]).toEqual([...seg.products].sort((a, b) => a - b));
    const row = (code: string) => find(seg, idx(h.raw.prepare('SELECT product_id FROM product_aliases WHERE chain_id = ? AND chain_item_code = ?').pluck().get(VIC, code) as string)!);
    expect(seg.price[row('7290000000011')]).toBeCloseTo(6.5);
    expect(seg.price[row('i:4001')]).toBeCloseTo(7.9);
    expect(seg.flags[row('i:4001')]).toBe(FLAG_WEIGHTED);
    expect(seg.flags[row('7290000000028')]).toBe(FLAG_CLUB);
    expect(seg.updatedAt[row('7290000000011')]).toBe(Math.floor(Date.parse('2026-12-01T08:00:00.000Z') / 1000)); // Israel local time → UTC
  });

  it("a PriceIL segment equals the store's price_cache rows: match kinds, missing as NaN, valid until the oldest row + TTL", () => {
    const ins = h.raw.prepare("INSERT INTO products (id, name_he, category, is_weighted, search_text) VALUES (?, ?, 'misc', ?, '')");
    ins.run('a', 'א', 0);
    ins.run('b', 'ב', 1);
    ins.run('c', 'ג', 0);
    const cache = h.raw.prepare("INSERT INTO price_cache (store_id, product_id, price, match_kind, item_code, item_name, fetched_at) VALUES ('p1', ?, ?, ?, NULL, NULL, ?)");
    cache.run('a', 10, 'name', '2026-12-09T04:00:00.000Z');
    cache.run('b', 1.2, 'exact', '2026-12-09T02:00:00.000Z');
    cache.run('c', null, 'missing', '2026-12-09T03:00:00.000Z');
    const idx = productIndex(h.raw);
    const seg = buildPriceIlSegment(h.raw, 'p1', idx, { ttlHours: 6 })!;
    expect(seg).toMatchObject({ source: 'priceil', chainId: 'p', validUntil: Date.parse('2026-12-09T08:00:00.000Z') });
    expect(seg.price[find(seg, idx('a')!)]).toBe(10);
    expect(seg.flags[find(seg, idx('a')!)]).toBe(1 << MATCH_SHIFT);
    expect(seg.price[find(seg, idx('b')!)]).toBeCloseTo(12);
    expect(Number.isNaN(seg.price[find(seg, idx('c')!)])).toBe(true);
    expect(buildPriceIlSegment(h.raw, 's1', idx, { ttlHours: 6 })).toBeNull();
  });

  it('a merged product is indexed as the product it was merged into', () => {
    h.raw.exec(`INSERT INTO products (id, name_he, category, search_text) VALUES ('old', 'x', 'misc', ''), ('new', 'y', 'misc', ''); UPDATE products SET merged_into = 'new' WHERE id = 'old';`);
    const idx = productIndex(h.raw);
    expect(idx('old')).toBe(idx('new'));
  });
});
