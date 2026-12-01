import type { CompareOption, CompareRequest, CompareResponse, Product } from '@grocery/shared';
import type { PriceDataService } from '../cache/price-data';
import { cleanSearch } from '../catalog/registry';
import type { Env } from '../config/env';
import { evaluateStore, isUnlocated, missingProducts, type LocatedStoreInfo, type StoreInfo } from '../engine/evaluate';
import { rankOptions, rankUnlocated } from '../engine/rank';
import type { BasketLine, EngineProduct, PriceQuote, Promo, ScoringConfig } from '../engine/types';
import { compareSizes, parseSize, type Size } from '../providers/normalize/size';
import { isBasketProvider, type BasketPriceProvider, type BasketRef, type BasketTotalItem } from '../providers/price-provider';
import { barcodeCode, cleanName } from '../providers/priceil/priceil-provider';
import type { DistanceProvider, StoreRepository } from '../repos/stores';
import { Budget } from './budget';

/** The price source failed (or answered nothing usable): the route turns it into PROVIDER_UNAVAILABLE / PROVIDER_RATE_LIMIT. */
export class ProviderUnavailableError extends Error {
  constructor(
    message: string,
    /** true when the source refused because its request quota is used up (HTTP 429) */
    readonly rateLimited = false,
  ) {
    super(message);
    this.name = 'ProviderUnavailableError';
  }
}

export interface Logger {
  warn(obj: unknown, msg?: string): void;
  info?(obj: unknown, msg?: string): void;
}

export type CompareConfig = Pick<
  Env,
  | 'COST_PER_KM' | 'TRIP_MULTIPLIER' | 'DISTANCE_WEIGHT_MAX' | 'CIRCUITY_FACTOR'
  | 'MIN_PURCHASE_BASIS' | 'PROMO_MAX_STATES' | 'PROMO_MAX_MILLIS' | 'PROMO_TOTAL_MILLIS' | 'STALE_AFTER_HOURS' | 'MAX_CANDIDATE_STORES'
  | 'PRICEIL_TOP_CANDIDATES' | 'PRICEIL_MAX_TOTAL_CALLS' | 'PRICEIL_MAX_DETAIL_CALLS' | 'PRICEIL_TRUST_COMPARE_MISSING' | 'PRICEIL_FALLBACK_PENALTY'
  | 'CHAIN_FALLBACK_COUNTS_AS_FOUND' | 'PRICEIL_MAX_BORROWED_SHARE' | 'PRICEIL_MAX_BORROWED_PRICE_RATIO' | 'CITY_LEVEL_MIN_DISTANCE_KM'
  | 'MAX_UNLOCATED_STORES' | 'COMPARE_BUDGET_MS'
>;

/**
 * Borrowed prices ("chain" fallback: taken from another branch, possibly another pack) that are implausible next to what the stores
 * themselves charge: more than `ratio` times the median of the stores' own prices (fallback null or "name") for the same product,
 * when at least 2 such prices exist. They are removed, so that line counts as missing at that store. Returns how many were removed.
 */
export function dropImplausibleBorrowed(founds: Array<Map<string, { price: number; fallback: string | null }>>, ratio: number): number {
  if (!(ratio > 0)) return 0;
  const own = new Map<string, number[]>();
  for (const f of founds) for (const [pid, it] of f) if (it.fallback !== 'chain') (own.get(pid) ?? own.set(pid, []).get(pid)!).push(it.price);
  let dropped = 0;
  for (const f of founds)
    for (const [pid, it] of f) {
      const ref = own.get(pid);
      if (it.fallback !== 'chain' || !ref || ref.length < 2) continue;
      const sorted = [...ref].sort((a, b) => a - b);
      const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
      if (it.price > ratio * median) {
        f.delete(pid);
        dropped++;
      }
    }
  return dropped;
}

export function scoringFromConfig(c: CompareConfig): ScoringConfig {
  return {
    costPerKm: c.COST_PER_KM,
    tripMultiplier: c.TRIP_MULTIPLIER,
    distanceWeightMax: c.DISTANCE_WEIGHT_MAX,
    circuityFactor: c.CIRCUITY_FACTOR,
    fallbackPenaltyRate: c.PRICEIL_FALLBACK_PENALTY,
  };
}

const toEngine = (p: Product): EngineProduct => ({ id: p.id, nameHe: p.nameHe, category: p.category, isWeighted: p.isWeighted, size: p.size });
const r2 = (n: number) => Math.round(n * 100) / 100;

