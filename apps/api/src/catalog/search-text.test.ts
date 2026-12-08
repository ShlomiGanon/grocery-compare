import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../db/database';
import { freshDb } from '../test/context';
import { KyselyProductRegistry } from './kysely-registry';
import { buildSearchText, refreshSearchText, reindexSearchTextIfNeeded, SEARCH_TEXT_VERSION } from './search-text';

let h: DbHandle;
let reg: KyselyProductRegistry;
beforeEach(() => {
  h = freshDb();
  reg = new KyselyProductRegistry(h.db);
});
afterEach(() => h.close());

describe('search_text (Layer 2, section 2)', () => {
  it('name, brand and every chain name, normalized, each word once, capped at 500 characters', () => {
    expect(buildSearchText("קוטג' 5%", 'תנובה', ["גבינת קוטג' 5% 250גר'", "קוטג' 5%"])).toBe('קוטג 5 % תנובה גבינת 250 גרמ'); // final letters folded (cleanSearch)
    const long = buildSearchText('x', null, Array.from({ length: 200 }, (_, i) => `מילה${i}א`));
    expect(long.length).toBeLessThanOrEqual(500);
    expect(long.endsWith(' ')).toBe(false);
  });

  it("finds a product by a chain's own spelling and by a differently spelled query", async () => {
    const { productId } = await reg.resolve({ chainId: 'c1', itemCode: '1', gtin: '7290000000011', nameHe: "קוטג' 5%", brand: 'תנובה', category: 'dairy', isWeighted: false });
    await reg.linkAlias('c2', '7290000000011', productId, "גבינת קוטג 5% 250גר'");
    refreshSearchText(h.raw, [productId]);
    expect((await reg.search('גבינת קוטג', 5)).map((p) => p.id)).toEqual([productId]);
    expect((await reg.search('250 גרם', 5)).map((p) => p.id)).toEqual([productId]);
    expect((await reg.search("קוטג' 5%", 5)).map((p) => p.id)).toEqual([productId]);
  });

  it('a query spelled "1ליטר" finds "1 ליטר" and the other way round', async () => {
    const { productId } = await reg.resolve({ chainId: 'c1', itemCode: '2', gtin: null, nameHe: 'מיץ תפוזים 1 ליטר', brand: null, category: 'drinks', isWeighted: false });
    expect((await reg.search('תפוזים 1ליטר', 5)).map((p) => p.id)).toEqual([productId]);
    const other = await reg.resolve({ chainId: 'c1', itemCode: '3', gtin: null, nameHe: 'מיץ ענבים 1ליט', brand: null, category: 'drinks', isWeighted: false });
    expect((await reg.search('ענבים 1 ליטר', 5)).map((p) => p.id)).toEqual([other.productId]);
  });

  it('rebuilds every product once per normalization version', async () => {
    const { productId } = await reg.resolve({ chainId: 'c1', itemCode: '4', gtin: null, nameHe: 'קמח 1קג', brand: null, category: 'baking', isWeighted: false });
    h.raw.prepare("UPDATE products SET search_text = 'old' WHERE id = ?").run(productId); // as an older version wrote it
    h.raw.prepare("DELETE FROM sync_state WHERE key = 'search_text_version'").run();
    expect(reindexSearchTextIfNeeded(h.raw)).toBe(1);
    expect(h.raw.prepare('SELECT search_text FROM products WHERE id = ?').pluck().get(productId)).toBe('קמח 1 קג');
    expect(h.raw.prepare("SELECT value FROM sync_state WHERE key = 'search_text_version'").pluck().get()).toBe(SEARCH_TEXT_VERSION);
    expect(reindexSearchTextIfNeeded(h.raw)).toBeNull();
  });
});
