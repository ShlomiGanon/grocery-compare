import { describe, expect, it } from 'vitest';
import { freshDb } from '../test/context';
import { promoKey, PromotionRepository, type ParsedPromotion, type SourceFile } from './repo';

const T0 = new Date('2026-12-06T05:00:00Z');
const H = 3_600_000;
const CHAIN = '7290027600007';

const promo = (over: Partial<ParsedPromotion> = {}): ParsedPromotion => ({
  promoId: '100',
  description: '2 ב-10',
  clubId: '0',
  rewardType: '1',
  rule: 'bundle',
  discountedPrice: 10,
  discountRate: null,
  minQty: 2,
  maxQty: null,
  minPurchase: null,
  maxApplications: null,
  startsAt: new Date('2026-12-01T00:00:00Z'),
  endsAt: new Date('2026-12-31T23:59:00Z'),
  barcodes: ['7290000000001', '7290000000002'],
  raw: { ClubID: '0' },
  ...over,
});
const file = (over: Partial<SourceFile> = {}): SourceFile => ({
  chainId: CHAIN,
  fileStoreId: '1',
  storeIds: ['525'],
  fileName: 'PromoFull7290027600007-001-001-20261206-030000.gz',
  publishedAt: T0,
  fetchedAt: T0,
  hash: 'h1',
  ...over,
});

describe('promotion repository (migration 008)', () => {
  it('stores a definition once per chain however many stores publish it, and links it to each store', async () => {
    const h = freshDb();
    const repo = new PromotionRepository(h.db);
    await repo.replaceStoreFile(file({ fileStoreId: '1', storeIds: ['525', '9525'] }), [promo()], { kept: 1 });
    await repo.replaceStoreFile(file({ fileStoreId: '2', storeIds: ['526'], hash: 'h2' }), [promo()], { kept: 1 });
    const n = await h.db.selectFrom('promotions').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
    expect(Number(n.n)).toBe(1);
    const links = await h.db.selectFrom('promotion_stores').select('store_id').orderBy('store_id').execute();
    expect(links.map((l) => l.store_id)).toEqual(['525', '526', '9525']);
    expect(await repo.lastHash(CHAIN, '526')).toBe('h2');
    await h.close();
  });

  it("a store's new file replaces its links; a definition nobody links to is deleted with its items (no history)", async () => {
    const h = freshDb();
    const repo = new PromotionRepository(h.db);
    await repo.replaceStoreFile(file(), [promo(), promo({ promoId: '200', barcodes: ['7290000000003'] })], {});
    await repo.replaceStoreFile(file({ hash: 'h2', publishedAt: new Date(T0.getTime() + 24 * H) }), [promo({ promoId: '300', barcodes: ['7290000000004'] })], {});
    const ids = await h.db.selectFrom('promotions').select('promo_id').execute();
    expect(ids.map((r) => r.promo_id)).toEqual(['300']);
    const items = await h.db.selectFrom('promotion_items').select('barcode').execute();
    expect(items.map((r) => r.barcode)).toEqual(['7290000000004']);
    await h.close();
  });

  it('reads only promotions in force, for the barcodes asked, from a file within the age limit', async () => {
    const h = freshDb();
    const repo = new PromotionRepository(h.db);
    await repo.replaceStoreFile(file(), [
      promo(),
      promo({ promoId: 'ended', endsAt: new Date('2026-12-05T00:00:00Z') }),
      promo({ promoId: 'future', startsAt: new Date('2026-12-07T00:00:00Z') }),
      promo({ promoId: 'other', barcodes: ['7290000000009'] }),
    ], {});
    const now = new Date(T0.getTime() + 2 * H);
    const got = await repo.forStores(['525', '999'], ['7290000000001'], now, 36);
    expect([...got.keys()]).toEqual(['525']);
    expect(got.get('525')!.promos.map((p) => p.promoId)).toEqual(['100']);
    expect(got.get('525')!.promos[0].barcodes).toEqual(['7290000000001']);
    // 37 h after publication the file is too old: no promotions, and the store is absent
    expect((await repo.forStores(['525'], ['7290000000001'], new Date(T0.getTime() + 37 * H), 36)).size).toBe(0);
    await h.close();
  });

  it('a failed download keeps the previous promotions until they age out; a first failure stores no promotions', async () => {
    const h = freshDb();
    const repo = new PromotionRepository(h.db);
    await repo.replaceStoreFile(file(), [promo()], {});
    await repo.recordFailure({ chainId: CHAIN, fileStoreId: '1', storeIds: ['525', '777'], fileName: 'x', fetchedAt: new Date(T0.getTime() + 24 * H) }, 'HTTP 503');
    expect(await repo.lastHash(CHAIN, '525')).toBeNull();
    expect((await repo.forStores(['525', '777'], ['7290000000001'], new Date(T0.getTime() + 25 * H), 36)).get('525')!.promos).toHaveLength(1);
    expect((await repo.forStores(['777'], ['7290000000001'], new Date(T0.getTime() + 25 * H), 36)).size).toBe(0);
    const s = await repo.summary();
    expect(s).toEqual([expect.objectContaining({ chainId: CHAIN, stores: 2, failedStores: 2, promotions: 1, items: 2 })]);
    await h.close();
  });

  it('the key depends on content, not on barcode order; the database refuses a bundle without a quantity', async () => {
    expect(promoKey(CHAIN, promo({ barcodes: ['b', 'a'] }))).toBe(promoKey(CHAIN, promo({ barcodes: ['a', 'b', 'a'] })));
    expect(promoKey(CHAIN, promo())).not.toBe(promoKey(CHAIN, promo({ discountedPrice: 11 })));
    const h = freshDb();
    await expect(new PromotionRepository(h.db).replaceStoreFile(file(), [promo({ minQty: null })], {})).rejects.toThrow();
    await h.close();
  });
});