/** a store we know the full price picture of: quotes for the basket items it carries */
interface CheckedStore {
  store: StoreInfo;
  quotes: Map<string, PriceQuote>;
}
interface Collected {
  checked: CheckedStore[];
  /** basket products no candidate store carries */
  notFound: Set<string>;
  promos: Map<string, Promo[]>;
  calls: { compare: number; totals: number; productDetails: number; networkRequests: number };
  /** the time budget ran out before every wanted store answered */
  partial: boolean;
  /** stores whose prices were still being fetched when the budget ran out */
  pending: string[];
}

/**
 * Orchestrates one comparison: geo candidates → prices → keep ONLY stores that carry the whole basket → pure engine per store → rank.
 * The user buys at ONE store, so a store missing any item is never recommended. ALL business logic lives here / in ../engine;
 * clients only display.
 */
export class CompareService {
  constructor(
    private deps: {
      data: PriceDataService;
      stores: StoreRepository;
      distance: DistanceProvider;
      config: CompareConfig;
      now?: () => Date;
      log?: Logger;
      /** store sync state (null/undefined = the store list is static and always ready) */
      storeStatus?: () => { ready: boolean; geocoding: { done: number; total: number } | null };
      /** ask the store sync to locate these (city-level) stores' street addresses first */
      prioritizeStores?: (storeIds: string[]) => void;
    },
  ) {}

