import { describe, expect, it } from 'vitest';
import { CompareResponseSchema } from '@grocery/shared';
import { envelope } from './fake-priceil';
import { appFor, PT, searchProduct, setup } from './priceil-test-helpers';
import { dropImplausibleBorrowed } from '../../compare/service';

/** the full-basket group of a compare response (stores with missing items are listed after it, complete: false) */
const full = (body: any): any[] => body.options.filter((o: any) => o.complete);
/** the partial group, in order */
const partialOf = (body: any): any[] => body.options.filter((o: any) => !o.complete);

/** two products, a few stores: each store has some of them (exact barcode, by name, or borrowed from the chain) */
const GROUPS: Record<number, string> = { 101: 'שמן קנולה', 102: 'סוכר לבן' };
const barcode = (g: number) => `729000${g}001`;
type Have = { price: number; fallback?: 'name' | 'chain' };
/** km null = a store with no known location (NULL coordinates, precision 'unknown'); chain defaults to 'c' */
type StoreCfg = { items: Partial<Record<number, Have>>; km: number | null; chain?: string };

function world(cfg: Record<number, StoreCfg>, env: Record<string, string> = {}) {
  const calls = { totals: [] as number[] };
  const exactMissing = (c: StoreCfg) => Object.keys(GROUPS).map(Number).filter((g) => !c.items[g] || c.items[g]!.fallback).map((g) => `group:${g}`);
  const s = setup({
    env,
    handlers: [
      (c) => {
        if (c.path !== '/products/groups') return undefined;
        const hit = Object.entries(GROUPS).find(([, name]) => c.query.q.includes(name.split(' ')[0]));
        const g = hit ? [{ id: Number(hit[0]), name: hit[1], products: [{ itemCode: barcode(Number(hit[0])), itemName: hit[1], isWeighted: false }] }] : [];
        return { json: envelope({ bestMatch: null, allOthers: g, total: g.length, page: 1, limit: 40 }) };
      },
      (c) => {
        if (c.path !== '/basket/compare') return undefined;
        const wanted = (c.body.groupIds as number[]).map(Number);
        return {
          json: envelope(
            Object.entries(cfg).map(([id, st]) => {
              const have = wanted.filter((g) => st.items[g] && !st.items[g]!.fallback);
              return { storeId: Number(id), storeName: 'x', chain: '', city: null, address: null, total: have.reduce((sum, g) => sum + st.items[g]!.price, 0), found: have.length, missing: wanted.filter((g) => !have.includes(g)).map((g) => `group:${g}`) };
            }),
          ),
        };
      },
      (c) => {
        if (c.path !== '/basket/total') return undefined;
        const id = c.body.storeId as number;
        calls.totals.push(id);
        const st = cfg[id];
        if (!st) return { status: 404, json: { success: false, statusCode: 404, message: 'no store', timestamp: 'x' } };
        const wanted = (c.body.groupIds as number[]).map(Number);
        const items = wanted.map((g) => {
          const h = st.items[g];
          if (!h) return { name: GROUPS[g], itemCode: '', price: null, fallback: null }; // the real API's placeholder for an item the store lacks
          return { name: GROUPS[g], itemCode: h.fallback === 'name' ? `729999${g}` : barcode(g), price: h.price, fallback: h.fallback ?? null };
        });
        return { json: envelope({ storeId: id, storeName: 'x', chain: '', city: 'פתח תקוה', address: 'x', total: 0, found: items.filter((i) => i.price !== null).length, missing: wanted.filter((g) => !st.items[g]).map((g) => `group:${g}`), items }) };
      },
    ],
  });
  void exactMissing;
  return { s, calls };
}

async function seed(s: ReturnType<typeof setup>, cfg: Record<number, StoreCfg>, precision: 'address' | 'city' = 'address') {
  await s.stores.upsertStores(
    [{ id: 'c', nameHe: 'רשת' }, { id: 'd', nameHe: 'רשת אחרת' }],
    Object.entries(cfg).map(([id, st]) =>
      st.km === null
        ? { id, chainId: st.chain ?? 'c', name: `store ${id}`, address: '', city: '', lat: null, lng: null, precision: 'unknown' as const }
        : { id, chainId: st.chain ?? 'c', name: `store ${id}`, address: 'x', city: 'פתח תקוה', lat: PT.lat + st.km / 111.2, lng: PT.lng, precision },
    ),
  );
}

