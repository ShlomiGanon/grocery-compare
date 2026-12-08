import type { ChainClub, CompareOption, CompareRequest, CompareResponse, Product } from '@grocery/shared';
import type { PriceDataService } from '../cache/price-data';
import { cleanSearch } from '../catalog/registry';
import type { Env } from '../config/env';
import { evaluateStore, isUnlocated, missingProducts, priceStore, type EvaluatedOption, type EvaluateInput, type LocatedStoreInfo, type StoreInfo, type StorePricing } from '../engine/evaluate';
import { rankOptions, rankUnlocated, storesToDetail, type Rankable } from '../engine/rank';
import { scoreStore } from '../engine/scoring';
import type { BasketLine, EngineProduct, PriceQuote, Promo, ScoringConfig } from '../engine/types';
import { compareSizes, parseSize, type Size } from '../providers/normalize/size';
import { isBasketProvider, type BasketPriceProvider } from '../providers/price-provider';
import { URGENCY, userUrgency, type Urgency } from '../providers/priceil/client';
import { cleanName } from '../providers/priceil/priceil-provider';
import type { PriceFetcher, SourceProduct } from '../prices/fetcher';
import type { CachedPrice, FetchJob, PriceCacheRepository } from '../prices/price-cache';
import type { DistanceProvider, StoreRepository } from '../repos/stores';
import { Budget } from './budget';
import { applyClubPricing } from '../engine/clubs';
import type { ClubCatalog } from '../clubs/catalog';
import { PRICEIL_CHAIN } from '../providers/priceil/priceil-provider';
import type { PromotionRepository, StorePromotions } from '../transparency/repo';
import { toEnginePromos } from '../transparency/promos';
import { barcodeVariants, type FilePriceSource } from '../prices/files/compare-source';
import type { PackSizeRepository } from '../prices/pack-sizes';
import type { AreaSnapshots } from './snapshots';
import { areaKey } from '../index/snapshot';
import { CHAIN_IDS } from '../transparency/adapters';

/** promotions from the chains' transparency files (Phase 10): read from the local database, never fetched during a comparison */
export interface PromotionSource {
  repo: Pick<PromotionRepository, 'forStores'>;
  /** promotions from an older file are not applied */
  maxAgeHours: number;
  /** chains whose files are read */
  chains: ReadonlySet<string>;
  /** the chain's last run failed as a whole: regular prices only until a run succeeds */
  chainFailed(chainId: string): boolean;
}
type PromoData = CompareOption['promoData'];
/** where a store's regular prices came from (design note section 7): its chain's files, or PriceIL; with the file's publish time */
type StorePriceSource = { source: 'files' | 'priceil'; publishedAt: string | null };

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
  | 'MAX_UNLOCATED_STORES' | 'COMPARE_BUDGET_MS' | 'PRICE_CACHE_TTL_HOURS' | 'PRICEIL_BATCH_SIZE' | 'REFRESH_STORES_PER_AREA' | 'SHOW_PARTIAL_STORES'
  | 'FAST_ENGINE' | 'FAST_ENGINE_DEADLINE_MS' | 'FAST_ENGINE_STORES' | 'FAST_ENGINE_CHAINS' | 'FAST_ENGINE_SHADOW_RATE'
>;

/** the chain ids FAST_ENGINE_CHAINS names (keys of the four file chains or chain ids), or null for every chain */
export function fastEngineChains(value: string): Set<string> | null {
  const tokens = value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!tokens.length || tokens.includes('all')) return null;
  return new Set(tokens.map((t) => (t in CHAIN_IDS ? CHAIN_IDS[t as keyof typeof CHAIN_IDS] : t)));
}

/** how the fast path gathers (Phase 11 Layer 3, D-47) */
interface FastGather {
  /** the chains whose stores are answered from local data only (null: every chain); other chains' stores go the classic way */
  chains?: ReadonlySet<string> | null;
  /** stores considered (default FAST_ENGINE_STORES); the shadow run uses the classic path's set */
  storeLimit?: number;
  /** no side effects: no compare log, no fetch queued, no background lookups (the shadow run) */
  quiet?: boolean;
}

type CompareMetaDraft = CompareResponse['meta'];

/**
 * Borrowed prices ("chain" fallback: taken from another branch, possibly another pack) that are implausible next to what the stores
 * themselves charge: more than `ratio` times the median of the stores' own prices (fallback null or "name") for the same product,
 * when at least 2 such prices exist. They are removed, so that line counts as missing at that store. Returns how many were removed.
 */