  async compare(req: CompareRequest): Promise<CompareResponse> {
    const { data, config } = this.deps;
    const now = (this.deps.now ?? (() => new Date()))();
    // bounds the time spent waiting for the price source; what is not priced by then is reported as pending
    const budget = new Budget(config.COMPARE_BUDGET_MS);
    const complete0 = { partial: false, pending: [] as string[] };
    const meta = {
      generatedAt: now.toISOString(),
      currency: 'ILS' as const,
      vatIncluded: true as const,
      provider: data.provider.name,
      promotionsIncluded: !isBasketProvider(data.provider),
      approximateLocations: false,
      storesLoading: false,
      locationsRefining: false,
      candidateStores: 0,
      evaluatedStores: 0,
      noStoresInRange: false,
      staleAfterHours: config.STALE_AFTER_HOURS,
      failedChains: [] as Array<{ chainId: string; reason: string }>,
      unknownProductIds: [] as string[],
      notFoundNearby: [] as Array<{ productId: string; nameHe: string }>,
      fullBasket: { candidateStores: 0, checkedStores: 0, completeStores: 0, excludedIncomplete: 0, blockers: [] as Array<{ productId: string; nameHe: string; missingInStores: number; checkedStores: number }> },
      coverage: { totalStores: 0, nearestStoreKm: null as number | null, nearestStoreCity: null as string | null, cities: [] as string[] },
      unlocatedStores: { requested: req.preferences.includeUnlocated, candidates: 0, checked: 0, complete: 0 },
      // the user's choice (range-checked by the route) or the configured default; 0 = off
      borrowedPriceRatio: req.preferences.borrowedPriceRatio ?? config.PRICEIL_MAX_BORROWED_PRICE_RATIO,
      sourceCalls: { compare: 0, totals: 0, productDetails: 0, networkRequests: 0 },
    };

    // 1. candidate stores (SQLite) + optional routed distance. City-level stores get no distance advantage from their placeholder position.
    // basket sources need no per-store API call to be a candidate, so the geo cap can be generous there
    const candidateCap = isBasketProvider(data.provider) ? Math.max(config.MAX_CANDIDATE_STORES, 1000) : config.MAX_CANDIDATE_STORES;
    const near = await this.deps.stores.near(req.location.lat, req.location.lng, req.radiusKm, candidateCap, { cityLevelMinKm: config.CITY_LEVEL_MIN_DISTANCE_KM });
    const candidates = await this.deps.distance.refine(req.location, near);
    meta.candidateStores = meta.fullBasket.candidateStores = candidates.length;
    const st = this.deps.storeStatus?.();
    meta.storesLoading = !!st && !st.ready;
    meta.locationsRefining = !!st?.geocoding;
    this.deps.prioritizeStores?.(candidates.filter((c) => c.locationPrecision === 'city').map((c) => c.id));
    // while the first store sync is still running an empty answer means "not ready yet", not "no stores around you"
    if (!candidates.length) {
      const coverage = await this.deps.stores.coverage(req.location.lat, req.location.lng);
      this.deps.log?.info?.(
        { radiusKm: req.radiusKm, provider: data.provider.name, storesLoading: meta.storesLoading, totalStores: coverage.totalStores, nearestStoreKm: coverage.nearestStoreKm, nearestStoreCity: coverage.nearestStoreCity },
        `compare: no stores within ${req.radiusKm} km (provider ${data.provider.name}, ${coverage.totalStores} stores known, nearest ${coverage.nearestStoreKm ?? 'none'} km)`,
      );
      return { options: [], unlocatedOptions: [], meta: { ...meta, noStoresInRange: !meta.storesLoading, coverage }, ...complete0 };
    }

    // 2. basket (merge duplicate lines) + canonical products; saved baskets reference stable ids, merged ids are redirected here
    const canon = await data.registry.canonicalize(req.items.map((i) => i.productId));
    const qtyById = new Map<string, number>();
    for (const it of req.items) {
      const id = canon.get(it.productId);
      if (!id) {
        if (!meta.unknownProductIds.includes(it.productId)) meta.unknownProductIds.push(it.productId);
        continue;
      }
      qtyById.set(id, (qtyById.get(id) ?? 0) + it.qty);
    }
    const products = await data.registry.getProducts([...qtyById.keys()]);
    const known = new Map(products.map((p) => [p.id, p]));
    const basket: BasketLine[] = [...qtyById].filter(([id]) => known.has(id)).map(([id, qty]) => ({ product: toEngine(known.get(id)!), qty }));
    if (!basket.length) return { options: [], unlocatedOptions: [], meta, ...complete0 };

    // stores with no known location: only on request, only of chains that have a branch in range, at most MAX_UNLOCATED_STORES priced
    let unlocated: StoreInfo[] = [];
    if (req.preferences.includeUnlocated && config.MAX_UNLOCATED_STORES > 0) {
      const all = await this.deps.stores.unlocatedOfChains([...new Set(candidates.map((c) => c.chainId))], 1000);
      meta.unlocatedStores.candidates = all.length;
      unlocated = all; // the basket path picks the most promising MAX_UNLOCATED_STORES itself (it knows the nationwide compare rows)
    }
    const basketIds = basket.map((b) => b.product.id);

    // 3. prices
    const basketSource = isBasketProvider(data.provider) ? data.provider : null;
    const collected = basketSource
      ? await this.collectViaBasketApi(basketSource, basket, candidates, now, meta.borrowedPriceRatio, budget, unlocated)
      : await this.collectPerChain(basket, [...candidates, ...unlocated.slice(0, config.MAX_UNLOCATED_STORES)], meta.failedChains, budget);
    meta.sourceCalls = collected.calls;
    const progress = { partial: collected.partial, pending: collected.pending };
    if (collected.partial)
      this.deps.log?.warn(
        { budgetMs: config.COMPARE_BUDGET_MS, budgetRanOut: budget.expired(), pricedStores: collected.checked.length, pendingStores: collected.pending.length },
        budget.expired()
          ? 'compare time budget ran out; answering with the stores priced so far'
          : 'compare answered early with partial results; pending stores are retried in the background',
      );
    // everything below about "the stores around you" (not found nearby, full-basket counts, blockers) is about LOCATED stores only
    const checkedUnlocated = collected.checked.filter((c) => c.store.locationPrecision === 'unknown');
    const checkedLocated = collected.checked.filter((c) => c.store.locationPrecision !== 'unknown');
    meta.unlocatedStores.checked = checkedUnlocated.length;

    // 4. items no candidate store carries are left out of the comparison (and reported); the rest must ALL be present
    const notFound = new Set(collected.notFound);
    // with partial results an item may still turn up at a store that has not answered: never call it "not found nearby" then
    if (!basketSource && checkedLocated.length && !collected.partial)
      for (const b of basket) if (!checkedLocated.some((c) => c.quotes.has(b.product.id))) notFound.add(b.product.id);
    for (const b of basket) if (notFound.has(b.product.id)) meta.notFoundNearby.push({ productId: b.product.id, nameHe: b.product.nameHe });
    const effective = basket.filter((b) => !notFound.has(b.product.id));
    if (!effective.length) return { options: [], unlocatedOptions: [], meta, ...progress };

    const isFull = (c: CheckedStore) => missingProducts(effective, c.quotes).length === 0;
    const complete = checkedLocated.filter(isFull);
    const completeUnlocated = checkedUnlocated.filter(isFull);
    meta.unlocatedStores.complete = completeUnlocated.length;
    meta.fullBasket.checkedStores = checkedLocated.length;
    meta.fullBasket.completeStores = complete.length;
    meta.fullBasket.excludedIncomplete = checkedLocated.length - complete.length;
    for (const b of effective) {
      const missingIn = checkedLocated.filter((c) => !c.quotes.has(b.product.id)).length;
      if (missingIn > 0) meta.fullBasket.blockers.push({ productId: b.product.id, nameHe: b.product.nameHe, missingInStores: missingIn, checkedStores: checkedLocated.length });
    }
    meta.fullBasket.blockers.sort((a, b) => b.missingInStores - a.missingInStores);

    // 5. evaluate every full-basket store (pure engine) and rank
    const scoring = scoringFromConfig(config);
    const options = [];
    const evalStart = performance.now();
    let remaining = complete.length + completeUnlocated.length;
    for (const c of [...complete, ...completeUnlocated]) {
      // per-store promo time = fair share of what is left of the whole-request budget (capped)
      const left = config.PROMO_TOTAL_MILLIS - (performance.now() - evalStart);
      const maxMillis = Math.max(25, Math.min(config.PROMO_MAX_MILLIS, left / Math.max(1, remaining--)));
      const opt = evaluateStore({
        store: c.store,
        basket: effective,
        quotes: c.quotes,
        promos: collected.promos.get(c.store.id) ?? [],
        userClubs: new Set(req.preferences.clubs),
        userDistanceWeight: req.preferences.distanceWeight,
        now,
        scoring,
        staleAfterHours: config.STALE_AFTER_HOURS,
        promo: { minPurchaseBasis: config.MIN_PURCHASE_BASIS, maxStates: config.PROMO_MAX_STATES, maxMillis },
      });
      if (!opt.optimal) {
        // search bound hit: totals are valid, but the promo assignment may be sub-optimal
        this.deps.log?.warn({ storeId: c.store.id, chainId: c.store.chainId, basketLines: effective.length, promos: (collected.promos.get(c.store.id) ?? []).length }, 'promo optimiser bound hit; option marked optimal=false');
      }
      options.push(opt);
    }
    const located = options.filter((o) => !isUnlocated(o)) as CompareOption[];
    const unlocatedOpts = options.filter(isUnlocated);
    meta.evaluatedStores = located.length;
    meta.approximateLocations = complete.some((c) => c.store.locationPrecision === 'city');
    this.deps.log?.info?.(
      {
        productIds: basketIds,
        candidateStores: candidates.length,
        checkedStores: collected.checked.length,
        fullBasketStores: complete.length,
        excludedIncomplete: meta.fullBasket.excludedIncomplete,
        notFoundNearby: meta.notFoundNearby.map((n) => n.productId),
        sourceCalls: collected.calls,
        failedChains: meta.failedChains.map((f) => f.chainId),
      },
      `compare: ${basketIds.length} products, ${complete.length} of ${collected.checked.length} checked stores carry the whole basket`,
    );
    const ranked = rankOptions(located, req.topN);
    return { options: ranked, unlocatedOptions: rankUnlocated(unlocatedOpts, ranked[0]), meta, ...progress };
  }