async function run(w: ReturnType<typeof world>, cfg: Record<number, StoreCfg>, opts: { radiusKm?: number; topN?: number; precision?: 'address' | 'city'; preferences?: Record<string, unknown>; status?: number } = {}) {
  await seed(w.s, cfg, opts.precision);
  const app = await appFor(w.s);
  const oil = await searchProduct(app, 'שמן', GROUPS[101]);
  const sugar = await searchProduct(app, 'סוכר', GROUPS[102]);
  const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: oil.id, qty: 1 }, { productId: sugar.id, qty: 1 }], location: PT, radiusKm: opts.radiusKm ?? 10, topN: opts.topN ?? 10, preferences: { distanceWeight: 0, ...opts.preferences } } });
  const body = res.json();
  expect(res.statusCode).toBe(opts.status ?? 200);
  if (res.statusCode === 200) CompareResponseSchema.parse(body);
  await app.close();
  return { body, ids: { oil: oil.id, sugar: sugar.id } };
}

describe('stores that carry the WHOLE basket come first; stores with missing items only after them', () => {
  it('a cheaper store with one missing item is never recommended above a full basket: it is listed after it, marked partial', async () => {
    const cfg: Record<number, StoreCfg> = {
      1: { km: 1, items: { 101: { price: 3 } } }, // super cheap, but no sugar
      2: { km: 2, items: { 101: { price: 12 }, 102: { price: 8 } } }, // dearer, has everything
    };
    const { body } = await run(world(cfg), cfg);
    expect(full(body).map((o: any) => o.store.id)).toEqual(['2']);
    expect(full(body)[0]).not.toHaveProperty('missing');
    // the cheaper store is listed after every full-basket store, with what it lacks and a partial total
    expect(body.options.map((o: any) => [o.store.id, o.complete])).toEqual([['2', true], ['1', false]]);
    expect(partialOf(body)[0]).toMatchObject({ rank: 2, basketItemCount: 2, missingItems: [{ nameHe: GROUPS[102] }], finalTotal: 3 });
    expect(partialOf(body)[0].relative).toMatchObject({ sameItemsOnly: true, totalDiff: -9 }); // 3 vs 12 for the oil both carry
    expect(body.meta.partialStoresShown).toBe(true);
    expect(body.meta.fullBasket).toMatchObject({ candidateStores: 2, checkedStores: 2, completeStores: 1, excludedIncomplete: 1 });
    expect(body.meta.fullBasket.blockers).toMatchObject([{ nameHe: GROUPS[102], missingInStores: 1, checkedStores: 2 }]);
  });

  it('no store has the full basket: no full-basket option, the blockers name each item, the partial stores are listed', async () => {
    const cfg: Record<number, StoreCfg> = {
      1: { km: 1, items: { 102: { price: 8 } } }, // no oil
      2: { km: 2, items: { 102: { price: 9 } } }, // no oil
      3: { km: 3, items: { 101: { price: 12 } } }, // no sugar
    };
    const { body } = await run(world(cfg), cfg);
    expect(full(body)).toEqual([]);
    // fewest missing items first: each lacks one item here, so the cheapest-mode order (total, then distance) decides
    expect(partialOf(body).map((o: any) => o.store.id)).toEqual(['1', '2', '3']);
    expect(body.meta.noStoresInRange).toBe(false);
    expect(body.meta.notFoundNearby).toEqual([]); // each item exists somewhere nearby: the problem is the combination
    expect(body.meta.fullBasket).toMatchObject({ candidateStores: 3, checkedStores: 3, completeStores: 0, excludedIncomplete: 3 });
    expect(body.meta.fullBasket.blockers).toEqual([
      { productId: expect.any(String), nameHe: GROUPS[101], missingInStores: 2, checkedStores: 3 },
      { productId: expect.any(String), nameHe: GROUPS[102], missingInStores: 1, checkedStores: 3 },
    ]);
  });

  it('an item found in no store in range is left out of the comparison, the rest must still all be present', async () => {
    const cfg: Record<number, StoreCfg> = {
      1: { km: 1, items: { 101: { price: 12 } } }, // oil only; nobody sells sugar
      2: { km: 2, items: { 101: { price: 11 } } },
    };
    const { body, ids } = await run(world(cfg), cfg);
    expect(body.meta.notFoundNearby).toEqual([{ productId: ids.sugar, nameHe: GROUPS[102] }]);
    expect(full(body).map((o: any) => o.store.id)).toEqual(['2', '1']);
    for (const o of full(body)) expect(o.items.map((i: any) => i.productId)).toEqual([ids.oil]);
    expect(body.meta.fullBasket.blockers).toEqual([]);
  });

  it('nothing in range sells any of it: everything is "not found nearby" and there are no options', async () => {
    const cfg: Record<number, StoreCfg> = { 1: { km: 50, items: { 101: { price: 12 }, 102: { price: 8 } } } }; // far outside the radius
    const { body } = await run(world(cfg), cfg, { radiusKm: 5 });
    expect(full(body)).toEqual([]);
    expect(body.meta.candidateStores).toBe(0);
  });
});

