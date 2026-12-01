import { afterEach, describe, expect, it } from 'vitest';
import { freshDb } from '../test/context';
import type { DbHandle } from '../db/database';
import { KyselyProductRegistry } from './kysely-registry';
import { registryContract } from './registry-contract';
import { cleanSearch, type SourceItem } from './registry';

const handles: DbHandle[] = [];
const make = () => {
  const h = freshDb();
  handles.push(h);
  return { h, r: new KyselyProductRegistry(h.db) };
};
afterEach(async () => {
  while (handles.length) await handles.pop()!.close();
});

// the identity rules, against a real (in-memory) SQLite database
registryContract('sqlite', () => make().r);

let n = 0;
const item = (nameHe: string, over: Partial<SourceItem> = {}): SourceItem => ({
  chainId: 'a', itemCode: `C${++n}`, gtin: null, nameHe, brand: null, category: 'misc', size: null, isWeighted: false, ...over,
});

async function catalog(names: Array<string | SourceItem>) {
  const { h, r } = make();
  for (const x of names) await r.resolve(typeof x === 'string' ? item(x) : x);
  return { h, r };
}
const names = async (r: KyselyProductRegistry, q: string, limit = 20) => (await r.search(q, limit)).map((p) => p.nameHe);

describe('cleanSearch normalisation', () => {
  it('strips niqqud, folds final letters, removes quotes, collapses spaces, lower-cases', () => {
    expect(cleanSearch('חָלָב  סוֹיָה')).toBe('חלב סויה');
    expect(cleanSearch('כלים')).toBe('כלימ');
    expect(cleanSearch('מלך ךםןףץ')).toBe('מלכ כמנפצ');
    expect(cleanSearch(`קוטג' 5% "תנובה" ״x״`)).toBe('קוטג 5% תנובה x');
    expect(cleanSearch('ABC')).toBe('abc');
  });
});

