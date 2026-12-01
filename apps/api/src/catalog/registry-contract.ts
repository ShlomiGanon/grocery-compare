import { describe, expect, it } from 'vitest';
import { MockPriceProvider } from '../providers/mock/mock-provider';
import type { ProductRegistry, SourceItem } from './registry';

const item = (over: Partial<SourceItem> = {}): SourceItem => ({
  chainId: 'a', itemCode: 'A-1', gtin: '7290000100011', nameHe: 'חלב 3% 1 ליטר', brand: 'תנובה', category: 'dairy',
  size: { value: 1, unit: 'l' }, isWeighted: false, ...over,
});
const produce = (over: Partial<SourceItem> = {}): SourceItem =>
  item({ gtin: null, brand: null, nameHe: 'עגבניות', category: 'produce', size: null, isWeighted: true, ...over });

/** Behaviour every ProductRegistry implementation (memory, Postgres) must satisfy. */
export function registryContract(label: string, make: () => Promise<ProductRegistry> | ProductRegistry) {
  describe(`product registry (${label}): stable identity`, () => {
  it('mints opaque ids that never derive from names', async () => {
    const r = await make();
    const x = await r.resolve(item());
    expect(x.productId).toMatch(/^prd_[0-9a-f]{16}$/);
    expect(x.matchedBy).toBe('created');
  });

  it('a chain RENAMING an item (same item code) keeps the same product id', async () => {
    const r = await make();
    const before = await r.resolve(item({ nameHe: 'חלב 3% 1 ליטר' }));
    const after = await r.resolve(item({ nameHe: 'חלב טרי תנובה בקבוק 1 ל׳ (מארז חדש)' }));
    expect(after.productId).toBe(before.productId);
    expect(after.matchedBy).toBe('alias');
  });

  it('a chain RE-CODING an item is matched by barcode, not duplicated', async () => {
    const r = await make();
    const a = await r.resolve(item());
    const b = await r.resolve(item({ itemCode: 'A-999', nameHe: 'שם אחר לגמרי' }));
    expect(b.productId).toBe(a.productId);
    expect(b.matchedBy).toBe('gtin');
    expect((await r.codesFor('a', [a.productId])).get(a.productId)?.sort()).toEqual(['A-1', 'A-999']);
  });

  it('other chains match the same barcode', async () => {
    const r = await make();
    const a = await r.resolve(item());
    const b = await r.resolve(item({ chainId: 'b', itemCode: 'Z', nameHe: 'חלב תנובה 3%' }));
    expect(b.productId).toBe(a.productId);
  });

  it('barcode-less produce matches across chains through the name key (not by generating ids)', async () => {
    const r = await make();
    const a = await r.resolve(produce({ chainId: 'a', itemCode: '1' }));
    const b = await r.resolve(produce({ chainId: 'b', itemCode: '77', nameHe: 'עגבנייה טרייה במשקל' }));
    const c = await r.resolve(produce({ chainId: 'c', itemCode: 'x', nameHe: 'עגבניות ארוז' }));
    expect(new Set([a.productId, b.productId, c.productId]).size).toBe(1);
    expect(b.matchedBy).toBe('match_key');
    const cuc = await r.resolve(produce({ chainId: 'a', itemCode: '2', nameHe: 'מלפפונים' }));
    expect(cuc.productId).not.toBe(a.productId);
  });

  it('ids survive a rename of the whole chain catalogue (saved baskets keep resolving)', async () => {
    const r = await make();
    const { productId } = await r.resolve(item());
    await r.resolve(item({ nameHe: 'שם חדש' })); // rename
    expect((await r.getProducts([productId]))[0].id).toBe(productId);
    expect((await r.search('חלב', 5))[0].id).toBe(productId); // display name = first seen
  });

  it('merge redirects old ids so saved baskets still resolve', async () => {
    const r = await make();
    const keep = await r.resolve(item());
    const dup = await r.resolve(item({ chainId: 'b', itemCode: 'q', gtin: null, nameHe: 'חלב מיוחד', category: 'dairy' }));
    expect(dup.productId).not.toBe(keep.productId);
    await r.merge(dup.productId, keep.productId);
    expect((await r.canonicalize([dup.productId])).get(dup.productId)).toBe(keep.productId);
    expect((await r.getProducts([dup.productId, keep.productId])).map((p) => p.id)).toEqual([keep.productId]);
    expect((await r.codesFor('b', [keep.productId])).get(keep.productId)).toEqual(['q']);
    expect((await r.canonicalize(['prd_unknown'])).size).toBe(0);
  });

  it('syncing the mock catalogue twice is idempotent and unifies 6 chains into one product set', async () => {
    const mock = new MockPriceProvider();
    const cat = await mock.listCatalog();
    const r = await make();
    const first = await r.syncCatalog(cat);
    const second = await r.syncCatalog(cat);
    expect(first.created).toBe(cat.length / 6);
    expect(second.created).toBe(0);
    // chains name items differently; still one product per real item
    const tomatoes = await r.search('עגבני', 20);
    expect(tomatoes).toHaveLength(1);
  });
  });
}
