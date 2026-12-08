import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../db/database';
import { freshDb } from '../test/context';
import { KyselyProductRegistry } from './kysely-registry';
import { FILES_CATEGORY, packSize, RegistryLearner } from './learn';

const SHUF = '7290027600007';
const VIC = '7290696200003';
const T1 = '2026-12-09T05:00:00.000Z';
const T2 = '2026-12-10T05:00:00.000Z';
const NOW = new Date('2026-12-10T06:00:00Z');

let h: DbHandle;
let reg: KyselyProductRegistry;
let learner: RegistryLearner;
const item = (chainId: string, barcode: string, name: string, o: Partial<{ manufacturer: string | null; unit: string | null; quantity: number | null; weighted: boolean; internal: boolean; seen: string }> = {}) =>
  h.raw
    .prepare(
      `INSERT INTO chain_items (chain_id, barcode, name, manufacturer, unit_of_measure, quantity, is_weighted, internal_code, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (chain_id, barcode) DO UPDATE SET name = excluded.name, manufacturer = excluded.manufacturer, unit_of_measure = excluded.unit_of_measure, quantity = excluded.quantity, last_seen = excluded.last_seen`,
    )
    .run(chainId, barcode, name, o.manufacturer ?? null, o.unit ?? null, o.quantity ?? null, o.weighted ? 1 : 0, o.internal ? 1 : 0, o.seen ?? T1, o.seen ?? T1);
const products = () => h.raw.prepare('SELECT id, gtin, name_he AS name, brand, category, size_value AS size, size_unit AS unit, is_weighted AS weighted FROM products ORDER BY created_at, id').all() as Array<Record<string, unknown>>;
const aliases = (productId: string) => h.raw.prepare('SELECT chain_id || \'/\' || chain_item_code FROM product_aliases WHERE product_id = ? ORDER BY 1').pluck().all(productId);

beforeEach(() => {
  h = freshDb();
  reg = new KyselyProductRegistry(h.db);
  learner = new RegistryLearner(h.raw, { batch: 2 });
});
afterEach(() => h.close());