  /** per-chain feeds (mock): one fetch per chain, a failing chain is dropped, not fatal */
  private async collectPerChain(basket: BasketLine[], candidates: StoreInfo[], failed: Array<{ chainId: string; reason: string }>, budget: Budget): Promise<Collected> {
    const { data } = this.deps;
    const ids = basket.map((b) => b.product.id);
    const quotesByStore = new Map<string, Map<string, PriceQuote>>();
    const promos = new Map<string, Promo[]>();
    const ok: StoreInfo[] = [];
    const pending: string[] = [];
    const byChain = new Map<string, StoreInfo[]>();
    for (const s of candidates) (byChain.get(s.chainId) ?? byChain.set(s.chainId, []).get(s.chainId)!).push(s);
    await Promise.all(
      [...byChain].map(async ([chainId, stores]) => {
        const storeIds = stores.map((s) => s.id);
        try {
          const r = await budget.race(Promise.all([data.getPrices(chainId, storeIds, ids), data.getPromotions(chainId, storeIds, ids)]));
          if (!r.done) {
            pending.push(...storeIds);
            return;
          }
          const [quotes, chainPromos] = r.value;
          for (const q of quotes) (quotesByStore.get(q.storeId) ?? quotesByStore.set(q.storeId, new Map()).get(q.storeId)!).set(q.productId, q);
          for (const { storeId, promo } of chainPromos) (promos.get(storeId) ?? promos.set(storeId, []).get(storeId)!).push(promo);
          ok.push(...stores);
        } catch (e) {
          const reason = e instanceof Error ? e.message : String(e);
          this.deps.log?.warn({ chainId, err: reason }, 'chain failed during comparison');
          failed.push({ chainId, reason });
        }
      }),
    );
    return {
      checked: ok.map((store) => ({ store, quotes: quotesByStore.get(store.id) ?? new Map() })),
      notFound: new Set(),
      promos,
      calls: { compare: 0, totals: 0, productDetails: 0, networkRequests: 0 },
      partial: pending.length > 0,
      pending,
    };
  }