describe('CHAIN_FALLBACK_COUNTS_AS_FOUND', () => {
  const cfg: Record<number, StoreCfg> = {
    1: { km: 1, items: { 101: { price: 10 }, 102: { price: 7, fallback: 'chain' } } }, // sugar price borrowed from another branch of the chain
    2: { km: 2, items: { 101: { price: 11 }, 102: { price: 9 } } },
  };
  it('true (default): a borrowed price counts as found and is marked as such', async () => {
    const { body, ids } = await run(world(cfg), cfg);
    expect(full(body).map((o: any) => o.store.id)).toEqual(['1', '2']);
    const first = full(body)[0].items.find((i: any) => i.productId === ids.sugar);
    expect(first).toMatchObject({ priceSource: 'chain', unitPrice: 7, match: null });
    expect(full(body)[0].unreliableItemCount).toBe(1);
  });
  it('false: it counts as missing, so that store is excluded', async () => {
    const { body } = await run(world(cfg, { CHAIN_FALLBACK_COUNTS_AS_FOUND: 'false' }), cfg);
    expect(full(body).map((o: any) => o.store.id)).toEqual(['2']);
    expect(body.meta.fullBasket).toMatchObject({ checkedStores: 2, completeStores: 1, excludedIncomplete: 1 });
    expect(body.meta.fullBasket.blockers).toMatchObject([{ nameHe: GROUPS[102], missingInStores: 1 }]);
  });
  it('false and every store only has it by chain fallback: it counts as found nowhere nearby and is left out (the rest is compared)', async () => {
    const only: Record<number, StoreCfg> = { 1: { km: 1, items: { 101: { price: 10 }, 102: { price: 7, fallback: 'chain' } } }, 2: { km: 2, items: { 101: { price: 11 }, 102: { price: 9, fallback: 'chain' } } } };
    const { body, ids } = await run(world(only, { CHAIN_FALLBACK_COUNTS_AS_FOUND: 'false' }), only);
    expect(body.meta.notFoundNearby.map((n: any) => n.nameHe)).toEqual([GROUPS[102]]);
    expect(full(body).map((o: any) => o.store.id)).toEqual(['1', '2']);
    for (const o of full(body)) expect(o.items.map((i: any) => i.productId)).toEqual([ids.oil]);
  });
});

describe('PRICEIL_MAX_BORROWED_SHARE: a store whose basket is mostly borrowed from other branches is not shown to carry it', () => {
  const cfg: Record<number, StoreCfg> = {
    1: { km: 1, items: { 101: { price: 4, fallback: 'chain' }, 102: { price: 3, fallback: 'chain' } } }, // cheapest, but every price borrowed
    2: { km: 2, items: { 101: { price: 10 }, 102: { price: 7, fallback: 'chain' } } }, // half borrowed
    3: { km: 3, items: { 101: { price: 11 }, 102: { price: 9 } } }, // all its own prices
  };
  it('default 0.5: an all-borrowed basket is excluded, a half-borrowed one still counts', async () => {
    const { body } = await run(world(cfg), cfg);
    expect(full(body).map((o: any) => o.store.id)).toEqual(['2', '3']);
    expect(body.meta.fullBasket).toMatchObject({ checkedStores: 3, completeStores: 2, excludedIncomplete: 1 });
  });
  it('0: any borrowed line counts as missing', async () => {
    const { body } = await run(world(cfg, { PRICEIL_MAX_BORROWED_SHARE: '0' }), cfg);
    expect(full(body).map((o: any) => o.store.id)).toEqual(['3']);
  });
  it('1: no cap, the all-borrowed store ranks first on price', async () => {
    const { body } = await run(world(cfg, { PRICEIL_MAX_BORROWED_SHARE: '1' }), cfg);
    expect(full(body).map((o: any) => o.store.id)).toEqual(['1', '2', '3']);
    expect(full(body)[0].unreliableItemCount).toBe(2);
  });
});