describe('registry learning from chain_items (Layer 2, section 1)', () => {
  it('a barcode PriceIL already knows lands on that product: no new id, one more alias', async () => {
    const { productId } = await reg.resolve({ chainId: 'priceil', itemCode: 'b:7290000000011', nameHe: 'חלב 3%', category: 'misc', isWeighted: false, strictIdentity: true });
    item(VIC, '7290000000011', 'חלב תנובה 3% 1 ליטר', { manufacturer: 'תנובה', unit: 'ליטר', quantity: 1 });
    expect(learner.learnChain(VIC, NOW)).toMatchObject({ rows: 1, products: 0, aliases: 1, learnedThrough: T1 });
    expect(products()).toHaveLength(1);
    expect(aliases(productId)).toEqual([`${VIC}/7290000000011`, 'priceil/b:7290000000011']);
    // gaps filled, name kept
    expect(products()[0]).toMatchObject({ name: 'חלב 3%', brand: 'תנובה', size: 1, unit: 'l' });
    // the chain's own name is searchable
    expect((await reg.search('חלב תנובה 1 ליטר', 5)).map((p) => p.id)).toEqual([productId]);
  });

  it('the same barcode from two chains is one product with two aliases; the first chain names it', () => {
    item(SHUF, '7290000000028', 'קפה נמס עלית 200 גרם', { manufacturer: 'עלית', unit: 'גרם', quantity: 200 });
    item(VIC, '07290000000028', 'עלית קפה נמס 200ג', { manufacturer: 'שטראוס', unit: 'גרם', quantity: 100 });
    expect(learner.learnChain(SHUF, NOW)).toMatchObject({ products: 1, aliases: 1 });
    expect(learner.learnChain(VIC, NOW)).toMatchObject({ products: 0, aliases: 1 });
    const [p] = products();
    expect(p).toMatchObject({ gtin: '7290000000028', name: 'קפה נמס עלית 200 גרם', brand: 'עלית', category: FILES_CATEGORY, size: 0.2, unit: 'kg' });
    expect(aliases(p.id as string)).toEqual([`${SHUF}/7290000000028`, `${VIC}/07290000000028`]);
  });

  it('internal codes stay per chain, even with the same code and name', () => {
    item(SHUF, '4001', 'עגבניות', { internal: true, weighted: true });
    item(VIC, '4001', 'עגבניות', { internal: true, weighted: true });
    item(VIC, '123', 'לחם אחיד', {}); // too short for a barcode: treated as internal
    learner.learnChain(SHUF, NOW);
    learner.learnChain(VIC, NOW);
    const ps = products();
    expect(ps).toHaveLength(3);
    expect(ps.map((p) => [p.gtin, p.weighted, aliases(p.id as string)]).sort((a, b) => String(a[2]).localeCompare(String(b[2])))).toEqual([
      [null, 1, [`${SHUF}/i:4001`]],
      [null, 0, [`${VIC}/i:123`]],
      [null, 1, [`${VIC}/i:4001`]],
    ]);
  });

  it('names never change; pack size and brand fill only gaps; re-learning the same rows changes nothing', () => {
    item(SHUF, '7290000000035', 'שמן קנולה 1 ליטר', { unit: 'ליטר', quantity: 1 });
    learner.learnChain(SHUF, NOW);
    item(SHUF, '7290000000035', 'שמן קנולה חדש 1.5 ליטר', { manufacturer: 'עץ הזית', unit: 'ליטר', quantity: 1.5, seen: T2 });
    expect(learner.learnChain(SHUF, NOW)).toMatchObject({ rows: 1, products: 0, aliases: 0, learnedThrough: T2 });
    expect(products()[0]).toMatchObject({ name: 'שמן קנולה 1 ליטר', brand: 'עץ הזית', size: 1, unit: 'l' });
    expect(h.raw.prepare('SELECT chain_name FROM product_aliases').pluck().get()).toBe('שמן קנולה חדש 1.5 ליטר');
    // nothing new since the watermark: no rows read
    expect(learner.learnChain(SHUF, NOW)).toMatchObject({ rows: 0, learnedThrough: null });
    // forced re-learn of the same rows: no new product, no new alias
    h.raw.prepare('DELETE FROM registry_learn_state').run();
    const before = { p: products(), a: h.raw.prepare('SELECT * FROM product_aliases').all() };
    expect(learner.learnChain(SHUF, NOW)).toMatchObject({ rows: 1, products: 0, aliases: 0 });
    expect({ p: products(), a: h.raw.prepare('SELECT * FROM product_aliases').all() }).toEqual(before);
  });

  it('the watermark advances only when the whole chain is learned; a failed pass is learned again from the same place', () => {
    for (let i = 0; i < 5; i++) item(SHUF, String(7290000001000 + i), `מוצר ${i}`, { manufacturer: i === 3 ? 'BOOM' : null });
    const q = (learner as unknown as { q: { fillBrand: { run: (...a: unknown[]) => unknown } } }).q;
    const real = q.fillBrand.run.bind(q.fillBrand);
    q.fillBrand.run = (brand: unknown, ...rest: unknown[]) => {
      if (brand === 'BOOM') throw new Error('disk full');
      return real(brand, ...rest);
    };
    expect(() => learner.learnChain(SHUF, NOW)).toThrow('disk full');
    expect(h.raw.prepare('SELECT count(*) FROM registry_learn_state').pluck().get()).toBe(0);
    expect(products()).toHaveLength(2); // the first batch of 2 committed; the failing batch rolled back
    q.fillBrand.run = real;
    expect(learner.learnChain(SHUF, NOW)).toMatchObject({ rows: 5, products: 3, learnedThrough: T1 });
    expect(h.raw.prepare('SELECT products, aliases FROM registry_learn_state').get()).toEqual({ products: 3, aliases: 3 });
  });

  it('a merged product: the learned alias points at the product it was merged into, so saved baskets keep resolving', async () => {
    item(SHUF, '7290000000042', 'במבה 80 גרם');
    learner.learnChain(SHUF, NOW);
    const [old] = products();
    const { productId: into } = await reg.resolve({ chainId: 'c', itemCode: 'x', nameHe: 'במבה אסם 80 גרם', category: 'snacks', isWeighted: false });
    await reg.merge(old.id as string, into);
    item(VIC, '7290000000042', 'במבה 80ג');
    learner.learnChain(VIC, NOW);
    expect(h.raw.prepare('SELECT product_id FROM product_aliases WHERE chain_id = ?').pluck().get(VIC)).toBe(into);
    expect((await reg.canonicalize([old.id as string])).get(old.id as string)).toBe(into);
  });
});

describe('packSize', () => {
  it.each([
    [200, 'גרם', { value: 0.2, unit: 'kg' }],
    [1.5, 'ליטר', { value: 1.5, unit: 'l' }],
    [500, 'מ"ל', { value: 0.5, unit: 'l' }],
    [1, 'ק"ג', { value: 1, unit: 'kg' }],
    [100, '100 גרם', { value: 0.1, unit: 'kg' }],
    [6, 'יחידה', null],
    [0, 'גרם', null],
    [null, 'גרם', null],
  ])('%s %s', (q, u, expected) => {
    expect(packSize(q, u)).toEqual(expected);
  });
});