  /**
   * PriceIL flow: only stores that carry the WHOLE basket are wanted, and /basket/total (the per-store breakdown) is the only call
   * that tells for sure, so:
   *  1. ONE POST /basket/compare for the basket (nationwide totals; each row lists the items that store lacks by exact barcode)
   *  2. keep the stores inside the user's radius; stores whose compare row lists no missing item come first, cheapest-looking first
   *  3. request breakdowns in batches until PRICEIL_TOP_CANDIDATES full-basket stores are found, the candidates run out, or
   *     PRICEIL_MAX_TOTAL_CALLS breakdowns were requested. Compare only counts exact barcodes while the breakdown also finds items
   *     by name / chain, so stores with a compare-missing item are tried afterwards (PRICEIL_TRUST_COMPARE_MISSING=true skips them).
   *  4. an item that is missing in every in-range compare row AND in every breakdown fetched is "not found nearby" and is dropped
   *  5. for the full-basket stores, name-matched items' pack sizes are looked up (GET /products/:barcode) to compare by unit price
   * Weighted items: PriceIL prices them per 100 g, the engine works per kg, so the price is multiplied by 10.
   */
  private async collectViaBasketApi(source: BasketPriceProvider, basket: BasketLine[], candidates: LocatedStoreInfo[], now: Date, borrowedRatio: number, budget: Budget, unlocated: StoreInfo[] = []): Promise<Collected> {
    const { data, config } = this.deps;
    const log = this.deps.log;
    const requestsBefore = source.requestCount?.() ?? 0;
    const calls = { compare: 0, totals: 0, productDetails: 0, networkRequests: 0 };
    const pending: string[] = [];
    let timedOut = false;
    /** some store has not given its final answer yet: the budget ran out, or its first attempt failed and it is retried in the background */
    const outstanding = () => timedOut || pending.length > 0;
    const finish = (c: Omit<Collected, 'calls' | 'partial' | 'pending'>): Collected => ({
      ...c,
      calls: { ...calls, networkRequests: (source.requestCount?.() ?? 0) - requestsBefore },
      partial: outstanding(),
      pending,
    });
    /**
     * A store breakdown within the budget. undefined = the store is pending: the budget ran out first, or its first attempt failed and
     * the source is retrying it in the background (the comparison answers without waiting for those retries; the next one gets the
     * result from the cache, or skips the store if every retry failed). Other errors are thrown: the store is skipped.
     */
    const breakdown = async (s: StoreInfo, refsToPrice: BasketRef[]) => {
      try {
        const r = await budget.race(source.basketTotal(s.id, refsToPrice));
        if (r.done) return r.value;
        timedOut = true;
      } catch (e) {
        if (!(e as { retrying?: boolean })?.retrying) throw e;
        log?.info?.({ storeId: s.id }, 'basket total failed once; retried in the background, store pending');
      }
      pending.push(s.id);
      return undefined;
    };

    const ids = basket.map((b) => b.product.id);
    const codes = await data.registry.codesFor(source.name, ids);

    // reference per product: its PriceIL group when it has one, else its barcode
    const refs: BasketRef[] = [];
    const productByRef = new Map<string, string>(); // 'group:42' | barcode -> product id
    for (const id of ids) {
      const list = codes.get(id) ?? [];
      const g = list.find((c) => c.startsWith('g:'));
      const bc = list.find((c) => c.startsWith('b:'));
      if (g) {
        const gid = Number(g.slice(2));
        refs.push({ kind: 'group', id: gid });
        productByRef.set(`group:${gid}`, id);
      } else if (bc) {
        refs.push({ kind: 'barcode', code: bc.slice(2) });
        productByRef.set(bc.slice(2), id);
      } else log?.warn({ productId: id }, 'product has no PriceIL reference; it cannot be found in any store');
    }
    const refIds = new Set(productByRef.values());
    const unreferenced = ids.filter((id) => !refIds.has(id));
    if (!refs.length) return finish({ checked: [], notFound: new Set(ids), promos: new Map() });

    calls.compare = 1;
    const compared = await budget.race(source.compareBasket(refs));
    if (!compared.done) {
      // not even the nationwide comparison arrived in time: nothing is known yet (and nothing may be called "not found")
      timedOut = true;
      return finish({ checked: [], notFound: new Set(unreferenced), promos: new Map() });
    }
    const rows = compared.value;
    const byId = new Map(candidates.map((s) => [s.id, s]));
    const inRange = rows.filter((r) => byId.has(r.storeId));
    const compareMissing = (r: { missing: string[] }) => new Set(r.missing.map((m) => productByRef.get(m)).filter((x): x is string => !!x));

    // nobody in range sells any of it / an item is missing in every in-range compare row: possibly not available nearby (confirmed below)
    // (compare only counts EXACT barcodes: an item can be missing in every compare row and still be on the shelf under another barcode, which only
    //  the per-store breakdown sees. So "not found nearby" is never decided from compare alone.)
    const maybeNotFound = new Set(ids.filter((id) => !refIds.has(id) || inRange.every((r) => compareMissing(r).has(id))));
    const notFound = new Set<string>(unreferenced);

    type Candidate = { s: LocatedStoreInfo; missing: number; cost: number };
    const listedCandidates: Candidate[] = inRange
      .map((r) => {
        const s = byId.get(r.storeId)!;
        const missing = [...compareMissing(r)].filter((id) => !maybeNotFound.has(id)).length;
        return { s, missing, cost: r.total + s.distanceKm * config.CIRCUITY_FACTOR * config.TRIP_MULTIPLIER * config.COST_PER_KM };
      })
      .filter((x) => !(config.PRICEIL_TRUST_COMPARE_MISSING && x.missing > 0));
    const skippedKnownIncomplete = inRange.length - listedCandidates.length;
    // stores in range that compare knows nothing about (it returns only stores that carry an item by EXACT barcode) are still candidates:
    // whole chains are absent from compare because their shelves carry other barcodes of the same product (live, Nov 2026: Rami Levy,
    // Osher Ad, Carrefour, Victory, Yochananof for bread / Coca-Cola / milk), yet their per-store breakdown prices them by name
    const listed = new Set(inRange.map((r) => r.storeId));
    const unlisted: Candidate[] = candidates.filter((s) => !listed.has(s.id)).map((s) => ({ s, missing: ids.length, cost: Infinity }));
    const queue = chainDiverseOrder(onePerBranch([...listedCandidates, ...unlisted]));
    // every chain in range gets its best branch priced before any chain gets a second one: otherwise the stores compare lists (a few
    // chains) fill the PRICEIL_TOP_CANDIDATES slots and the chains compare cannot see are never priced, i.e. never recommended
    const chainsInRange = new Set(queue.map((c) => c.s.chainId));
    const triedChains = new Set<string>();

    const fetched = new Map<string, { store: StoreInfo; found: Map<string, BasketTotalItem> }>();
    const isComplete = (f: Map<string, BasketTotalItem>) => ids.every((id) => notFound.has(id) || f.has(id));
    const completeCount = () => [...fetched.values()].filter((f) => isComplete(f.found)).length;
    const untriedChains = () => [...chainsInRange].filter((c) => !triedChains.has(c)).length;
    while (!timedOut && !budget.expired() && queue.length && calls.totals < config.PRICEIL_MAX_TOTAL_CALLS && (completeCount() < config.PRICEIL_TOP_CANDIDATES || untriedChains() > 0)) {
      const take = Math.min(Math.max(1, config.PRICEIL_TOP_CANDIDATES - completeCount(), untriedChains()), config.PRICEIL_MAX_TOTAL_CALLS - calls.totals, queue.length);
      const batch = queue.splice(0, take);
      for (const b of batch) triedChains.add(b.s.chainId);
      calls.totals += batch.length;
      await Promise.all(
        batch.map(async ({ s }) => {
          try {
            const t = await breakdown(s, refs);
            if (!t) return;
            fetched.set(s.id, { store: s, found: await this.foundItems(source, t.items, t.missing, productByRef, basket) });
          } catch (e) {
            log?.warn({ storeId: s.id, err: e instanceof Error ? e.message : String(e) }, 'basket total failed for store; store skipped');
          }
        }),
      );
      // confirm "not found nearby": missing in every in-range compare row and in every breakdown fetched so far
      if (fetched.size)
        for (const id of maybeNotFound) {
          if ([...fetched.values()].every((f) => !f.found.has(id))) notFound.add(id);
          else notFound.delete(id);
        }
    }
    // do not claim "not found" when nothing could be checked; stores still outstanding are not a failure (the answer is partial)
    if (!fetched.size && calls.totals > 0 && !outstanding()) throw new ProviderUnavailableError('the price source did not answer any basket breakdown');
    // an item missing at every store that answered may still be at a store that has not: keep it in the comparison
    if (outstanding()) for (const id of maybeNotFound) if (refIds.has(id)) notFound.delete(id);
    const locatedFetched = [...fetched.values()];
    // stores with no known location (asked for by the user): priced AFTER the search above, with their own small call budget, so they
    // never take a breakdown slot from a store whose distance is known; they do not decide "not found nearby"
    // which ones: those the nationwide compare (already fetched, no extra call) lists with the fewest missing items and the lowest
    // total first, then the rest; at most MAX_UNLOCATED_STORES
    const rowById = new Map(rows.map((r) => [r.storeId, r]));
    const toPrice = [...unlocated]
      .sort((a, b) => {
        const ra = rowById.get(a.id), rb = rowById.get(b.id);
        if (!!ra !== !!rb) return ra ? -1 : 1;
        if (ra && rb) return compareMissing(ra).size - compareMissing(rb).size || ra.total - rb.total || a.id.localeCompare(b.id);
        return a.id.localeCompare(b.id);
      })
      .slice(0, config.MAX_UNLOCATED_STORES);
    if (toPrice.length && !budget.expired()) {
      calls.totals += toPrice.length;
      await Promise.all(
        toPrice.map(async (s) => {
          try {
            const t = await breakdown(s, refs);
            if (!t) return;
            fetched.set(s.id, { store: s, found: await this.foundItems(source, t.items, t.missing, productByRef, basket) });
          } catch (e) {
            log?.warn({ storeId: s.id, err: e instanceof Error ? e.message : String(e) }, 'basket total failed for a store with unknown location; store skipped');
          }
        }),
      );
    }
    const implausible = dropImplausibleBorrowed([...fetched.values()].map((f) => f.found), borrowedRatio);
    if (implausible) {
      log?.info?.({ implausibleBorrowed: implausible }, `${implausible} borrowed prices far above what the stores charge were treated as missing`);
      if (!outstanding()) for (const id of maybeNotFound) if (locatedFetched.every((f) => !f.found.has(id))) notFound.add(id);
    }
    log?.info?.(
      { nationwideStores: rows.length, inRange: inRange.length, unlistedCandidates: unlisted.length, skippedKnownIncomplete, chainsInRange: chainsInRange.size, chainsPriced: triedChains.size, breakdownsRequested: calls.totals, fullBasket: completeCount() },
      `basket compare: ${rows.length} stores nationwide, ${inRange.length} in range, ${calls.totals} breakdowns requested, ${completeCount()} carry the whole basket`,
    );

    // pack sizes of name-matched items (only for stores that will be ranked), looked up once per barcode
    const complete = [...fetched.values()].filter((f) => isComplete(f.found));
    const sizeByBarcode = new Map<string, Size | null>();
    // name-matched items: those whose requested size is known first (the size can change their price), then the others (display only)
    const wantedList: Array<{ code: string; priceRelevant: boolean }> = [];
    for (const f of complete)
      for (const [pid, it] of f.found)
        if (it.fallback === 'name') wantedList.push({ code: it.itemCode, priceRelevant: !!basket.find((b) => b.product.id === pid)?.product.size });
    // only lookups that can change a price: when the requested product has no known size nothing is normalized, and the matched item's
    // size shown to the user falls back to its name. On the free tier (20 requests/min) display-only lookups doubled a cold compare.
    const wanted = new Set(wantedList.filter((w) => w.priceRelevant).map((w) => w.code));
    // within the budget only: without a lookup the matched item's size is read from its name
    await Promise.all(
      [...wanted].slice(0, budget.expired() ? 0 : config.PRICEIL_MAX_DETAIL_CALLS).map(async (code) => {
        calls.productDetails++;
        try {
          const r = await budget.race(source.productDetails(code));
          if (r.done) sizeByBarcode.set(code, r.value?.size ?? null);
        } catch (e) {
          log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'product details lookup failed; the pack size is taken from the name');
        }
      }),
    );

