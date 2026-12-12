import { describe, expect, it } from 'vitest';
import { validateCompareResponse } from '@grocery/shared';
import { ClubCatalog } from '../clubs/catalog';
import { appFor, PT, searchProduct, seedStores, setup } from '../providers/priceil/priceil-test-helpers';
import { createTestContext } from './context';

const TLV = { lat: 32.0809, lng: 34.7806 };

describe('loyalty clubs, demo data: club pricing only at chains with club data, only for members', () => {
  it('GET /v1/clubs lists the demo clubs, every chain with its club-data flag, and says it is demo data', async () => {
    const ctx = await createTestContext();
    const body = (await ctx.app.inject({ url: '/v1/clubs' })).json();
    expect(body.demo).toBe(true);
    expect(body.items.map((c: any) => c.id).sort()).toEqual(['mega_club', 'shufersal_club', 'victory_club']);
    const flag = Object.fromEntries(body.chains.map((c: any) => [c.chainId, c.clubData]));
    expect(flag).toMatchObject({ shufersal: true, victory: true, mega: true, rami_levy: false, osher_ad: false, yochananof: false });
    await ctx.close();
  });

  it('membership changes the total at a chain with club data; at a chain without it nothing a user ticks changes a price', async () => {
    const ctx = await createTestContext();
    const powder = (await ctx.registry.search('אבקת כביסה', 1))[0];
    const ask = async (clubs: string[]) =>
      (await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: powder.id, qty: 1 }], location: TLV, radiusKm: 30, topN: 20, preferences: { clubs } } })).json();
    const none = await ask([]);
    const member = await ask(['shufersal_club', 'victory_club', 'mega_club', 'rami_levy_club']);
    expect(validateCompareResponse(member)).toMatchObject({ ok: true });
    // totals by store (membership can change the ranking order, so compare store by store)
    const total = (r: any, chain: string) => Object.fromEntries(r.options.filter((o: any) => o.store.chainId === chain).map((o: any) => [o.store.id, o.finalTotal]));
    // shufersal has a club-only 20% on cleaning: members pay less at every shufersal store in both answers
    const before = total(none, 'shufersal');
    const after = total(member, 'shufersal');
    const both = Object.keys(after).filter((id) => id in before);
    expect(both.length).toBeGreaterThan(0);
    for (const id of both) expect(after[id]).toBeLessThan(before[id]);
    expect(member.options.find((o: any) => o.store.chainId === 'shufersal').clubSavings).toBeGreaterThan(0);
    // chains without club data: identical totals and no club savings, whatever was ticked
    for (const chain of ['rami_levy', 'osher_ad', 'yochananof']) {
      expect(total(member, chain)).toEqual(total(none, chain));
      for (const o of member.options.filter((x: any) => x.store.chainId === chain)) expect(o.clubSavings).toBe(0);
    }
    expect(member.meta.clubs.demo).toBe(true);
    expect(Object.fromEntries(member.meta.clubs.chains.map((c: any) => [c.chainId, c.clubData]))).toMatchObject({ shufersal: true, rami_levy: false });
    await ctx.close();
  });
});

describe('loyalty clubs, real data (PriceIL) without transparency files: no chain has club data, so a club never changes a price', () => {
  it('GET /v1/clubs: no club to choose, every chain marked clubData: false, not demo', async () => {
    const s = setup();
    await seedStores(s);
    const app = await appFor(s);
    const body = (await app.inject({ url: '/v1/clubs' })).json();
    expect(body).toMatchObject({ items: [], demo: false });
    expect(body.chains.length).toBeGreaterThan(0);
    expect(body.chains.every((c: any) => c.clubData === false)).toBe(true);
    await app.close();
  });

  it('a compare reports clubData: false per chain, and clubs in the preferences change nothing', async () => {
    const s = setup();
    await seedStores(s);
    const app = await appFor(s);
    const bread = await searchProduct(app, 'לחם', 'לחם אחיד פרוס');
    const ask = async (clubs: string[]) => (await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: bread.id, qty: 1 }], location: PT, radiusKm: 10, preferences: { clubs } } })).json();
    const without = await ask([]);
    const withClubs = await ask(['shufersal_club', 'anything']);
    expect(withClubs.options.map((o: any) => o.finalTotal)).toEqual(without.options.map((o: any) => o.finalTotal));
    expect(withClubs.meta.clubs.demo).toBe(false);
    expect(withClubs.meta.clubs.chains.length).toBeGreaterThan(0);
    expect(withClubs.meta.clubs.chains.every((c: any) => c.clubData === false)).toBe(true);
    await app.close();
  });

  it('a clubs file that claims club data for a PriceIL chain whose transparency files are not read is ignored and logged', async () => {
    const s = setup();
    await seedStores(s);
    const warnings: string[] = [];
    const catalog = new ClubCatalog({ provider: s.provider, stores: s.stores, registry: { chains: [{ chainId: '7290027600007', has_club_data: true }] }, log: { warn: (_o, m) => warnings.push(m ?? '') } });
    expect(await catalog.hasClubData('7290027600007')).toBe(false);
    expect(await catalog.clubs()).toEqual([]);
    expect(warnings.some((w) => w.includes('nothing supplies it'))).toBe(true);
  });
});
