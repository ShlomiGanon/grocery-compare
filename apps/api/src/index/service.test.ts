import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RegistryLearner } from '../catalog/learn';
import type { DbHandle } from '../db/database';
import { PriceFileRepository } from '../prices/files/repo';
import { freshDb } from '../test/context';
import { SegmentIndex } from './service';
import { AreaSnapshot } from './snapshot';

const VIC = '7290696200003';
const NOW = new Date('2026-12-09T05:30:00Z');
let h: DbHandle;
let repo: PriceFileRepository;
let source: Record<string, 'files' | 'priceil'>;
let idx: SegmentIndex;

const rec = (barcode: string, price: number) => ({ barcode, price, isWeighted: false, internalCode: false, name: `n${barcode}`, manufacturer: null, unitOfMeasure: null, quantity: null, priceUpdatedAtLocal: null });
const applyFile = (storeId: string, name: string, barcodes: string[]) =>
  repo.applyFull(repo.startRun(VIC, 'full', NOW), { chainId: VIC, fileStoreId: name, kind: 'PriceFull', fileName: name, publishedAt: new Date('2026-12-09T03:00:00Z'), hash: name, bytes: 1 }, [storeId], barcodes.map((b) => rec(b, 5)), NOW);
const cacheRow = (storeId: string, productId: string) =>
  h.raw.prepare("INSERT OR REPLACE INTO price_cache (store_id, product_id, price, match_kind, item_code, item_name, fetched_at) VALUES (?, ?, 4, 'exact', NULL, NULL, '2026-12-09T04:00:00.000Z')").run(storeId, productId);
const builds = () => Object.fromEntries(idx.builds);

beforeEach(() => {
  h = freshDb();
  h.raw.exec(`
    INSERT INTO chains(id, name_he) VALUES ('${VIC}', 'ויקטורי'), ('p', 'רשת');
    INSERT INTO stores(id, chain_id, name, lat, lng) VALUES ('f1', '${VIC}', 'א', 32.1, 34.8), ('f2', '${VIC}', 'ב', 32.1, 34.8), ('p1', 'p', 'ג', 32.1, 34.8), ('far', 'p', 'ד', 33, 35);
  `);
  repo = new PriceFileRepository(h.raw);
  applyFile('f1', 'a', ['7290000000011', '7290000000028']);
  applyFile('f2', 'b', ['7290000000011']);
  new RegistryLearner(h.raw).learnChain(VIC, NOW);
  const milk = h.raw.prepare('SELECT product_id FROM product_aliases WHERE chain_item_code = ?').pluck().get('7290000000011') as string;
  cacheRow('p1', milk);
  cacheRow('far', milk);
  source = { [VIC]: 'files', p: 'priceil' };
  idx = new SegmentIndex({ raw: h.raw, sourceOf: (s) => source[s.chainId], maxAgeHours: 36, ttlHours: 6 });
  idx.warm('area', [{ id: 'f1', centreKm: 1 }, { id: 'f2', centreKm: 2 }, { id: 'p1', centreKm: 3 }], NOW.getTime());
});
afterEach(() => h.close());

describe('incremental rebuild (Layer 2, section 5)', () => {
  it('a store-prices change rebuilds that files store only, and the warm snapshot swaps to it', () => {
    const before = idx.snapshot('area')!;
    applyFile('f2', 'b2', ['7290000000011', '7290000000028']);
    idx.handle({ type: 'store-prices-changed', storeId: 'f2' });
    expect(builds()).toEqual({ f1: 1, f2: 2, p1: 1 });
    const after = idx.snapshot('area')!;
    expect(after).not.toBe(before);
    const coffee = after.stores[1].products.at(-1)!;
    expect(AreaSnapshot.members(after.coverage([coffee]).all)).toEqual([0, 1]);
    expect(AreaSnapshot.members(before.coverage([coffee]).all)).toEqual([0]);
  });

  it('promotions of a files store rebuild it; a PriceIL store is not touched by store-prices or promotions events', () => {
    idx.handle({ type: 'store-promotions-changed', storeId: 'f1' });
    idx.handle({ type: 'store-prices-changed', storeId: 'p1' });
    expect(builds()).toEqual({ f1: 2, f2: 1, p1: 1 });
  });

  it('a price-cache write rebuilds the PriceIL stores written; a store in no warm area is only dropped, to build on next use', () => {
    idx.handle({ type: 'price-cache-written', storeIds: ['p1', 'f1', 'far'] });
    expect(builds()).toEqual({ f1: 1, f2: 1, p1: 2 });
  });

  it('learning new products rebuilds nothing; a merge rebuilds the segments holding the merged product', () => {
    idx.handle({ type: 'registry-changed' });
    expect(builds()).toEqual({ f1: 1, f2: 1, p1: 1 });
    const coffee = h.raw.prepare('SELECT product_id FROM product_aliases WHERE chain_item_code = ?').pluck().get('7290000000028') as string;
    h.raw.exec(`INSERT INTO products (id, name_he, category, search_text) VALUES ('into', 'x', 'misc', '')`);
    h.raw.prepare("UPDATE products SET merged_into = 'into' WHERE id = ?").run(coffee);
    idx.handle({ type: 'registry-changed', mergedProductIds: [coffee] });
    expect(builds()).toEqual({ f1: 2, f2: 1, p1: 1 }); // only f1 sells the coffee
  });

  it("a chain's source change rebuilds that chain's segments from the other source", () => {
    source[VIC] = 'priceil';
    idx.handle({ type: 'chain-source-changed', chainId: VIC });
    expect(builds()).toEqual({ f1: 2, f2: 2, p1: 1 });
    expect(idx.snapshot('area')!.stores.slice(0, 2).map((s) => s.source)).toEqual(['priceil', 'priceil']);
  });

  it('evicting an area drops the segments no warm area holds', () => {
    idx.evict('area');
    expect(idx.snapshot('area')).toBeUndefined();
    idx.segment('f1');
    expect(builds().f1).toBe(2);
  });
});