describe('PRICEIL_MAX_BORROWED_PRICE_RATIO: a borrowed price far above what the stores charge counts as missing', () => {
  // live, Nov 2026 (Netivot): Victory's borrowed "Coca-Cola 1 l" was ₪38.80 while the others charged ₪4.66-7.50
  const cfg: Record<number, StoreCfg> = {
    1: { km: 1, items: { 101: { price: 10 }, 102: { price: 38.8, fallback: 'chain' } } }, // a case price borrowed for one bottle
    2: { km: 2, items: { 101: { price: 11 }, 102: { price: 7.2 } } },
    3: { km: 3, items: { 101: { price: 12 }, 102: { price: 7.5 } } },
    4: { km: 4, items: { 101: { price: 12 }, 102: { price: 6.5, fallback: 'chain' } } }, // borrowed, but plausible
  };
  it('default 3x the median of the own prices: store 1 is excluded, the plausible borrowed price of store 4 stays', async () => {
    const { body } = await run(world(cfg), cfg);
    expect(full(body).map((o: any) => o.store.id).sort()).toEqual(['2', '3', '4']);
  });
  it('0 turns the check off', async () => {
    const { body } = await run(world(cfg, { PRICEIL_MAX_BORROWED_PRICE_RATIO: '0' }), cfg);
    expect(full(body).map((o: any) => o.store.id).sort()).toEqual(['1', '2', '3', '4']);
  });
  it('needs at least 2 own prices to compare with; name-matched prices count as own prices', () => {
    const m = (price: number, fallback: string | null) => new Map([['p', { price, fallback }]]);
    expect(dropImplausibleBorrowed([m(40, 'chain'), m(7, null)], 3)).toBe(0); // one reference only
    const founds = [m(40, 'chain'), m(7, null), m(8, 'name')];
    expect(dropImplausibleBorrowed(founds, 3)).toBe(1);
    expect(founds[0].size).toBe(0);
  });
});