export function dropImplausibleBorrowed(founds: Array<Map<string, { price: number; fallback: string | null }>>, ratio: number): number {
  if (!(ratio > 0)) return 0;
  const own = new Map<string, number[]>();
  for (const f of founds) for (const [pid, it] of f) if (it.fallback !== 'chain') (own.get(pid) ?? own.set(pid, []).get(pid)!).push(it.price);
  // each product's median once (it was sorted again for every borrowed price: ~10 ms a comparison at 300 stores)
  const medians = new Map<string, number>();
  const medianOf = (pid: string, ref: number[]) => {
    let m = medians.get(pid);
    if (m === undefined) {
      const sorted = [...ref].sort((a, b) => a - b);
      m = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
      medians.set(pid, m);
    }
    return m;
  };
  let dropped = 0;
  for (const f of founds)
    for (const [pid, it] of f) {
      const ref = own.get(pid);
      if (it.fallback !== 'chain' || !ref || ref.length < 2) continue;
      const median = medianOf(pid, ref);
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
  /** the store's promotion data state (default: none) */
  promoData?: (store: StoreInfo) => PromoData;
  /** how many of the stores in range the comparison considered (basket sources: a bounded area, see areaStores) */
  considered?: number;
  /** the store's price source (basket sources; default: none, as for demo data) */
  priceSource?: (store: StoreInfo) => StorePriceSource;
  /** fast path: the age of the area snapshot that answered without any database read, else null */
  snapshotAgeMs?: number | null;
}

/**
 * Orchestrates one comparison: geo candidates → prices → pure engine per store → rank in the requested mode. The user buys at ONE
 * store, so stores that carry the whole basket always come first; stores with missing items follow as a separate group
 * (SHOW_PARTIAL_STORES), priced on the items they carry and never compared as full baskets. ALL business logic lives here / in
 * ../engine; clients only display.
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
      /** price cache + fetcher (basket price sources) */
      prices?: { cache: PriceCacheRepository; fetcher: PriceFetcher };
      /** which chains have loyalty-club data */
      clubs?: ClubCatalog;
      /** chain promotions from the transparency files (basket price sources) */
      promotions?: PromotionSource;
      /** regular prices from the chains' own files, per store (Phase 11 Layer 1; only when PRICE_FILES_MODE=on) */
      files?: FilePriceSource;
      /** pack sizes known locally (Phase 11 Layer 3, D-45): read before any product-details lookup, and kept after one */
      packSizes?: PackSizeRepository;
      /** the fast path's area snapshots (Phase 11 Layer 3, D-46); without them it reads the database every time */
      snapshots?: AreaSnapshots;
      /** the shadow sample's draw (tests); default Math.random */
      random?: () => number;
    },
  ) {}

  /** fast-path answers and fallbacks to the classic path since start (Phase 11 Layer 3) */
  readonly fastStats = { fast: 0, fallbacks: 0, lastFallbackReason: null as string | null };
  /**
   * FAST_ENGINE=shadow (D-47): comparisons sampled; of them, answers equal to the classic one, different, skipped (an answer was
   * partial, prices changed in between, or a shadow run was already going) and failed
   */
  readonly shadowStats = { sampled: 0, same: 0, differences: 0, skipped: 0, errors: 0, lastDifferenceAt: null as string | null };
  private shadowRunning: Promise<void> | null = null;
  /** read each time: the settings object is the environment's */
  private get chains() {
    return fastEngineChains(this.deps.config.FAST_ENGINE_CHAINS ?? 'all');
  }

  /** the fast path's state for /v1/health and /v1/status (null with FAST_ENGINE=off) */
  engineStatus(nowMs: number) {
    const { config, snapshots } = this.deps;
    if (config.FAST_ENGINE === 'off') return null;
    const st = snapshots?.stats(nowMs);
    return {
      engine: config.FAST_ENGINE,
      chains: this.chains ? [...this.chains].sort() : ('all' as const),
      areas: st?.areas ?? 0,
      stores: st?.stores ?? 0,
      memoryMb: st?.memoryMb ?? 0,
      capMb: st?.capMb ?? 0,
      paused: st?.paused ?? false,
      pausedSeconds: st?.pausedSeconds ?? 0,
      oldestAgeSeconds: st?.oldestAgeSeconds ?? null,
      hitRate: st?.hitRate ?? null,
      fastAnswers: this.fastStats.fast,
      fallbacks: this.fastStats.fallbacks,
      lastFallback: this.fastStats.lastFallbackReason === null ? null : this.fastStats.lastFallbackReason === 'fast path deadline passed' ? ('deadline' as const) : ('error' as const),
      shadowRate: config.FAST_ENGINE_SHADOW_RATE,
      shadowDifferences: this.shadowStats.differences,
      shadow: { ...this.shadowStats },
    };
  }

  /** the snapshot areas held, for /v1/status (opaque ids, no location) */
  snapshotAreas(nowMs: number) {
    return this.deps.config.FAST_ENGINE === 'off' ? [] : (this.deps.snapshots?.areaList(nowMs) ?? []);
  }

  /**
   * Fills the area snapshot for a basket ahead of its comparison (`POST /v1/areas/prepare`, the start-up warm-up): the same stores
   * and the same reads as the fast path, nothing else (no comparison, no compare log, no fetch queued). Returns the rows held for the
   * area afterwards, or 0 when the fast path or its snapshots are off.
   */
  async prepareArea(location: { lat: number; lng: number }, radiusKm: number, productIds: readonly string[]): Promise<number> {
    const { config, snapshots, prices } = this.deps;
    if (config.FAST_ENGINE === 'off' || !snapshots || !prices || !productIds.length || !isBasketProvider(this.deps.data.provider)) return 0;
    const now = (this.deps.now ?? (() => new Date()))();
    const near = await this.deps.stores.near(location.lat, location.lng, radiusKm, Math.max(config.MAX_CANDIDATE_STORES, 1000), { cityLevelMinKm: config.CITY_LEVEL_MIN_DISTANCE_KM });
    const inRadius = await this.deps.distance.refine(location, near);
    const stores = areaStores(inRadius, Math.max(config.FAST_ENGINE_STORES, config.REFRESH_STORES_PER_AREA));
    const canon = await this.deps.data.registry.canonicalize([...productIds]);
    const products = await this.deps.data.registry.getProducts([...new Set(canon.values())]);
    const { priced } = await prices.fetcher.sourceProducts(products.map((p) => ({ id: p.id, nameHe: p.nameHe })));
    if (!stores.length || !priced.length) return 0;
    const ids = stores.map((s) => s.id);
    snapshots.use(location, radiusKm, ids, now.getTime());
    const pricedIds = priced.map((p) => p.id);
    const known = (await snapshots.prices(ids, pricedIds, (s, p) => prices.cache.read(s, p))).prices;
    // promotions, with the barcodes a comparison asks for (each product's PriceIL aliases and the code each store's price is under)
    const P = this.deps.promotions;
    const reads = snapshots.promotionReads;
    if (P && reads) {
      const inPlay = stores.filter((s) => P.chains.has(s.chainId) && !P.chainFailed(s.chainId)).map((s) => s.id);
      const all = new Set<string>();
      for (const [, codes] of await this.deps.data.registry.codesFor(PRICEIL_CHAIN, pricedIds)) for (const c of codes) if (c.startsWith('b:')) all.add(c.slice(2));
      for (const id of inPlay) for (const row of known.get(id)?.values() ?? []) if (row.itemCode) all.add(row.itemCode);
      if (inPlay.length) snapshots.promotions(inPlay, [...all], now.toISOString(), new Date(now.getTime() - P.maxAgeHours * 3_600_000).toISOString(), reads);
    }
    const F = this.deps.files;
    if (F) {
      const filesStores = F.filesStores(stores, now);
      const gtins = new Map(products.filter((p) => p.gtin).map((p) => [p.id, p.gtin!]));
      const codes = [...new Set([...fileCodes(priced, gtins).values()].flat())];
      if (filesStores.size && codes.length) snapshots.files([...filesStores.keys()], codes, (s, b) => F.pricesAt(s, b));
    }
    return snapshots.stats().rows;
  }

  /** start-up: prepares the areas compared most over the last 7 days (at most `areas`, each with the products compared there) */
  async warmUp(areas = 10): Promise<number> {
    const { prices } = this.deps;
    if (this.deps.config.FAST_ENGINE === 'off' || !this.deps.snapshots || !prices) return 0;
    const now = (this.deps.now ?? (() => new Date()))();
    const byArea = new Map<string, { location: { lat: number; lng: number }; radiusKm: number; products: Set<string>; n: number }>();
    for (const c of await prices.cache.comparesSince(new Date(now.getTime() - 7 * 86_400_000))) {
      const key = areaKey(c.lat, c.lng, c.radiusKm);
      const a = byArea.get(key) ?? byArea.set(key, { location: { lat: c.lat, lng: c.lng }, radiusKm: c.radiusKm, products: new Set(), n: 0 }).get(key)!;
      a.n++;
      for (const id of c.productIds) if (a.products.size < 100) a.products.add(id);
    }
    let prepared = 0;
    for (const a of [...byArea.values()].sort((x, y) => y.n - x.n).slice(0, areas)) {
      await this.prepareArea(a.location, a.radiusKm, [...a.products]);
      prepared++;
    }
    return prepared;
  }

  /** `opts.onProgress` receives intermediate answers (the cached stores at once, then after every batch of fetches) for streaming */
  /**
   * `opts.onProgress` receives intermediate answers. It may return a promise that settles once the event has left the process (the
   * stream's write callback): the fast path waits for it, at most FIRST_EVENT_WAIT_MS, before pricing the rest, so the first store
   * is not held back behind the whole answer.
   */
  async compare(req: CompareRequest, opts: { onProgress?: (r: CompareResponse) => void | Promise<void> } = {}): Promise<CompareResponse> {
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
      promotionsIncluded: !isBasketProvider(data.provider) || !!this.deps.promotions,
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
      clubs: { demo: this.deps.clubs?.demo ?? false, chains: [] as ChainClub[] },
      rankingMode: req.preferences.rankingMode,
      partialStoresShown: config.SHOW_PARTIAL_STORES,
      engine: 'classic' as 'fast' | 'classic',
      snapshotAgeMs: null as number | null,
    };

    // 1. candidate stores (SQLite) + optional routed distance. City-level stores get no distance advantage from their placeholder position.
    // basket sources need no per-store API call to be a candidate, so the geo cap can be generous there
    const candidateCap = isBasketProvider(data.provider) ? Math.max(config.MAX_CANDIDATE_STORES, 1000) : config.MAX_CANDIDATE_STORES;
    const near = await this.deps.stores.near(req.location.lat, req.location.lng, req.radiusKm, candidateCap, { cityLevelMinKm: config.CITY_LEVEL_MIN_DISTANCE_KM });
    const candidates = await this.deps.distance.refine(req.location, near);
    meta.candidateStores = meta.fullBasket.candidateStores = candidates.length;
    // which chains in range have loyalty-club data (a club never changes a price at the others)
    if (this.deps.clubs) meta.clubs.chains = await this.deps.clubs.forChains(candidates.map((c) => ({ chainId: c.chainId, chainName: c.chainName })));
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
    const gtins = new Map(products.filter((p) => p.gtin && qtyById.has(p.id)).map((p) => [p.id, p.gtin!]));

    // 3. prices. This comparison's source requests are urgent while it runs and drop to background priority once it has answered.
    const basketSource = isBasketProvider(data.provider) ? data.provider : null;
    const urgency = userUrgency();
    const base = structuredClone(meta);
    const respond = (c: Collected, final: boolean) => this.respond(req, structuredClone(base), basket, candidates.length, c, now, final, budget);
    // Phase 11 Layer 3: the fast path answers from local data only; any error, or an answer later than the deadline, falls back to
    // the classic path for this request
    if (basketSource && config.FAST_ENGINE === 'on') {
      const started = performance.now();
      // with FAST_ENGINE_CHAINS, other chains' stores may be fetched as on the classic path: their wait is bounded by the budget
      const deadlineMs = config.FAST_ENGINE_DEADLINE_MS + (this.chains ? config.COMPARE_BUDGET_MS : 0);
      try {
        const progress = this.chains && opts.onProgress ? (c: Collected) => opts.onProgress!(this.respond(req, { ...structuredClone(base), engine: 'fast' }, basket, candidates.length, c, now, false, budget)) : undefined;
        const collected = await withDeadline(
          this.collectViaCache(req, basketSource, basket, candidates, now, base.borrowedPriceRatio, budget, unlocated, urgency, gtins, true, progress, { chains: this.chains }),
          deadlineMs,
        );
        const fastMeta = () => ({ ...structuredClone(base), engine: 'fast' as const, snapshotAgeMs: collected.snapshotAgeMs ?? null });
        if (opts.onProgress) {
          // R2: the most promising store goes out on its own first (one store priced), then the whole answer
          let written: void | Promise<void> = undefined;
          this.respond(req, fastMeta(), basket, candidates.length, collected, now, false, budget, (r) => void (written = opts.onProgress!(r)), true);
          // the event is written before the rest is priced: one event-loop turn, or until its write is done (a large first event can
          // still be in flight after one turn, and would then leave with the whole answer)
          await new Promise<void>((r) => {
            const timer = setTimeout(r, FIRST_EVENT_WAIT_MS);
            Promise.resolve(written)
              .then(() => setTimeout(r, 0))
              .finally(() => clearTimeout(timer));
          });
        }
        const res = this.respond(req, fastMeta(), basket, candidates.length, collected, now, true, budget);
        if (performance.now() - started > deadlineMs) throw new Error('fast path deadline passed');
        this.fastStats.fast++;
        urgency.level = URGENCY.BACKGROUND;
        return res;
      } catch (e) {
        this.fastStats.fallbacks++;
        this.fastStats.lastFallbackReason = e instanceof Error ? e.message : String(e);
        this.deps.log?.warn({ err: this.fastStats.lastFallbackReason, ms: Math.round(performance.now() - started) }, 'fast compare path failed; the classic path answers');
      }
    }
    let res: CompareResponse;
    try {
      const collected = basketSource
        ? await this.collectViaCache(req, basketSource, basket, candidates, now, base.borrowedPriceRatio, budget, unlocated, urgency, gtins, false, opts.onProgress ? (c) => opts.onProgress!(respond(c, false)) : undefined)
        : await this.collectPerChain(basket, [...candidates, ...unlocated.slice(0, config.MAX_UNLOCATED_STORES)], base.failedChains, budget);
      res = respond(collected, true);
    } finally {
      urgency.level = URGENCY.BACKGROUND;
    }
    // FAST_ENGINE=shadow: for a sample, the fast path runs after the answer is ready, from local data only and with no side effect
    if (basketSource && config.FAST_ENGINE === 'shadow' && (this.deps.random ?? Math.random)() < config.FAST_ENGINE_SHADOW_RATE) {
      this.shadowStats.sampled++;
      const shadowOf = res;
      const changesBefore = this.deps.snapshots?.stats(now.getTime()).invalidations ?? 0;
      if (this.shadowRunning) this.shadowStats.skipped++;
      else
        this.shadowRunning = new Promise<void>((done) => setImmediate(done))
          .then(async () => {
            const shadowBudget = new Budget(config.COMPARE_BUDGET_MS);
            const collected = await this.collectViaCache(req, basketSource, basket, candidates, now, base.borrowedPriceRatio, shadowBudget, unlocated, userUrgency(), gtins, true, undefined, {
              chains: null,
              storeLimit: config.REFRESH_STORES_PER_AREA,
              quiet: true,
            });
            const fast = this.respond(req, { ...structuredClone(base), engine: 'fast' }, basket, candidates.length, collected, now, true, shadowBudget);
            this.shadowCompare(req, shadowOf, fast, changesBefore, now);
          })
          .catch((e) => {
            this.shadowStats.errors++;
            this.deps.log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'fast compare path shadow run failed');
          })
          .finally(() => (this.shadowRunning = null));
    }
    return res;
  }

  /** the shadow run in flight, if any (tests wait for it) */
  shadowSettled(): Promise<void> {
    return this.shadowRunning ?? Promise.resolve();
  }

  /** the shadow verdict: equal, different (logged with the request's inputs, never its values or exact location) or skipped */
  private shadowCompare(req: CompareRequest, classic: CompareResponse, fast: CompareResponse, changesBefore: number, now: Date) {
    const changed = (this.deps.snapshots?.stats(now.getTime()).invalidations ?? 0) !== changesBefore;
    if (classic.partial || fast.partial || changed) {
      this.shadowStats.skipped++;
      return;
    }
    const at = firstDifference(withoutProvenance(classic), withoutProvenance(fast));
    if (!at) {
      this.shadowStats.same++;
      return;
    }
    this.shadowStats.differences++;
    this.shadowStats.lastDifferenceAt = now.toISOString();
    this.deps.log?.warn(
      {
        at,
        area: areaKey(req.location.lat, req.location.lng, req.radiusKm),
        items: req.items.map((i) => [i.productId, i.qty]),
        rankingMode: req.preferences.rankingMode,
        topN: req.topN,
        clubs: req.preferences.clubs?.length ?? 0,
        includeUnlocated: !!req.preferences.includeUnlocated,
        now: now.toISOString(),
        optimal: [classic.options.every((o) => o.optimal), fast.options.every((o) => o.optimal)],
      },
      'fast compare path shadow difference: the classic answer was sent',
    );
  }

  /** steps 4-5: drop items no store nearby carries, evaluate the full-basket stores (and the partial ones when shown), rank (pure, no I/O) */
  /**
   * `onFirst` (fast path, streaming): the first store priced, sent on its own before the rest are priced. That is the most promising
   * full-basket store by its regular prices (cheapest, nearest or balanced, as the mode orders): an ordering only, the answer is
   * the same (no store is skipped). With `firstOnly` it stops there (and returns null): the caller lets the event go out, then
   * asks for the whole answer.
   */
  private respond(req: CompareRequest, meta: CompareMetaDraft, basket: BasketLine[], candidateCount: number, collected: Collected, now: Date, final: boolean, budget: Budget): CompareResponse;
  private respond(req: CompareRequest, meta: CompareMetaDraft, basket: BasketLine[], candidateCount: number, collected: Collected, now: Date, final: boolean, budget: Budget, onFirst: (r: CompareResponse) => void, firstOnly: true): CompareResponse | null;
  private respond(req: CompareRequest, meta: CompareMetaDraft, basket: BasketLine[], candidateCount: number, collected: Collected, now: Date, final: boolean, budget: Budget, onFirst?: (r: CompareResponse) => void, firstOnly = false): CompareResponse | null {
    const { config } = this.deps;
    const basketSource = isBasketProvider(this.deps.data.provider);
    meta.sourceCalls = collected.calls;
    if (collected.considered !== undefined) meta.fullBasket.candidateStores = collected.considered;
    const progress = { partial: collected.partial, pending: collected.pending };
    if (final && collected.partial)
      this.deps.log?.warn(
        { budgetMs: config.COMPARE_BUDGET_MS, budgetRanOut: budget.expired(), pricedStores: collected.checked.length, pendingStores: collected.pending.length },
        budget.expired() ? 'compare time budget ran out; answering with the stores priced so far' : 'compare answered early with partial results; pending stores are retried in the background',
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

    // stores with missing items (located only): listed after every full-basket store, priced on the items they carry
    const partial = config.SHOW_PARTIAL_STORES ? checkedLocated.filter((c) => !isFull(c) && effective.some((b) => c.quotes.has(b.product.id))) : [];
    const partialIds = new Set(partial.map((c) => c.store.id));

    // 5. evaluate every full-basket store (and the partial ones) with the pure engine, then rank
    const scoring = scoringFromConfig(config);
    const userClubs = new Set(req.preferences.clubs);
    const clubChains = new Set(meta.clubs.chains.filter((c) => c.clubData).map((c) => c.chainId));
    const options: EvaluatedOption[] = [];
    // the fast path: a state bound only, so the answer is the same on every machine (design note section 3); it prices every store,
    // then builds the per-line detail only for the stores the ranking shows or compares against (same answer, see storesToDetail)
    const fast = meta.engine === 'fast';
    const pricedStores: Array<{ input: EvaluateInput; priced: StorePricing; isPartial: boolean; rankable: Rankable | null }> = [];
    const evalStart = performance.now();
    let remaining = complete.length + completeUnlocated.length + partial.length;
    let order = [...complete, ...completeUnlocated, ...partial];
    // the store sent first: the most promising full-basket store; when no store carries the whole basket, the partial store the list
    // would lead with (fewest missing items first, as comparePartial orders), by the same estimate over the items it has
    const firstPool = complete.length ? complete : partial;
    if (fast && onFirst && firstPool.length) {
      const missing = (c: CheckedStore) => effective.reduce((n, b) => n + (c.quotes.has(b.product.id) ? 0 : 1), 0);
      const promise = (c: CheckedStore) => {
        const regular = effective.reduce((s, b) => s + (c.quotes.has(b.product.id) ? b.qty * c.quotes.get(b.product.id)!.price : 0), 0);
        const km = c.store.distanceKm ?? 0;
        const mode = req.preferences.rankingMode;
        return mode === 'nearest' ? km : mode === 'cheapest' ? regular : scoreStore({ finalTotal: regular, distanceKm: km, userDistanceWeight: req.preferences.distanceWeight }, scoring).score;
      };
      const key = (c: CheckedStore) => [missing(c), promise(c)] as const;
      const first = firstPool.reduce((best, c) => {
        const [mc, pc] = key(c), [mb, pb] = key(best);
        return mc < mb || (mc === mb && (pc < pb || (pc === pb && c.store.id < best.store.id))) ? c : best;
      });
      order = [first, ...order.filter((c) => c !== first)];
    }
    for (const c of order) {
      const isPartial = partialIds.has(c.store.id);
      const lines = isPartial ? effective.filter((b) => c.quotes.has(b.product.id)) : effective;
      // per-store promo time = fair share of what is left of the whole-request budget (capped)
      const left = config.PROMO_TOTAL_MILLIS - (performance.now() - evalStart);
      const maxMillis = Math.max(25, Math.min(config.PROMO_MAX_MILLIS, left / Math.max(1, remaining--)));
      const input: EvaluateInput = {
        store: c.store,
        basket: lines,
        quotes: c.quotes,
        // the one club rule (applyClubPricing): club-only promotions count only at chains with club data, and only for members;
        // a chain whose source price may already include sales gets none of its promotions (data/clubs.json promo_on_top)
        promos: applyClubPricing(collected.promos.get(c.store.id) ?? [], { chainHasClubData: clubChains.has(c.store.chainId), userClubs, promoOnTop: this.deps.clubs?.promoOnTop(c.store.chainId) ?? true }).promos,
        promoData: collected.promoData ? collected.promoData(c.store) : { state: 'current', publishedAt: null },
        storePriceSource: collected.priceSource?.(c.store),
        userClubs,
        userDistanceWeight: req.preferences.distanceWeight,
        now,
        scoring,
        staleAfterHours: config.STALE_AFTER_HOURS,
        promo: fast ? { minPurchaseBasis: config.MIN_PURCHASE_BASIS, maxStates: config.PROMO_MAX_STATES } : { minPurchaseBasis: config.MIN_PURCHASE_BASIS, maxStates: config.PROMO_MAX_STATES, maxMillis },
      };
      const priced = priceStore(input);
      if (!priced.pricing.optimal && final) {
        // search bound hit: totals are valid, but the promo assignment may be sub-optimal
        this.deps.log?.warn({ storeId: c.store.id, chainId: c.store.chainId, basketLines: effective.length, promos: (collected.promos.get(c.store.id) ?? []).length }, 'promo optimiser bound hit; option marked optimal=false');
      }
      const unlocatedStore = c.store.locationPrecision === 'unknown' || !c.store.location || c.store.distanceKm === null;
      const rankable: Rankable | null = unlocatedStore
        ? null
        : { store: { id: c.store.id, locationPrecision: (c.store as LocatedStoreInfo).locationPrecision ?? 'exact' }, finalTotal: priced.pricing.total, distanceKm: r2(c.store.distanceKm!), score: priced.score, complete: !isPartial, missingItems: { length: isPartial ? effective.length - lines.length : 0 } };
      pricedStores.push({ input, priced, isPartial, rankable });
      if (onFirst && fast && pricedStores.length === 1 && rankable && (!isPartial || !complete.length)) {
        const opt = evaluateStore(input, priced) as CompareOption;
        if (isPartial) {
          opt.complete = false;
          opt.missingItems = effective.filter((b) => !c.quotes.has(b.product.id)).map((b) => ({ productId: b.product.id, nameHe: b.product.nameHe }));
          opt.basketItemCount = effective.length;
        }
        const shown = rankOptions([opt], 1, req.preferences.rankingMode);
        onFirst({ options: shown, unlocatedOptions: [], meta: structuredClone(meta), ...progress });
      }
      if (firstOnly) return null;
    }
    const detail = fast ? storesToDetail(pricedStores.flatMap((p) => (p.rankable ? [p.rankable] : [])), req.topN, req.preferences.rankingMode) : null;
    let evaluatedLocated = 0;
    for (const p of pricedStores) {
      if (p.rankable) evaluatedLocated++;
      if (detail && p.rankable && !detail.has(p.rankable)) continue;
      const opt = evaluateStore(p.input, p.priced);
      if (p.isPartial) {
        opt.complete = false;
        opt.missingItems = effective.filter((b) => !p.input.quotes.has(b.product.id)).map((b) => ({ productId: b.product.id, nameHe: b.product.nameHe }));
        opt.basketItemCount = effective.length;
      }
      options.push(opt);
    }
    const located = options.filter((o) => !isUnlocated(o)) as CompareOption[];
    const unlocatedOpts = options.filter(isUnlocated);
    meta.evaluatedStores = evaluatedLocated;
    meta.approximateLocations = [...complete, ...partial].some((c) => c.store.locationPrecision === 'city');
    if (final)
      this.deps.log?.info?.(
        {
          productIds: basket.map((b) => b.product.id),
          candidateStores: candidateCount,
          checkedStores: collected.checked.length,
          fullBasketStores: complete.length,
          excludedIncomplete: meta.fullBasket.excludedIncomplete,
          notFoundNearby: meta.notFoundNearby.map((n) => n.productId),
          sourceCalls: collected.calls,
          failedChains: meta.failedChains.map((f) => f.chainId),
        },
        `compare: ${basket.length} products, ${complete.length} of ${collected.checked.length} checked stores carry the whole basket`,
      );
    const ranked = rankOptions(located, req.topN, req.preferences.rankingMode);
    return { options: ranked, unlocatedOptions: rankUnlocated(unlocatedOpts, ranked.find((o) => o.complete)), meta, ...progress };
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
   * PriceIL flow, price cache first (docs/PRICEIL_NOTES.md):
   *  1. read the cached (store, product) answers of every candidate store; stale ones are used now and refreshed in the background
   *  2. stores that are not fully known are fetched within the time budget, in the chain-diverse order (every chain's best branch
   *     before any second branch; the nationwide /basket/compare, when it answers within 3 s, orders the branches), until
   *     PRICEIL_TOP_CANDIDATES full-basket stores are known and every chain was tried, or PRICEIL_MAX_TOTAL_CALLS stores were asked
   *  3. the rest of the area is queued for the background refresh (fetch_jobs), so the next comparison finds it in the cache
   *  4. for the full-basket stores, name-matched items' pack sizes are looked up (GET /products/:barcode) to compare by unit price
   * `onSnapshot` receives the picture after the cache read and after every batch of fetches (streaming).
   */
  private async collectViaCache(
    req: CompareRequest,
    source: BasketPriceProvider,
    basket: BasketLine[],
    inRadius: LocatedStoreInfo[],
    now: Date,
    borrowedRatio: number,
    budget: Budget,
    unlocated: StoreInfo[],
    urgency: Urgency,
    gtins: ReadonlyMap<string, string>,
    /** the fast path (Layer 3): local data only, no call to the price source; stores not known locally are queued and pending */
    local: boolean,
    onSnapshot?: (c: Collected) => void,
    fast: FastGather = {},
  ): Promise<Collected> {
    const { config } = this.deps;
    // a store answered from local data only (FAST_ENGINE_CHAINS: other chains' stores are gathered as on the classic path)
    const isLocal = (s: StoreInfo) => local && (!fast.chains || fast.chains.has(s.chainId));
    const log = this.deps.log;
    const prices = this.deps.prices;
    // the stores this comparison considers: the same bounded, chain-diverse, nearest-first set the background refresh keeps fresh,
    // so once that set is cached a repeat comparison needs no source call at all. The fast path looks further (FAST_ENGINE_STORES):
    // the stores past that set count only when their prices are already local, and are never fetched or refreshed for it, so PriceIL
    // load does not grow (design note, default 4)
    // (areaStores sorts, then cuts: a longer list starts with the shorter one)
    let candidates = areaStores(inRadius, local ? Math.max(fast.storeLimit ?? config.FAST_ENGINE_STORES, config.REFRESH_STORES_PER_AREA) : config.REFRESH_STORES_PER_AREA);
    const refreshSet = new Set(candidates.slice(0, config.REFRESH_STORES_PER_AREA).map((s) => s.id));
    if (!prices) throw new Error('the price cache is not configured for a basket price source');
    const requestsBefore = source.requestCount?.() ?? 0;
    const calls = { compare: 0, totals: 0, productDetails: 0, networkRequests: 0 };
    const pending: string[] = [];
    let timedOut = false;
    const outstanding = () => timedOut || pending.length > 0;
    const finish = (c: Omit<Collected, 'calls' | 'partial' | 'pending'>): Collected => ({
      ...c,
      calls: { ...calls, networkRequests: (source.requestCount?.() ?? 0) - requestsBefore },
      partial: outstanding(),
      pending: [...pending],
      considered: candidates.length,
    });

    const { priced, unreferenced } = await prices.fetcher.sourceProducts(basket.map((b) => ({ id: b.product.id, nameHe: b.product.nameHe })));
    for (const id of unreferenced) log?.warn({ productId: id }, 'product has no PriceIL reference; it cannot be found in any store');
    if (!priced.length) return finish({ checked: [], notFound: new Set(basket.map((b) => b.product.id)), promos: new Map() });
    const pricedIds = priced.map((p) => p.id);
    if (!fast.quiet) await prices.cache.logCompare(pricedIds, req.location.lat, req.location.lng, req.radiusKm, now);

    // 1. what the cache knows about every candidate (and the unknown-location stores the user asked for); the fast path reads it
    // through the area snapshot, so a repeat comparison in the area reads no database
    const snap = local ? this.deps.snapshots : undefined;
    const inPlayIds = [...candidates, ...unlocated].map((s) => s.id);
    const area = snap?.use(req.location, req.radiusKm, inPlayIds, now.getTime());
    let readDb = !snap;
    let known: Map<string, Map<string, CachedPrice>>;
    if (snap) {
      const r = await snap.prices(inPlayIds, pricedIds, (s, p) => prices.cache.read(s, p));
      known = r.prices;
      readDb ||= r.fromDb;
    } else known = await prices.cache.read(inPlayIds, pricedIds);
    const F = this.deps.files;
    const filesVia: FilePriceSource['pricesAt'] | undefined =
      snap && F
        ? (st, b) => {
            const r = snap.files(st, b, (s2, b2) => F.pricesAt(s2, b2));
            readDb ||= r.fromDb;
            return r.prices;
          }
        : undefined;
    // 1b. stores served from their chain's files (design note section 7): products with one barcode are priced from store_prices,
    // replacing what the cache holds; a barcode the file does not list is "not sold there". Group products stay on PriceIL.
    const filesAt = this.fromFiles(known, [...candidates, ...unlocated], priced, gtins, now, filesVia);
    const isFromFiles = (storeId: string, productId: string) => !!filesAt.get(storeId)?.products.has(productId);
    const priceSource = (s: StoreInfo): StorePriceSource => {
      const f = filesAt.get(s.id);
      return f ? { source: 'files', publishedAt: f.publishedAt.toISOString() } : { source: 'priceil', publishedAt: null };
    };
    const uncached = (s: StoreInfo) => priced.filter((p) => !known.get(s.id)?.has(p.id));
    const fullyKnown = (s: StoreInfo) => uncached(s).length === 0;
    const carriesAll = (s: StoreInfo) => fullyKnown(s) && priced.every((p) => known.get(s.id)!.get(p.id)!.matchKind !== 'missing');
    if (local) candidates = candidates.filter((s) => refreshSet.has(s.id) || (isLocal(s) && fullyKnown(s)));
    // at most MAX_UNLOCATED_STORES stores with no known location: for now those the cache knows best (re-chosen below with the compare rows)
    let unlocatedSel = [...unlocated].sort((a, b) => uncached(a).length - uncached(b).length || a.id.localeCompare(b.id)).slice(0, config.MAX_UNLOCATED_STORES);
    // chain promotions for the stores in play (local database): the barcodes of each basket product are its PriceIL aliases plus the
    // barcode each store's price was found under
    const P = this.deps.promotions;
    const aliasBarcodes = new Map<string, Set<string>>();
    if (P) for (const [pid, codes] of await this.deps.data.registry.codesFor(PRICEIL_CHAIN, pricedIds)) aliasBarcodes.set(pid, new Set(codes.filter((c) => c.startsWith('b:')).map((c) => c.slice(2))));
    let promoByStore = new Map<string, { publishedAt: Date; promos: Promo[] }>();
    const barcodesAt = (storeId: string) => {
      const m = new Map<string, Set<string>>();
      for (const pid of pricedIds) {
        const set = new Set(aliasBarcodes.get(pid) ?? []);
        const code = known.get(storeId)?.get(pid)?.itemCode;
        if (code) set.add(code);
        m.set(pid, set);
      }
      return m;
    };
    const loadPromos = async () => {
      if (!P) return;
      const inPlay = [...candidates, ...unlocatedSel].filter((s) => P.chains.has(s.chainId) && !P.chainFailed(s.chainId));
      if (!inPlay.length) return;
      const all = new Set<string>();
      for (const s of inPlay) for (const set of barcodesAt(s.id).values()) for (const b of set) all.add(b);
      // the fast path reads them through the area snapshot (D-48): the same rows, dates filtered in memory, the same fixed order
      const reads = snap?.promotionReads;
      let got: Map<string, StorePromotions>;
      if (snap && reads) {
        const r = snap.promotions(inPlay.map((s) => s.id), [...all], now.toISOString(), new Date(now.getTime() - P.maxAgeHours * 3_600_000).toISOString(), reads);
        readDb ||= r.fromDb;
        got = r.promos;
      } else got = await P.repo.forStores(inPlay.map((s) => s.id), [...all], now, P.maxAgeHours);
      promoByStore = new Map([...got].map(([id, sp]) => [id, { publishedAt: sp.publishedAt, promos: toEnginePromos(sp.promos, barcodesAt(id)) }]));
    };
    const promoData = (s: StoreInfo): PromoData => {
      if (!P || !P.chains.has(s.chainId)) return { state: 'none', publishedAt: null };
      const sp = P.chainFailed(s.chainId) ? undefined : promoByStore.get(s.id);
      return sp ? { state: 'current', publishedAt: sp.publishedAt.toISOString() } : { state: 'not_current', publishedAt: null };
    };
    const picture = (sizes = new Map<string, Size | null>()) => {
      const c = finish(this.fromCache(basket, priced, unreferenced, candidates, unlocatedSel, known, borrowedRatio, outstanding(), sizes, now));
      return { ...c, promos: new Map([...promoByStore].map(([id, sp]) => [id, sp.promos])), promoData, priceSource, snapshotAgeMs: area && !readDb ? area.ageMs : null };
    };
    await loadPromos();
    onSnapshot?.(picture());

    // stale-while-revalidate: stale answers are used now and refreshed in the background, nearest stores first
    const ttlMs = config.PRICE_CACHE_TTL_HOURS * 3_600_000;
    const jobs: FetchJob[] = [];
    [...candidates.filter((s) => refreshSet.has(s.id)), ...unlocatedSel].forEach((s, i) => {
      const old = priced.filter((p) => {
        const c = known.get(s.id)?.get(p.id);
        return !!c && !isFromFiles(s.id, p.id) && now.getTime() - c.fetchedAt.getTime() > ttlMs;
      });
      if (old.length) jobs.push({ storeId: s.id, productIds: old.map((p) => p.id), priority: i / 1000 });
    });

    // 2. fetch what is not known yet, within the budget
    const needFetch = candidates.filter((s) => !fullyKnown(s));
    // what the classic way fetches: every store on the classic path, other chains' stores on the fast path (FAST_ENGINE_CHAINS)
    const fetchNow = needFetch.filter((s) => !isLocal(s));
    const compareRows = new Map<string, { total: number; missing: Set<string> }>();
    if (fetchNow.length || unlocated.some((s) => !isLocal(s) && !fullyKnown(s))) {
      calls.compare = 1;
      const byRef = new Map(priced.map((p) => [p.ref.kind === 'group' ? `group:${p.ref.id}` : p.ref.code, p.id]));
      try {
        // an ordering hint only: waited for at most 3 s, never fatal (the call goes on and is cached for the next comparison)
        const r = await budget.race(source.compareBasket(priced.map((p) => p.ref), { urgency }), 3000);
        if (r.done) for (const row of r.value) compareRows.set(row.storeId, { total: row.total, missing: new Set(row.missing.map((m) => byRef.get(m)).filter((x): x is string => !!x)) });
      } catch (e) {
        log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'basket compare failed; stores are priced in distance order');
      }
    }
    // unknown-location stores: those the nationwide compare lists with the fewest missing items and the lowest total first, then the
    // ones the cache knows best
    unlocatedSel = [...unlocated]
      .sort((a, b) => {
        const ra = compareRows.get(a.id), rb = compareRows.get(b.id);
        if (!!ra !== !!rb) return ra ? -1 : 1;
        if (ra && rb) return ra.missing.size - rb.missing.size || ra.total - rb.total || a.id.localeCompare(b.id);
        return uncached(a).length - uncached(b).length || a.id.localeCompare(b.id);
      })
      .slice(0, config.MAX_UNLOCATED_STORES);
    type Candidate = { s: LocatedStoreInfo; missing: number; cost: number };
    const travel = (s: LocatedStoreInfo) => s.distanceKm * config.CIRCUITY_FACTOR * config.TRIP_MULTIPLIER * config.COST_PER_KM;
    const cands: Candidate[] = fetchNow
      .map((s) => {
        const row = compareRows.get(s.id);
        return row ? { s, missing: row.missing.size, cost: row.total + travel(s) } : { s, missing: priced.length, cost: Infinity };
      })
      .filter((x) => !(config.PRICEIL_TRUST_COMPARE_MISSING && compareRows.has(x.s.id) && x.missing > 0));
    const queue = chainDiverseOrder(onePerBranch(cands));
    const fromCacheComplete = candidates.filter(carriesAll);
    const triedChains = new Set(fromCacheComplete.map((s) => s.chainId)); // a chain with a full-basket branch in the cache is covered
    const chainsInRange = new Set([...queue.map((c) => c.s.chainId), ...triedChains]);
    const untriedChains = () => [...chainsInRange].filter((c) => !triedChains.has(c)).length;
    let completeCount = fromCacheComplete.length;
    let answered = 0;
    // the fast path asks nothing for its stores: every one it does not know locally is fetched in the background first, and the
    // answer is partial
    const localPending = new Set<string>();
    for (const s of [...needFetch.filter(isLocal), ...unlocatedSel.filter((x) => isLocal(x) && !fullyKnown(x))]) {
      pending.push(s.id);
      localPending.add(s.id);
      jobs.push({ storeId: s.id, productIds: uncached(s).map((p) => p.id), priority: 0 });
    }

    /** fetch one store's unknown products: pending when the budget runs out or its first attempt failed (retried in the background) */
    const fetchOne = async (s: StoreInfo) => {
      try {
        const r = await budget.race(prices.fetcher.fetchStore(s.id, uncached(s), { urgency }));
        if (!r.done) {
          timedOut = true;
          pending.push(s.id);
          return;
        }
        const m = known.get(s.id) ?? known.set(s.id, new Map()).get(s.id)!;
        for (const row of r.value) m.set(row.productId, row);
        answered++;
        if (carriesAll(s)) completeCount++;
      } catch (e) {
        if ((e as { retrying?: boolean })?.retrying) {
          log?.info?.({ storeId: s.id }, 'basket total failed once; retried in the background, store pending');
          pending.push(s.id);
          return;
        }
        log?.warn({ storeId: s.id, err: e instanceof Error ? e.message : String(e) }, 'basket total failed for store; store skipped');
      }
    };
    while (!timedOut && !budget.expired() && queue.length && calls.totals < config.PRICEIL_MAX_TOTAL_CALLS && (completeCount < config.PRICEIL_TOP_CANDIDATES || untriedChains() > 0)) {
      const take = Math.min(Math.max(1, config.PRICEIL_TOP_CANDIDATES - completeCount, untriedChains()), config.PRICEIL_MAX_TOTAL_CALLS - calls.totals, queue.length);
      const batch = queue.splice(0, take);
      for (const b of batch) triedChains.add(b.s.chainId);
      calls.totals += batch.length;
      await Promise.all(batch.map((b) => fetchOne(b.s)));
      onSnapshot?.(picture());
    }
    // the budget ran out with stores still to ask: the answer is partial (those stores go to the background refresh below)
    if (budget.expired() && queue.length && (completeCount < config.PRICEIL_TOP_CANDIDATES || untriedChains() > 0)) timedOut = true;
    // nothing could be checked at all: an error, never a false "not found" (stores still outstanding are not a failure)
    if (calls.totals > 0 && !answered && !outstanding() && ![...candidates, ...unlocatedSel].some(fullyKnown))
      throw new ProviderUnavailableError('the price source did not answer any basket breakdown');
    // stores with no known location (asked for by the user): after the search above, with their own small call budget
    const unlocatedToFetch = unlocatedSel.filter((s) => !isLocal(s) && !fullyKnown(s));
    if (unlocatedToFetch.length && !budget.expired()) {
      calls.totals += unlocatedToFetch.length;
      await Promise.all(unlocatedToFetch.map((s) => fetchOne(s)));
    }

    // 3. the rest of the area goes to the background refresh: the stores this comparison could not ask, nearest and most promising first
    queue.slice(0, config.REFRESH_STORES_PER_AREA).forEach((c, i) => jobs.push({ storeId: c.s.id, productIds: uncached(c.s).map((p) => p.id), priority: 1 + i / 1000 }));
    for (const id of pending) {
      if (localPending.has(id)) continue;
      const s = candidates.find((c) => c.id === id) ?? unlocatedSel.find((c) => c.id === id);
      if (s && uncached(s).length) jobs.push({ storeId: id, productIds: uncached(s).map((p) => p.id), priority: 0.5 });
    }
    const batchSize = Math.max(1, config.PRICEIL_BATCH_SIZE);
    const split = jobs.flatMap((j) => Array.from({ length: Math.ceil(j.productIds.length / batchSize) }, (_, k) => ({ ...j, productIds: j.productIds.slice(k * batchSize, (k + 1) * batchSize) })));
    if (split.length && !fast.quiet) await prices.cache.enqueue(split, now);

    // 4. pack sizes of name-matched items at full-basket stores, looked up once per barcode, only when they can change a price
    const sizes = new Map<string, Size | null>();
    if (!budget.expired()) {
      const wanted = new Set<string>();
      // sizes wanted by a store gathered the classic way are asked now; those wanted only by local stores are looked up later
      const askNow = new Set<string>();
      for (const s of [...candidates, ...unlocatedSel])
        if (carriesAll(s))
          for (const p of priced) {
            const c = known.get(s.id)!.get(p.id)!;
            if (c.matchKind === 'name' && c.itemCode && basket.find((b) => b.product.id === p.id)?.product.size) {
              wanted.add(c.itemCode);
              if (!isLocal(s)) askNow.add(c.itemCode);
            }
          }
      // sizes known locally first (both paths); only the classic path asks the source for the rest, and keeps the answers
      for (const [code, size] of this.deps.packSizes?.local([...wanted]) ?? []) sizes.set(code, size);
      const ask = [...wanted].filter((c) => !sizes.has(c) && askNow.has(c));
      const later = [...wanted].filter((c) => !sizes.has(c) && !askNow.has(c));
      if (later.length && !fast.quiet) this.fillSizesLater(source, later.slice(0, config.PRICEIL_MAX_DETAIL_CALLS));
      if (ask.length)
        await Promise.all(
          ask.slice(0, config.PRICEIL_MAX_DETAIL_CALLS).map(async (code) => {
            calls.productDetails++;
            try {
              const r = await budget.race(source.productDetails(code, { urgency }));
              if (r.done) {
                sizes.set(code, r.value?.size ?? null);
                if (r.value) this.deps.packSizes?.put(code, r.value.size ?? null, now);
              }
            } catch (e) {
              log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'product details lookup failed; the pack size is taken from the name');
            }
          }),
        );
    }
    log?.info?.(
      { candidateStores: candidates.length, fromCache: candidates.filter(fullyKnown).length - answered, fetched: answered, pending: pending.length, queuedForRefresh: split.length, chainsInRange: chainsInRange.size },
      `basket compare: ${candidates.length} stores in range, ${candidates.filter(fullyKnown).length} known (${answered} fetched now), ${pending.length} pending, ${split.length} refresh jobs queued`,
    );
    // stores priced during this comparison may have found products under other barcodes
    if (answered) await loadPromos();
    return picture(sizes);
  }

  /** the fast path's missing pack sizes: looked up after the answer, at background priority, and kept for the next comparison */
  private fillSizesLater(source: BasketPriceProvider, codes: string[]) {
    const sizes = this.deps.packSizes;
    if (!codes.length || !sizes) return;
    setImmediate(() => {
      for (const code of codes)
        source
          .productDetails(code, { urgency: { level: URGENCY.BACKGROUND } })
          .then((r) => r && sizes.put(code, r.size ?? null, (this.deps.now ?? (() => new Date()))()))
          .catch(() => {});
    });
  }

  /**
   * Overlays the chains' file prices on the cache's answers (in place) for the stores served from files, and returns those stores
   * with the publish time of their file and the products priced from it. A product's barcode is its GTIN, or the barcode PriceIL
   * knows it by; a PriceIL group (several barcodes) has none and stays on PriceIL. The entries look like exact PriceIL answers
   * (same units: per 100 g when weighted), timed at the file's publish time, so the rest of the path is unchanged.
   */
  private fromFiles(
    known: Map<string, Map<string, CachedPrice>>,
    stores: StoreInfo[],
    priced: SourceProduct[],
    gtins: ReadonlyMap<string, string>,
    now: Date,
    /** where the file prices are read (the fast path: through its area snapshot) */
    pricesAt?: FilePriceSource['pricesAt'],
  ): Map<string, { publishedAt: Date; products: Set<string> }> {
    const out = new Map<string, { publishedAt: Date; products: Set<string> }>();
    const F = this.deps.files;
    if (!F) return out;
    const filesStores = F.filesStores(stores, now);
    if (!filesStores.size) return out;
    const codes = fileCodes(priced, gtins);
    const rows = codes.size ? (pricesAt ?? ((s, b) => F.pricesAt(s, b)))([...filesStores.keys()], [...new Set([...codes.values()].flat())]) : new Map();
    for (const [storeId, publishedAt] of filesStores) {
      const m = known.get(storeId) ?? known.set(storeId, new Map()).get(storeId)!;
      const at = rows.get(storeId);
      for (const [productId, variants] of codes) {
        const code = variants.find((v) => at?.has(v));
        const row = code ? at!.get(code)! : null;
        m.set(productId, { storeId, productId, price: row ? row.price : null, matchKind: row ? 'exact' : 'missing', itemCode: code ?? null, itemName: null, fetchedAt: publishedAt });
      }
      out.set(storeId, { publishedAt, products: new Set(codes.keys()) });
    }
    return out;
  }

  /**
   * The cache's picture of the area: only stores with an answer for EVERY basket product are "checked" (a store the cache knows half
   * of is neither complete nor missing anything yet). A borrowed price ("chain" fallback) counts as found only when
   * CHAIN_FALLBACK_COUNTS_AS_FOUND is on and at most PRICEIL_MAX_BORROWED_SHARE of the basket is borrowed; borrowed prices far above
   * what the stores themselves charge are dropped. Weighted items: PriceIL prices them per 100 g, the engine works per kg (× 10).
   */
  private fromCache(
    basket: BasketLine[],
    priced: SourceProduct[],
    unreferenced: string[],
    candidates: LocatedStoreInfo[],
    unlocatedSel: StoreInfo[],
    known: Map<string, Map<string, CachedPrice>>,
    borrowedRatio: number,
    outstanding: boolean,
    sizes: Map<string, Size | null>,
    now: Date,
  ): Omit<Collected, 'calls' | 'partial' | 'pending'> {
    const { config } = this.deps;
    const pricedIds = priced.map((p) => p.id);
    const lines = new Map<string, BasketLine>();
    for (const b of basket) if (!lines.has(b.product.id)) lines.set(b.product.id, b); // the first line, as find() gave it
    const line = (pid: string) => lines.get(pid)!;
    // one record per physical branch (the feed lists some branches twice): the copy the cache knows best, then the nearer one
    const branches = new Map<string, LocatedStoreInfo>();
    const scores = new Map<string, number>();
    const score = (s: StoreInfo) => {
      let n = scores.get(s.id);
      if (n === undefined) {
        n = 0;
        for (const c of known.get(s.id)?.values() ?? []) if (c.matchKind !== 'missing') n++;
        scores.set(s.id, n);
      }
      return n;
    };
    for (const s of candidates) {
      if (!known.get(s.id) || pricedIds.some((id) => !known.get(s.id)!.has(id))) continue;
      const k = branchKey(s);
      const cur = branches.get(k);
      if (!cur || score(s) > score(cur) || (score(s) === score(cur) && s.distanceKm < cur.distanceKm)) branches.set(k, s);
    }
    const stores: StoreInfo[] = [...branches.values(), ...unlocatedSel.filter((s) => pricedIds.every((id) => known.get(s.id)?.has(id)))];
    const founds = stores.map((s) => {
      const m = new Map<string, CachedPrice & { fallback: 'name' | 'chain' | null }>();
      for (const c of known.get(s.id)!.values()) if (c.matchKind !== 'missing' && c.price !== null) m.set(c.productId, { ...c, fallback: c.matchKind === 'borrowed' ? 'chain' : c.matchKind === 'name' ? 'name' : null });
      const borrowed = [...m.values()].filter((c) => c.fallback === 'chain').length;
      if (!config.CHAIN_FALLBACK_COUNTS_AS_FOUND || borrowed > config.PRICEIL_MAX_BORROWED_SHARE * pricedIds.length) for (const [pid, c] of m) if (c.fallback === 'chain') m.delete(pid);
      return m;
    });
    dropImplausibleBorrowed(founds as unknown as Array<Map<string, { price: number; fallback: string | null }>>, borrowedRatio);

    // not found nearby: no store in range carries it, by the answer of every fully known store (never while stores are outstanding)
    const notFound = new Set<string>(unreferenced);
    const locatedFounds = founds.filter((_, i) => stores[i].locationPrecision !== 'unknown');
    if (!outstanding && locatedFounds.length) for (const id of pricedIds) if (locatedFounds.every((f) => !f.has(id))) notFound.add(id);

    // what a matched item's name says, once per name (the same items recur at every branch of a chain)
    const cleaned = new Map<string, string>();
    const parsed = new Map<string, Size | null>();
    const cleanOf = (n: string) => cleaned.get(n) ?? cleaned.set(n, cleanName(n)).get(n)!;
    const sizeOfName = (n: string) => (parsed.has(n) ? parsed.get(n)! : parsed.set(n, parseSize(n)).get(n)!);
    const checked: CheckedStore[] = stores.map((store, i) => {
      const quotes = new Map<string, PriceQuote>();
      for (const [pid, it] of founds[i]) {
        const product = line(pid).product;
        let price = product.isWeighted ? r2(it.price! * 10) : it.price!;
        let match: PriceQuote['match'];
        if (it.fallback === 'name') {
          // matched by name: show what the store actually sells and, when its pack size differs from the requested one, compare by unit price
          const matchedSize = product.isWeighted ? null : ((it.itemCode ? sizes.get(it.itemCode) : undefined) ?? sizeOfName(it.itemName ?? ''));
          const cmp = product.isWeighted ? { status: 'unknown' as const, factor: 1 } : compareSizes(product.size, matchedSize);
          if (cmp.status === 'different') price = r2(price * cmp.factor);
          match = { name: cleanOf(it.itemName ?? ''), size: matchedSize, requestedSize: product.size, sizeStatus: cmp.status, listedPrice: product.isWeighted ? r2(it.price! * 10) : it.price! };
        }
        quotes.set(pid, { storeId: store.id, productId: pid, price, priceUpdatedAt: it.fetchedAt ?? now, source: it.fallback ?? 'exact', match });
      }
      return { store, quotes };
    });
    return { checked, notFound, promos: new Map() };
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
export const branchKey = (s: { chainId: string; name: string; city: string }) => {
  const raw = `${s.chainId}\u0000${s.name}\u0000${s.city}`;
  let k = BRANCH_KEYS.get(raw);
  if (k === undefined) {
    if (BRANCH_KEYS.size >= 50_000) BRANCH_KEYS.clear(); // a bound, far above the stores of any area
    BRANCH_KEYS.set(raw, (k = `${s.chainId}|${cleanSearch(s.name)}|${cleanSearch(s.city)}`));
  }
  return k;
};
/** branch keys by raw chain, name and city (cleanSearch is pure; a comparison asks for 300 stores' keys up to three times) */
const BRANCH_KEYS = new Map<string, string>();

/**
 * One candidate per physical branch. PriceIL lists 96 branches twice (every Carrefour branch, Shufersal "יוניברס" under two
 * sub-chains...): both copies would be asked for a breakdown and could fill two of the result slots with the same shop. The copy
 * compare lists (it has prices for the basket) wins, then the cheaper-looking one, then the lower id; often only the OLDER record
 * carries prices, so the newest record is not simply kept.
 */
/**
 * The stores a comparison considers in an area, and the background refresh keeps fresh: one record per physical branch, every chain's
 * nearest branch before any chain's second one, nearest first, at most n (REFRESH_STORES_PER_AREA).
 */
/** the barcodes each product may be listed under in a chain's file: its GTIN, or the barcode PriceIL knows it by (groups: none) */
function fileCodes(priced: readonly SourceProduct[], gtins: ReadonlyMap<string, string>): Map<string, string[]> {
  const codes = new Map<string, string[]>();
  for (const p of priced) {
    const code = gtins.get(p.id) ?? (p.ref.kind === 'barcode' ? p.ref.code : null);
    if (code) codes.set(p.id, barcodeVariants(code));
  }
  return codes;
}

export function areaStores<T extends { id: string; chainId: string; name: string; city: string; distanceKm: number }>(stores: T[], n: number): T[] {
  return chainDiverseOrder(onePerBranch(stores.map((s) => ({ s, missing: 0, cost: s.distanceKm })))).slice(0, n).map((c) => c.s);
}

export function onePerBranch<T extends { s: { id: string; chainId: string; name: string; city: string }; missing: number; cost: number }>(cands: T[]): T[] {
  const best = new Map<string, T>();
  for (const c of cands) {
    const k = branchKey(c.s);
    const cur = best.get(k);
    if (!cur || c.missing < cur.missing || (c.missing === cur.missing && (c.cost < cur.cost || (c.cost === cur.cost && c.s.id < cur.s.id)))) best.set(k, c);
  }
  return cands.filter((c) => best.get(branchKey(c.s)) === c);
}

/** the longest the fast path waits for the first streamed store to be written before pricing the rest */
const FIRST_EVENT_WAIT_MS = 20;

/** resolves with `p`, or rejects once `ms` have passed (the fast path's deadline; `p` itself keeps running and is ignored) */
function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('fast path deadline passed')), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** the answer without the fields that say how it was produced (the shadow comparison, as the golden corpus compares) */
function withoutProvenance(r: CompareResponse) {
  const b = structuredClone(r) as unknown as { meta: Record<string, unknown> };
  delete b.meta.sourceCalls;
  delete b.meta.engine;
  delete b.meta.snapshotAgeMs;
  delete b.meta.durationMs;
  return b;
}

/** the path of the first difference between two JSON values ($.options.0.finalTotal), or null when equal; never the values */
export function firstDifference(a: unknown, b: unknown, path = '$'): string | null {
  if (Object.is(a, b)) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return path;
  if (Array.isArray(a) !== Array.isArray(b)) return path;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const d = firstDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}
