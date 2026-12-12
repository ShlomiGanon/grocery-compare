import { describe, expect, it } from 'vitest';
import { validateCompareResponse } from '@grocery/shared';
import { buildApp } from '../app';
import { ClubCatalog } from '../clubs/catalog';
import { NominatimGeocoder } from '../geocode/geocoder';
import { NOW, PT, searchProduct, seedStores, setup } from '../providers/priceil/priceil-test-helpers';
import { straightLineDistance } from '../repos/stores';
import { PromotionRepository, type ParsedPromotion } from '../transparency/repo';

/**
 * Phase 10: promotions and club prices from the chains' transparency files, applied on top of PriceIL's regular prices. Store 704
 * (Shufersal, 1 km from Petah Tikva) sells "לחם אחיד פרוס" (barcode 7296073219347) for ₪8.38 in the recorded PriceIL fixtures.
 */
const SHUF = '7290027600007';
const CITY = '7290000000001';
const BREAD = '7296073219347';
const H = 3_600_000;
const CLUB = `${SHUF}:2`;

const promo = (over: Partial<ParsedPromotion>): ParsedPromotion => ({
  promoId: '1',
  description: 'מבצע',
  clubId: '0',
  rewardType: '3',
  rule: 'unit_price',
  discountedPrice: 7.9,
  discountRate: null,
  minQty: null,
  maxQty: null,
  minPurchase: null,
  maxApplications: null,
  startsAt: new Date(NOW.getTime() - 9 * 24 * H),
  endsAt: new Date(NOW.getTime() + 20 * 24 * H),
  barcodes: [BREAD],
  raw: {},
  ...over,
});

async function world(o: { promos?: ParsedPromotion[]; publishedHoursAgo?: number; failed?: boolean; promoOnTop?: boolean; withPromotions?: boolean; otherChainPromos?: ParsedPromotion[] } = {}) {
  const s = setup();
  await seedStores(s);
  const repo = new PromotionRepository(s.h.db);
  const file = (storeIds: string[], chainId = SHUF) => ({ chainId, fileStoreId: storeIds[0], storeIds, fileName: 'f', publishedAt: new Date(NOW.getTime() - (o.publishedHoursAgo ?? 5) * H), fetchedAt: NOW, hash: 'h' });
  if (o.promos) await repo.replaceStoreFile(file(['704']), o.promos, {});
  // promotions linked to the other chain's store: that chain's files are not read, so they never apply
  if (o.otherChainPromos) await repo.replaceStoreFile(file(['1844'], CITY), o.otherChainPromos, {});
  const failed = o.failed ?? false;
  const promotions = o.withPromotions === false ? undefined : { repo, maxAgeHours: 36, chains: new Set([SHUF]), chainFailed: (id: string) => failed && id === SHUF };
  const app = await buildApp({
    env: s.env, data: s.data, stores: s.stores, distance: straightLineDistance, accounts: s.accounts, geocoder: new NominatimGeocoder('http://127.0.0.1:1'), now: () => NOW, prices: s.prices,
    clubRegistry: { chains: [{ chainId: SHUF, has_club_data: true, promo_on_top: o.promoOnTop ?? true, clubs: [{ code: '2', nameHe: 'מועדון האשראי של שופרסל' }] }] },
    promotions,
  });
  const bread = await searchProduct(app, 'לחם', 'לחם אחיד פרוס');
  const compare = async (clubs: string[] = [], qty = 1) => {
    const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: bread.id, qty }], location: PT, radiusKm: 10, preferences: { clubs } } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(validateCompareResponse(body).ok).toBe(true);
    return body;
  };
  const at704 = (r: any) => [...r.options, ...r.unlocatedOptions].find((x: any) => x.store.id === '704');
  return { s, app, repo, compare, at704, close: () => app.close() };
}