describe('stores with no known location (preferences.includeUnlocated)', () => {
  const cfg: Record<number, StoreCfg> = {
    1: { km: 1, items: { 101: { price: 10 }, 102: { price: 8 } } },
    2: { km: 2, items: { 101: { price: 11 }, 102: { price: 8 } } },
    7: { km: null, items: { 101: { price: 6 }, 102: { price: 5 } } }, // cheapest of all, but nobody knows where it is
    8: { km: null, items: { 101: { price: 9 }, 102: { price: 7 } } },
    9: { km: null, chain: 'd', items: { 101: { price: 1 }, 102: { price: 1 } } }, // chain 'd' has no branch in range
  };

  it('off (default): never priced, never shown', async () => {
    const w = world(cfg);
    const { body } = await run(w, cfg);
    expect(full(body).map((o: any) => o.store.id)).toEqual(['1', '2']);
    expect(body.unlocatedOptions).toEqual([]);
    expect(w.calls.totals.filter((id) => id >= 7)).toEqual([]);
    expect(body.meta.unlocatedStores).toEqual({ requested: false, candidates: 0, checked: 0, complete: 0 });
  });

  it('on: only chains with a branch in range, in a separate list ranked by price, never the main recommendation', async () => {
    const w = world(cfg);
    const { body } = await run(w, cfg, { preferences: { includeUnlocated: true } });
    expect(full(body).map((o: any) => o.store.id)).toEqual(['1', '2']); // the main ranking is unchanged
    expect(body.unlocatedOptions.map((o: any) => [o.rank, o.store.id, o.finalTotal])).toEqual([[1, '7', 11], [2, '8', 16]]);
    for (const o of body.unlocatedOptions) {
      expect(o).toMatchObject({ distanceKm: null, store: { location: null, locationPrecision: 'unknown' }, scoreBreakdown: { distanceCost: 0, roundTripKm: 0 } });
      expect(o.explanation).toContain('מיקום הסניף לא ידוע');
    }
    expect(body.meta.unlocatedStores).toEqual({ requested: true, candidates: 2, checked: 2, complete: 2 }); // store 9 (chain d) is not a candidate
    expect(w.calls.totals).not.toContain(9);
    expect(body.meta.fullBasket).toMatchObject({ checkedStores: 2, completeStores: 2 }); // counts are about located stores only
  });

  it('at most MAX_UNLOCATED_STORES of them are priced (one breakdown call each)', async () => {
    const w = world(cfg, { MAX_UNLOCATED_STORES: '1' });
    const { body } = await run(w, cfg, { preferences: { includeUnlocated: true } });
    expect(w.calls.totals.filter((id) => id >= 7)).toEqual([7]);
    expect(body.meta.unlocatedStores).toMatchObject({ candidates: 2, checked: 1 });
  });

  it('with a small budget the most promising ones are priced: listed by the nationwide compare with nothing missing, cheapest first', async () => {
    const pick: Record<number, StoreCfg> = {
      1: { km: 1, items: { 101: { price: 10 }, 102: { price: 8 } } },
      7: { km: null, items: { 101: { price: 6 } } }, // lowest id, but compare lists sugar as missing
      8: { km: null, items: { 101: { price: 9 }, 102: { price: 7 } } },
      9: { km: null, items: { 101: { price: 8 }, 102: { price: 6 } } }, // complete and cheapest: first
    };
    const w = world(pick, { MAX_UNLOCATED_STORES: '2' });
    const { body } = await run(w, pick, { preferences: { includeUnlocated: true } });
    expect(w.calls.totals.filter((id) => id >= 7).sort()).toEqual([8, 9]);
    expect(body.unlocatedOptions.map((o: any) => o.store.id)).toEqual(['9', '8']);
  });

  it('an unlocated store missing an item is not listed; it never turns an item into "not found nearby"', async () => {
    const only: Record<number, StoreCfg> = { 1: { km: 1, items: { 101: { price: 10 } } }, 7: { km: null, items: { 101: { price: 6 }, 102: { price: 5 } } } };
    const { body, ids } = await run(world(only), only, { preferences: { includeUnlocated: true } });
    expect(body.meta.notFoundNearby).toEqual([{ productId: ids.sugar, nameHe: GROUPS[102] }]); // decided by the stores around the user
    expect(body.unlocatedOptions.map((o: any) => o.store.id)).toEqual(['7']);
  });
});

describe('borrowed-price ratio chosen by the user (preferences.borrowedPriceRatio), within the configured range', () => {
  const cfg: Record<number, StoreCfg> = {
    1: { km: 1, items: { 101: { price: 10 }, 102: { price: 38.8, fallback: 'chain' } } }, // 5.3x the median of the own prices
    2: { km: 2, items: { 101: { price: 11 }, 102: { price: 7.2 } } },
    3: { km: 3, items: { 101: { price: 12 }, 102: { price: 7.5 } } },
  };
  it('omitted: the configured default (3) is used and reported', async () => {
    const { body } = await run(world(cfg), cfg);
    expect(full(body).map((o: any) => o.store.id).sort()).toEqual(['2', '3']);
    expect(body.meta.borrowedPriceRatio).toBe(3);
  });
  it('a looser ratio the user chose keeps the borrowed price', async () => {
    const { body } = await run(world(cfg), cfg, { preferences: { borrowedPriceRatio: 6 } });
    expect(full(body).map((o: any) => o.store.id).sort()).toEqual(['1', '2', '3']);
    expect(body.meta.borrowedPriceRatio).toBe(6);
  });
  it('outside the range configured in the environment: 400, nothing is compared', async () => {
    const w = world(cfg, { PRICEIL_MIN_BORROWED_PRICE_RATIO: '2', PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT: '5' });
    const { body } = await run(w, cfg, { preferences: { borrowedPriceRatio: 6 }, status: 400 });
    expect(body.error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'borrowedPriceRatio must be between 2 and 5' });
    expect(w.calls.totals).toEqual([]);
  });
});