describe('Hebrew product search (FTS5 trigram + LIKE for short terms)', () => {
  const NAMES = [
    'חלב טרי 3% 1 ליטר', 'גבינה צהובה עמק', 'מלפפונים', 'עגבניות שרי', 'מים מינרליים', 'סוכר לבן', 'פיתות',
    'נוזל כלים', 'לחם אחיד פרוס', 'מיץ תפוזים', 'שמן קנולה', 'כף עץ', 'חלב מלך', 'חָלָב סוֹיָה', "קוטג' 5%",
  ];

  it('finds by partial words and prefixes (>=3 chars via FTS5, shorter via LIKE)', async () => {
    const { r } = await catalog(NAMES);
    expect(await names(r, 'מלפ')).toEqual(['מלפפונים']); // prefix
    expect(await names(r, 'פפונ')).toEqual(['מלפפונים']); // infix
    expect(await names(r, 'צהוב')).toEqual(['גבינה צהובה עמק']);
    expect(await names(r, 'בינה צה')).toEqual(['גבינה צהובה עמק']); // two partial words (AND)
    expect(await names(r, 'לב ט')).toEqual(['חלב טרי 3% 1 ליטר']); // short tokens
    expect((await names(r, 'חל')).length).toBe(3); // 2-char prefix: חלב טרי, חלב מלך, חלב סויה
    expect(await names(r, 'עגבניות שרי')).toEqual(['עגבניות שרי']);
    expect(await names(r, 'שרי עגבניות')).toEqual(['עגבניות שרי']); // token order does not matter
  });

  it('every word must match (AND), and unknown text returns nothing', async () => {
    const { r } = await catalog(NAMES);
    expect(await names(r, 'חלב מלך')).toEqual(['חלב מלך']);
    expect(await names(r, 'חלב צהובה')).toEqual([]);
    expect(await names(r, 'זזזזזז')).toEqual([]);
    expect(await names(r, '')).toEqual([]);
    expect(await names(r, '   ')).toEqual([]);
  });

  it('is insensitive to final letters: ך/כ ם/מ ן/נ ף/פ ץ/צ (either spelling, both directions)', async () => {
    const { r } = await catalog(NAMES);
    // stored with final letter, query with the regular form (and the other way round)
    expect(await names(r, 'כלימ')).toEqual(['נוזל כלים']); // ם → מ
    expect(await names(r, 'כלים')).toEqual(['נוזל כלים']);
    expect(await names(r, 'נוזל')).toEqual(['נוזל כלים']); // ל (not final) control
    expect(await names(r, 'לחמ')).toEqual(['לחם אחיד פרוס']);
    expect(await names(r, 'מיצ')).toEqual(['מיץ תפוזים']); // ץ → צ
    expect(await names(r, 'מיץ')).toEqual(['מיץ תפוזים']);
    expect(await names(r, 'שמנ קנולה')).toEqual(['שמן קנולה']); // ן → נ
    expect(await names(r, 'כפ עצ')).toEqual(['כף עץ']); // ף → פ, ץ → צ
    expect(await names(r, 'מלכ')).toEqual(['חלב מלך']); // ך → כ
    expect(await names(r, 'מלך')).toEqual(['חלב מלך']);
    expect(await names(r, 'מימ')).toEqual(['מים מינרליים']); // ם → מ, also inside "מינרליים"
    expect(await names(r, 'מינרלייםם'.slice(0, -1))).toEqual(['מים מינרליים']);
    // stored name spelled with a regular letter where a final one is correct
    const w = await catalog(['חלבנ טרי']);
    expect(await names(w.r, 'חלבן')).toEqual(['חלבנ טרי']);
  });

  it('ignores niqqud in both the stored name and the query', async () => {
    const { r } = await catalog(NAMES);
    expect(await names(r, 'חלב סויה')).toEqual(['חָלָב סוֹיָה']); // stored with niqqud
    expect(await names(r, 'חָלָב סוֹיָה')).toEqual(['חָלָב סוֹיָה']); // queried with niqqud
    expect((await names(r, 'חָלָב')).sort()).toEqual(['חלב טרי 3% 1 ליטר', 'חלב מלך', 'חָלָב סוֹיָה'].sort());
  });

  it("ignores quotes/gershayim (קוטג' / קוטג)", async () => {
    const { r } = await catalog(NAMES);
    expect(await names(r, "קוטג'")).toEqual(["קוטג' 5%"]);
    expect(await names(r, 'קוטג')).toEqual(["קוטג' 5%"]);
  });

  it('matches the brand as well as the name', async () => {
    const { r } = await catalog([item('שוקולד חלב', { brand: 'עלית' }), item('במבה', { brand: 'אסם' })]);
    expect(await names(r, 'עלית')).toEqual(['שוקולד חלב']);
    expect(await names(r, 'אסם')).toEqual(['במבה']);
  });

  it('barcode: exact match only (no partial digit matching); leading zeros ignored', async () => {
    const { r } = await catalog([item('חלב', { gtin: '7290000100011' }), item('שמנת', { gtin: '7290000100059' })]);
    expect(await names(r, '7290000100011')).toEqual(['חלב']);
    expect(await names(r, '07290000100011')).toEqual(['חלב']);
    expect(await names(r, '72900001')).toEqual([]); // prefix of a barcode is NOT a match
    expect(await names(r, '000100011')).toEqual([]); // nor is a suffix
    expect(await names(r, '7290000100999')).toEqual([]);
  });

  it('respects the limit, orders shorter names first, and excludes merged products', async () => {
    const { r } = await catalog(['חלב טרי מאוד ארוך', 'חלב', 'חלב בינוני']);
    expect(await names(r, 'חלב', 2)).toEqual(['חלב', 'חלב בינוני']);
    const [short, long] = [(await r.search('חלב', 1))[0], (await r.search('ארוך', 1))[0]];
    await r.merge(long.id, short.id);
    expect(await names(r, 'ארוך')).toEqual([]); // merged product no longer appears in search
    expect(await names(r, 'חלב')).toHaveLength(2);
  });

  it('hostile input never breaks the query (quotes, FTS operators, LIKE wildcards)', async () => {
    const { r } = await catalog(['חלב', '100% טבעי', 'a_b']);
    for (const q of ['"חלב" OR (', 'חלב AND NOT', '*', 'NEAR(חלב', "'; DROP TABLE products; --", '%', '_', '\\']) {
      await expect(r.search(q, 5)).resolves.toBeDefined();
    }
    expect(await names(r, '%')).toEqual(['100% טבעי']); // wildcard is literal
    expect(await names(r, '_')).toEqual(['a_b']);
    expect((await r.search("'; DROP TABLE products; --", 5)).length).toBe(0);
    expect((await r.byCategory('misc', 10)).length).toBe(3); // table still there
  });

  it('FTS index stays in sync with the products table (triggers): update and delete', async () => {
    const { h, r } = await catalog(['חלב טרי']);
    const id = (await r.search('חלב', 1))[0].id;
    await h.db.updateTable('products').set({ search_text: cleanSearch('יוגורט פירות') }).where('id', '=', id).execute();
    expect(await names(r, 'חלב')).toEqual([]);
    expect((await r.search('יוגורט', 5)).map((p) => p.id)).toEqual([id]);
    await h.db.deleteFrom('product_aliases').execute();
    await h.db.deleteFrom('products').where('id', '=', id).execute();
    expect(await names(r, 'יוגורט')).toEqual([]);
    const fts = h.raw.prepare("SELECT count(*) AS c FROM products_fts WHERE products_fts MATCH '\"יוגורט\"'").get() as { c: number };
    expect(fts.c).toBe(0);
  });

  it('search works against the full mock catalogue (chain-specific names, one hit per real product)', async () => {
    const { MockPriceProvider } = await import('../providers/mock/mock-provider');
    const { h, r } = make();
    await r.syncCatalog(await new MockPriceProvider().listCatalog());
    expect((await r.search('עגבני', 10)).length).toBe(1);
    expect((await r.search('חלב', 10)).length).toBeGreaterThanOrEqual(2);
    expect(h.raw.prepare('SELECT count(*) AS c FROM products').get()).toEqual({ c: 33 });
  });

  it('chainIds limits results to products the given chains carry (products left by another source are hidden)', async () => {
    const { r } = await catalog([
      item('חלב מהדמו', { chainId: 'mock_chain' }),
      item('חלב ממקור אחר', { chainId: 'priceil' }),
      item('חלב ברקוד', { chainId: 'priceil', gtin: '7290000000123' }),
    ]);
    expect((await r.search('חלב', 10, ['mock_chain'])).map((p) => p.nameHe)).toEqual(['חלב מהדמו']);
    expect((await r.search('חלב', 10, ['priceil'])).length).toBe(2);
    expect(await r.search('7290000000123', 10, ['mock_chain'])).toEqual([]); // barcode lookups are filtered too
    expect(await r.search('חלב', 10, [])).toEqual([]);
    expect((await r.search('חלב', 10)).length).toBe(3); // no filter: unchanged behaviour
  });
});