    const checked: CheckedStore[] = [...fetched.values()].map((f) => {
      const quotes = new Map<string, PriceQuote>();
      for (const [pid, it] of f.found) {
        const weighted = basket.find((b) => b.product.id === pid)!.product.isWeighted;
        let price = weighted ? r2(it.price * 10) : it.price;
        let match: PriceQuote['match'];
        if (it.fallback === 'name') {
          // matched by name: show what the store actually sells and, when its pack size differs from the requested one,
          // compare by unit price (price of the requested amount at the matched item's unit price)
          const requested = basket.find((b) => b.product.id === pid)!.product.size;
          const matchedSize = weighted ? null : (sizeByBarcode.get(it.itemCode) ?? parseSize(it.name));
          const cmp = weighted ? { status: 'unknown' as const, factor: 1 } : compareSizes(requested, matchedSize);
          if (cmp.status === 'different') price = r2(price * cmp.factor);
          match = { name: cleanName(it.name), size: matchedSize, requestedSize: requested, sizeStatus: cmp.status, listedPrice: weighted ? r2(it.price * 10) : it.price };
        }
        quotes.set(pid, { storeId: f.store.id, productId: pid, price, priceUpdatedAt: now, source: it.fallback ?? 'exact', match });
      }
      return { store: f.store, quotes };
    });
    return finish({ checked, notFound, promos: new Map() });
  }

  /**
   * Which basket products a store's breakdown actually has (the rest are missing there). Items matched by name carry another barcode,
   * so they are paired with the remaining basket products by name, or by elimination.
   * A "chain" fallback (price borrowed from another branch) counts as found only when CHAIN_FALLBACK_COUNTS_AS_FOUND is on and at most
   * PRICEIL_MAX_BORROWED_SHARE of the basket is borrowed.
   */
  private async foundItems(source: BasketPriceProvider, items: BasketTotalItem[], missing: string[], productByRef: Map<string, string>, basket: BasketLine[]) {
    const { data, config } = this.deps;
    const ids = basket.map((b) => b.product.id);
    const nameKey = new Map(basket.map((b) => [cleanSearch(cleanName(b.product.nameHe)), b.product.id] as const));
    const byCode = await data.registry.productIdsFor(source.name, items.map((i) => barcodeCode(i.itemCode)));
    const missingIds = new Set(missing.map((m) => productByRef.get(m)).filter((x): x is string => !!x));
    const matched = new Map<string, BasketTotalItem>();
    const unmapped: BasketTotalItem[] = [];
    for (const it of items) {
      const pid = byCode.get(barcodeCode(it.itemCode));
      if (pid && ids.includes(pid) && !matched.has(pid)) matched.set(pid, it);
      else unmapped.push(it);
    }
    const open = ids.filter((id) => !matched.has(id) && !missingIds.has(id));
    for (const it of [...unmapped]) {
      const byName = nameKey.get(cleanSearch(cleanName(it.name)));
      const pid = byName && open.includes(byName) ? byName : open.length === 1 && unmapped.length === 1 ? open[0] : undefined;
      if (!pid) continue;
      matched.set(pid, it);
      open.splice(open.indexOf(pid), 1);
      unmapped.splice(unmapped.indexOf(it), 1);
    }
    if (unmapped.length) this.deps.log?.warn({ unmappedItems: unmapped.length }, 'basket total items could not be matched to basket products; treated as missing');
    const borrowed = [...matched.values()].filter((it) => it.fallback === 'chain').length;
    // borrowed prices fill a gap; a store whose basket is mostly borrowed has not been shown to carry it
    const tooMuchBorrowed = borrowed > config.PRICEIL_MAX_BORROWED_SHARE * ids.length;
    if (!config.CHAIN_FALLBACK_COUNTS_AS_FOUND || tooMuchBorrowed) for (const [pid, it] of matched) if (it.fallback === 'chain') matched.delete(pid);
    return matched;
  }
}