describe('candidate search within a call budget', () => {
  // stores 1..6 near to far; only 2, 4, 5, 6 carry both items; 1 and 3 lack sugar
  const cfg: Record<number, StoreCfg> = {
    1: { km: 1, items: { 101: { price: 10 } } },
    2: { km: 2, items: { 101: { price: 10 }, 102: { price: 8 } } },
    3: { km: 3, items: { 101: { price: 9 } } },
    4: { km: 4, items: { 101: { price: 10 }, 102: { price: 8 } } },
    5: { km: 5, items: { 101: { price: 10 }, 102: { price: 8 } } },
    6: { km: 6, items: { 101: { price: 10 }, 102: { price: 8 } } },
  };
  it('stores already known to be incomplete (a missing item in /basket/compare) are tried last, so complete-looking ones fill the quota first', async () => {
    const w = world(cfg, { PRICEIL_TOP_CANDIDATES: '3' });
    const { body } = await run(w, cfg);
    expect(w.calls.totals.sort()).toEqual([2, 4, 5]); // 1 and 3 (compare lists sugar as missing) were not requested
    expect(full(body).map((o: any) => o.store.id).sort()).toEqual(['2', '4', '5']);
    expect(body.meta.sourceCalls).toMatchObject({ compare: 1, totals: 3 });
  });

  it('keeps requesting candidates until the quota is met, never more than PRICEIL_MAX_TOTAL_CALLS', async () => {
    const w = world(cfg, { PRICEIL_TOP_CANDIDATES: '5', PRICEIL_MAX_TOTAL_CALLS: '4' });
    const { body } = await run(w, cfg);
    expect(w.calls.totals).toHaveLength(4); // budget hit before 5 full-basket stores were found
    expect(full(body)).toHaveLength(4);
    expect(body.meta.sourceCalls.totals).toBe(4);
  });

  it('runs out of candidates: all stores are requested once and the full-basket ones are returned', async () => {
    const w = world(cfg, { PRICEIL_TOP_CANDIDATES: '10', PRICEIL_MAX_TOTAL_CALLS: '10' });
    const { body } = await run(w, cfg);
    expect(w.calls.totals.sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(full(body)).toHaveLength(4);
    expect(body.meta.fullBasket).toMatchObject({ checkedStores: 6, completeStores: 4, excludedIncomplete: 2 });
  });

  it('a store compare marks incomplete may still carry the item by name: it is tried after the complete-looking ones (default) and skipped with PRICEIL_TRUST_COMPARE_MISSING', async () => {
    const byName: Record<number, StoreCfg> = {
      1: { km: 1, items: { 101: { price: 10 }, 102: { price: 8, fallback: 'name' } } }, // compare lists sugar as missing, the breakdown finds it by name
      2: { km: 2, items: { 101: { price: 11 }, 102: { price: 9 } } },
    };
    const w = world(byName, { PRICEIL_TOP_CANDIDATES: '5' });
    const { body } = await run(w, byName);
    expect(w.calls.totals).toEqual(expect.arrayContaining([1, 2]));
    expect(full(body).map((o: any) => o.store.id).sort()).toEqual(['1', '2']);
    expect(full(body).find((o: any) => o.store.id === '1').items.find((i: any) => i.priceSource === 'name')).toBeTruthy();

    const trust = world(byName, { PRICEIL_TOP_CANDIDATES: '5', PRICEIL_TRUST_COMPARE_MISSING: 'true' });
    const r2 = await run(trust, byName);
    expect(trust.calls.totals).toEqual([2]); // store 1 is known incomplete: skipped without a call
    expect(full(r2.body).map((o: any) => o.store.id)).toEqual(['2']);
  });
});

describe('city-level locations get no distance advantage', () => {
  it('a city-level store at the city centre is treated as at least CITY_LEVEL_MIN_DISTANCE_KM away', async () => {
    const cfg: Record<number, StoreCfg> = { 1: { km: 0.1, items: { 101: { price: 10 }, 102: { price: 8 } } } };
    const w = world(cfg);
    await seed(w.s, cfg, 'city');
    const near = await w.s.stores.near(PT.lat, PT.lng, 10, 10, { cityLevelMinKm: 2 });
    expect(near[0].locationPrecision).toBe('city');
    expect(near[0].distanceKm).toBe(2); // the placeholder 0.1 km is not used
    expect((await w.s.stores.near(PT.lat, PT.lng, 10, 10, { cityLevelMinKm: 0 }))[0].distanceKm).toBeCloseTo(0.1, 2);
  });

  it('farther city-level stores keep their real distance to the centre; address-level stores are never adjusted', async () => {
    const cfg: Record<number, StoreCfg> = { 1: { km: 5, items: {} }, 2: { km: 0.5, items: {} } };
    const w = world(cfg);
    await w.s.stores.upsertStores([{ id: 'c', nameHe: 'רשת' }], [
      { id: 'city5', chainId: 'c', name: 'a', address: '', city: '', lat: PT.lat + 5 / 111.2, lng: PT.lng, precision: 'city' },
      { id: 'addr05', chainId: 'c', name: 'b', address: '', city: '', lat: PT.lat + 0.5 / 111.2, lng: PT.lng, precision: 'address' },
    ]);
    const byId = new Map((await w.s.stores.near(PT.lat, PT.lng, 20, 10, { cityLevelMinKm: 2 })).map((x) => [x.id, x.distanceKm]));
    expect(byId.get('city5')).toBeCloseTo(5, 1);
    expect(byId.get('addr05')).toBeCloseTo(0.5, 1);
  });

  it('with equal prices an address-level store ranks ahead of a city-level one, even though the city store sits right at the user position', async () => {
    const cfg: Record<number, StoreCfg> = {
      1: { km: 0.05, items: { 101: { price: 10 }, 102: { price: 8 } } }, // city-level: the placeholder is almost on top of the user
      2: { km: 1.2, items: { 101: { price: 10 }, 102: { price: 8 } } }, // address-level, genuinely 1.2 km away
    };
    const w = world(cfg);
    await w.s.stores.upsertStores([{ id: 'c', nameHe: 'רשת' }], [
      { id: '1', chainId: 'c', name: 'city store', address: '', city: 'פתח תקוה', lat: PT.lat + 0.05 / 111.2, lng: PT.lng, precision: 'city' },
      { id: '2', chainId: 'c', name: 'address store', address: 'x', city: 'פתח תקוה', lat: PT.lat + 1.2 / 111.2, lng: PT.lng, precision: 'address' },
    ]);
    const app = await appFor(w.s);
    const oil = await searchProduct(app, 'שמן', GROUPS[101]);
    const sugar = await searchProduct(app, 'סוכר', GROUPS[102]);
    const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: oil.id, qty: 1 }, { productId: sugar.id, qty: 1 }], location: PT, radiusKm: 10, preferences: { distanceWeight: 1 } } });
    const body = res.json();
    expect(full(body).map((o: any) => o.store.id)).toEqual(['2', '1']);
    const city = full(body).find((o: any) => o.store.id === '1');
    expect(city.distanceKm).toBe(2); // CITY_LEVEL_MIN_DISTANCE_KM default
    expect(city.store.locationPrecision).toBe('city');
    expect(body.meta.approximateLocations).toBe(true);
    await app.close();
  });
});