describe('chain promotions on top of PriceIL prices', () => {
  it('a public promotion applies for everyone; the line shows the promotion, its end, and no club price', async () => {
    const w = await world({ promos: [promo({ description: 'לחם ב-7.90' })] });
    const o = w.at704(await w.compare());
    expect(o.items[0]).toMatchObject({ unitPrice: 8.38, finalTotal: 7.9, promo: { label: 'לחם ב-7.90', clubOnly: false }, clubPrice: null, promoEndsAt: new Date(NOW.getTime() + 20 * 24 * H).toISOString() });
    expect(o).toMatchObject({ savings: 0.48, clubSavings: 0, promoData: { state: 'current', publishedAt: new Date(NOW.getTime() - 5 * H).toISOString() } });
    await w.close();
  });

  it('club on/off changes the total only for members of that chain\'s club; a multi-buy gives the member unit price', async () => {
    const w = await world({ promos: [promo({ promoId: '2', description: '2 ב-12 למועדון', clubId: '2', rewardType: '1', rule: 'bundle', minQty: 2, discountedPrice: 12 })] });
    const off = w.at704(await w.compare([], 2));
    const other = w.at704(await w.compare(['7290055700007:2', 'shufersal_club'], 2));
    const member = w.at704(await w.compare([CLUB], 2));
    expect(off.finalTotal).toBe(16.76);
    expect(other.finalTotal).toBe(16.76);
    expect(member).toMatchObject({ finalTotal: 12, clubSavings: 4.76 });
    expect(member.items[0]).toMatchObject({ clubPrice: 6, promo: { label: '2 ב-12 למועדון', clubOnly: true } });
    // /v1/clubs offers the chain's club by its name
    const clubs = (await w.app.inject({ url: '/v1/clubs' })).json();
    expect(clubs.items).toEqual([{ id: CLUB, chainId: SHUF, nameHe: 'מועדון האשראי של שופרסל' }]);
    expect(clubs.chains.find((c: any) => c.chainId === SHUF).clubData).toBe(true);
    await w.close();
  });

  it('expired and future promotions never apply', async () => {
    const w = await world({
      promos: [
        promo({ promoId: 'old', endsAt: new Date(NOW.getTime() - H), discountedPrice: 5 }),
        promo({ promoId: 'soon', startsAt: new Date(NOW.getTime() + H), discountedPrice: 5 }),
      ],
    });
    const o = w.at704(await w.compare());
    expect(o.finalTotal).toBe(8.38);
    expect(o.items[0].promo).toBeNull();
    await w.close();
  });

  it('a file older than 36 h is not applied: regular price, "not current"', async () => {
    const w = await world({ promos: [promo({})], publishedHoursAgo: 37 });
    const o = w.at704(await w.compare());
    expect(o).toMatchObject({ finalTotal: 8.38, promoData: { state: 'not_current', publishedAt: null } });
    await w.close();
  });

  it('a chain whose run failed keeps regular prices and has clubData false; promotions of a chain whose files are not read never apply', async () => {
    const w = await world({ promos: [promo({}), promo({ promoId: 'c', clubId: '2', discountedPrice: 5 })], failed: true, otherChainPromos: [promo({ discountedPrice: 1 })] });
    const r = await w.compare([CLUB]);
    const o = w.at704(r);
    expect(o).toMatchObject({ finalTotal: 8.38, clubSavings: 0, promoData: { state: 'not_current' } });
    expect(r.meta.clubs.chains.find((c: any) => c.chainId === SHUF).clubData).toBe(false);
    for (const x of [...r.options, ...r.unlocatedOptions].filter((x: any) => x.store.chainId === CITY)) expect(x).toMatchObject({ savings: 0, promoData: { state: 'none' } });
    await w.close();
  });

  it('promo_on_top false (PriceIL would already show sale prices): none of the chain\'s promotions apply', async () => {
    const w = await world({ promos: [promo({})], promoOnTop: false });
    expect(w.at704(await w.compare()).finalTotal).toBe(8.38);
    await w.close();
  });

  it('compare latency unchanged: promotions come from the local database, with no extra price-source request', async () => {
    const base = await world({ withPromotions: false });
    const withP = await world({ promos: Array.from({ length: 50 }, (_, i) => promo({ promoId: String(i), discountedPrice: 8 - i / 100, barcodes: [BREAD, `72900000${String(i).padStart(5, '0')}`] })) });
    const a = await base.compare();
    const b = await withP.compare();
    expect(b.meta.sourceCalls).toEqual(a.meta.sourceCalls);
    // warm runs, the median of 5: reading the promotions costs a few ms at most
    const time = async (w: Awaited<ReturnType<typeof world>>) => {
      const t: number[] = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        await w.compare();
        t.push(performance.now() - t0);
      }
      return t.sort((x, y) => x - y)[2];
    };
    const [ta, tb] = [await time(base), await time(withP)];
    expect(tb - ta).toBeLessThan(50);
    await base.close();
    await withP.close();
  });
});

describe('club catalog with transparency files', () => {
  it('a chain whose files are read has club data and its clubs; not after a failed run', async () => {
    const s = setup();
    await seedStores(s);
    let failed = false;
    const catalog = new ClubCatalog({
      provider: s.provider,
      stores: s.stores,
      registry: { chains: [{ chainId: SHUF, has_club_data: true, clubs: [{ code: '2', nameHe: 'מועדון' }] }, { chainId: CITY, has_club_data: false }] },
      transparency: { chains: new Set([SHUF]), chainFailed: () => failed },
    });
    expect(await catalog.hasClubData(SHUF)).toBe(true);
    expect(await catalog.hasClubData(CITY)).toBe(false);
    expect(await catalog.clubs()).toEqual([{ id: CLUB, chainId: SHUF, nameHe: 'מועדון' }]);
    expect(catalog.promoOnTop(SHUF)).toBe(true);
    failed = true;
    expect(await catalog.hasClubData(SHUF)).toBe(false);
    expect(await catalog.clubs()).toEqual([]);
  });
});