/**
 * Breakdown order for basket-API candidates: round-robin over chains. Round 1 holds each chain's best branch, round 2 each chain's
 * second best, and so on. Within a chain, branches that compare says carry the most items come first, then the cheapest-looking
 * (estimated total + travel), then the nearest; branches compare does not list come after the listed ones of their chain, nearest first.
 * Rounds are ordered the same way, so the most promising chains are asked first.
 */
export function chainDiverseOrder<T extends { s: { id: string; chainId: string; distanceKm: number }; missing: number; cost: number }>(cands: T[]): T[] {
  const better = (a: T, b: T) => a.missing - b.missing || a.cost - b.cost || a.s.distanceKm - b.s.distanceKm || a.s.id.localeCompare(b.s.id);
  const byChain = new Map<string, T[]>();
  for (const c of cands) (byChain.get(c.s.chainId) ?? byChain.set(c.s.chainId, []).get(c.s.chainId)!).push(c);
  for (const list of byChain.values()) list.sort(better);
  const out: T[] = [];
  for (let round = 0; ; round++) {
    const layer = [...byChain.values()].flatMap((l) => (l[round] ? [l[round]] : []));
    if (!layer.length) return out;
    out.push(...layer.sort(better));
  }
}

/**
 * a physical branch: chain + branch name + city, spelling-insensitive. The feed lists many branches twice under two store ids, and the
 * copies do not always agree on the address ("BE אריאל" once with "הבנאי 3" and once with no address at all), while a branch name is
 * unique within a chain and town.
 */
export const branchKey = (s: { chainId: string; name: string; city: string }) => `${s.chainId}|${cleanSearch(s.name)}|${cleanSearch(s.city)}`;

/**
 * One candidate per physical branch. PriceIL lists 96 branches twice (every Carrefour branch, Shufersal "יוניברס" under two
 * sub-chains...): both copies would be asked for a breakdown and could fill two of the result slots with the same shop. The copy
 * compare lists (it has prices for the basket) wins, then the cheaper-looking one, then the lower id; often only the OLDER record
 * carries prices, so the newest record is not simply kept.
 */
export function onePerBranch<T extends { s: { id: string; chainId: string; name: string; city: string }; missing: number; cost: number }>(cands: T[]): T[] {
  const best = new Map<string, T>();
  for (const c of cands) {
    const k = branchKey(c.s);
    const cur = best.get(k);
    if (!cur || c.missing < cur.missing || (c.missing === cur.missing && (c.cost < cur.cost || (c.cost === cur.cost && c.s.id < cur.s.id)))) best.set(k, c);
  }
  return cands.filter((c) => best.get(branchKey(c.s)) === c);
}