describe('stores that /basket/compare does not list are still asked (compare only knows exact barcodes)', () => {
  const group = { id: 14892, name: 'תנובה חלב 3%', products: [{ itemCode: '328887', itemName: 'תנובה חלב 3%', isWeighted: false }] };
  const base = (breakdown: (storeId: number) => any) => [
    (c: any) => (c.path === '/products/groups' ? { json: envelope({ bestMatch: null, allOthers: [group], total: 1, page: 1, limit: 40 }) } : undefined),
    // the only store carrying the exact barcode is far away: NO store in range is listed
    (c: any) => (c.path === '/basket/compare' ? { json: envelope([{ storeId: 999, storeName: 'far away', chain: '', city: null, address: null, total: 6, found: 1, missing: [] }]) } : undefined),
    (c: any) => (c.path === '/basket/total' ? breakdown(c.body.storeId) : undefined),
  ];
  const seed = async (s: ReturnType<typeof setup>) =>
    s.stores.upsertStores([{ id: 'c', nameHe: 'רשת' }], [1, 2, 3].map((id) => ({ id: String(id), chainId: 'c', name: `s${id}`, address: 'x', city: 'אשקלון', lat: PT.lat + id / 111.2, lng: PT.lng, precision: 'address' as const })));
  const milk = async (s: ReturnType<typeof setup>) => {
    await seed(s);
    const app = await appFor(s);
    const p = await searchProduct(app, 'חלב', 'תנובה חלב 3%');
    const ask = () => app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: p.id, qty: 1 }], location: PT, radiusKm: 10 } });
    const res = await ask();
    return { app, res, ask };
  };

  it('a milk-only basket whose barcode no nearby store carries by exact barcode still finds the stores that sell milk under another barcode', async () => {
    const s = setup({ handlers: base((id) => ({ json: envelope({ storeId: id, storeName: 'x', chain: '', city: 'אשקלון', address: 'x', total: 5.9, found: 1, missing: [], items: [{ name: 'תנובה חלב 3%', itemCode: `72900${id}`, price: 5.9 + id, fallback: 'name' }] }) })) });
    const { app, res } = await milk(s);
    const body = res.json();
    expect(body.meta.notFoundNearby).toEqual([]);
    expect(full(body).map((o: any) => o.store.id)).toEqual(['1', '2', '3']); // cheapest first
    expect(full(body)[0].items[0]).toMatchObject({ priceSource: 'name', unitPrice: 6.9 });
    expect(body.meta.sourceCalls.totals).toBe(3);
    await app.close();
  });

  it('it really is not found when no store in range has it even by name (decided from the breakdowns, not from compare)', async () => {
    const s = setup({ handlers: base((id) => ({ json: envelope({ storeId: id, storeName: 'x', chain: '', city: 'אשקלון', address: 'x', total: 0, found: 0, missing: ['group:14892'], items: [{ name: 'תנובה חלב 3%', itemCode: '', price: null, fallback: null }] }) })) });
    const { app, res } = await milk(s);
    const body = res.json();
    expect(full(body)).toEqual([]);
    expect(body.meta.notFoundNearby.map((n: any) => n.nameHe)).toEqual(['תנובה חלב 3%']);
    expect(body.meta.sourceCalls.totals).toBe(3);
    await app.close();
  });

  it('when every breakdown fails: first a partial answer (retries run in the background), then an error; never a false "not found nearby"', async () => {
    const s = setup({ handlers: base(() => ({ status: 503, json: { success: false, statusCode: 503, message: 'down', timestamp: 'x' } })) });
    const { app, res, ask } = await milk(s);
    // every store failed once: they are pending while the source retries them in the background
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ partial: true, options: [] });
    expect(res.json().pending.length).toBeGreaterThan(0);
    expect(res.json().meta.notFoundNearby).toEqual([]);
    await new Promise((r) => setTimeout(r, 50)); // the background retries fail too: the stores go on the skip list
    const again = await ask();
    expect(again.statusCode).toBe(502);
    expect(again.json().error.code).toBe('PROVIDER_UNAVAILABLE');
    await app.close();
  });
});

describe('ranking modes and partial stores cost no price-source request', () => {
  it('the same comparison in every mode, with partial stores on or off, sends exactly the same requests to PriceIL', async () => {
    const cfg: Record<number, StoreCfg> = {
      1: { km: 1, items: { 101: { price: 3 } } }, // partial
      2: { km: 2, items: { 101: { price: 12 }, 102: { price: 8 } } },
      3: { km: 4, items: { 101: { price: 10 }, 102: { price: 9 } } },
      4: { km: 6, items: { 102: { price: 5 } } }, // partial
    };
    const requests: string[][] = [];
    const orders: string[][] = [];
    for (const show of ['true', 'false'])
      for (const rankingMode of ['cheapest', 'nearest', 'balanced']) {
        const w = world(cfg, { SHOW_PARTIAL_STORES: show });
        const { body } = await run(w, cfg, { preferences: { rankingMode } });
        requests.push(w.s.fake.calls.map((c: any) => `${c.method} ${c.path} ${c.body?.storeId ?? ''}`).sort());
        orders.push(body.options.map((o: any) => o.store.id));
      }
    for (const r of requests) expect(r).toEqual(requests[0]);
    expect(requests[0].length).toBeGreaterThan(0);
    // what changes is only the order and whether the partial group is listed
    // cheapest: 3 (₪19) before 2 (₪20); nearest: 2 (2 km) before 3 (4 km); balanced with distanceWeight 0 = by price
    expect(orders).toEqual([['3', '2', '1', '4'], ['2', '3', '1', '4'], ['3', '2', '1', '4'], ['3', '2'], ['2', '3'], ['3', '2']]);
  });
});
