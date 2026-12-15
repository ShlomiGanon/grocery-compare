import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.string().default('info'),
  /** comma-separated allowed origins; "*" allows any (dev only). Mobile apps send no Origin and are unaffected. */
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  RATE_LIMIT_MAX: z.coerce.number().default(120),
  RATE_LIMIT_WINDOW: z.string().default('1 minute'),
  /** stricter limit for POST /v1/baskets/compare (it fans out to providers) */
  COMPARE_RATE_LIMIT_MAX: z.coerce.number().default(30),

  /** single-file SQLite database. ":memory:" for throw-away runs. */
  DATABASE_PATH: z.string().default('./data/grocery.db'),
  /**
   * The demo data source (PRICE_PROVIDER=mock) replaces the stores of the database it opens with the demo set. It refuses to start on
   * a database that holds real price-source data unless this is set (src/db/demo-guard.ts).
   */
  DEMO_ALLOW_REAL_DB: bool.default('false'),
  /** daily copy of a file database into <database folder>/backups (none for ":memory:") */
  DB_BACKUP_ENABLED: bool.default('true'),
  /** hours between two backups */
  DB_BACKUP_INTERVAL_HOURS: z.coerce.number().positive().default(24),
  /** backups kept (the oldest beyond this are deleted) */
  DB_BACKUP_KEEP: z.coerce.number().int().min(1).default(7),
  /** optional. redis:// or rediss:// (TLS). When unset an in-memory LRU cache is used. */
  REDIS_URL: z.string().optional(),
  LRU_MAX_ENTRIES: z.coerce.number().default(50000),
  JWT_SECRET: z.string().min(16).default('dev-only-change-me-dev-only-change-me'),

  /** mock | priceil */
  PRICE_PROVIDER: z.enum(['mock', 'priceil']).default('mock'),
  PRICEIL_BASE_URL: z.string().default('https://api.priceil.dev'),
  /** optional; with a key the paid limit applies (500 / 60 s), without it the free limit (20 / 60 s) */
  PRICEIL_API_KEY: z.string().optional().transform((v) => (v ? v : undefined)),
  /** hard timeout of ONE request to PriceIL (each retry gets its own); the whole comparison is bounded by COMPARE_BUDGET_MS */
  PRICEIL_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  PRICEIL_MAX_RETRIES: z.coerce.number().default(4),
  /** requests allowed per window; default 18 without a key (the server allows 20), 500 with a key */
  PRICEIL_RATE_LIMIT: z.coerce.number().int().positive().optional(),
  /** per-request timeout of background work nobody waits for (refresh, retries); a 10-item breakdown takes 5-30 s (docs/PRICEIL_NOTES.md) */
  PRICEIL_BACKGROUND_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  /** max PriceIL requests in flight at once */
  PRICEIL_MAX_CONCURRENCY: z.coerce.number().int().min(1).default(2),
  PRICEIL_RATE_WINDOW_MS: z.coerce.number().default(60000),
  /** cache TTLs (seconds) */
  PRICEIL_TTL_SEARCH: z.coerce.number().default(3600),
  PRICEIL_TTL_GROUPS: z.coerce.number().default(86400),
  PRICEIL_TTL_BASKET: z.coerce.number().default(900),
  /** how many of the cheapest stores in range get a per-item POST /basket/total */
  PRICEIL_TOP_CANDIDATES: z.coerce.number().int().min(1).max(20).default(5),
  /** max POST /basket/total calls per compare while looking for PRICEIL_TOP_CANDIDATES stores that carry the whole basket */
  PRICEIL_MAX_TOTAL_CALLS: z.coerce.number().int().min(1).max(100).default(10),
  /** max GET /products/:barcode lookups per compare (pack size of name-matched items) */
  PRICEIL_MAX_DETAIL_CALLS: z.coerce.number().int().min(0).max(100).default(10),
  /** true: a store that /basket/compare lists a missing item for is skipped without a breakdown. false (default): such stores are tried after the complete-looking ones, because compare only counts exact barcodes while the breakdown also finds items by name / chain */
  PRICEIL_TRUST_COMPARE_MISSING: bool.default('false'),
  /** score penalty = this fraction of the line total, for prices matched by name or borrowed from another branch */
  PRICEIL_FALLBACK_PENALTY: z.coerce.number().min(0).default(0.03),
  /** PriceIL returns no coordinates for stores. address = geocode street addresses (falling back to the city centre), city = city centres only, off = skip such stores */
  PRICEIL_STORE_GEOCODE: z.enum(['address', 'city', 'off']).default('address'),
  /** how often branches are re-synced from the provider (hours) */
  STORE_SYNC_INTERVAL_HOURS: z.coerce.number().default(24),
  /** false: never ask the provider for its store list (no sync, no timer); the stores already in the database are served */
  STORE_SYNC_ENABLED: bool.default('true'),

  /** nominatim | google */
  GEOCODER: z.enum(['nominatim', 'google']).default('nominatim'),
  GOOGLE_GEOCODING_API_KEY: z.string().optional(),
  /** when set, store geocoding uses Google (fast, paid) instead of Nominatim; GOOGLE_GEOCODING_API_KEY is accepted too */
  GOOGLE_GEOCODING_KEY: z.string().optional(),
  /** identifies this app to Nominatim (its usage policy requires it); put a contact in it for production */
  NOMINATIM_USER_AGENT: z.string().default('grocery-compare/0.1 (price comparison app)'),
  NOMINATIM_URL: z.string().default('https://nominatim.openstreetmap.org'),

  // cache TTLs (seconds)
  CACHE_TTL_PRICES: z.coerce.number().default(900),
  CACHE_TTL_PROMOS: z.coerce.number().default(900),
  CACHE_TTL_PRODUCTS: z.coerce.number().default(3600),

  // comparison engine
  COST_PER_KM: z.coerce.number().default(1.5),
  /** 2 = round trip (home→store→home), 1 = one way */
  TRIP_MULTIPLIER: z.coerce.number().default(2),
  DISTANCE_WEIGHT_MAX: z.coerce.number().default(2),
  CIRCUITY_FACTOR: z.coerce.number().default(1),
  STALE_AFTER_HOURS: z.coerce.number().default(48),
  MAX_CANDIDATE_STORES: z.coerce.number().default(40),
  /**
   * Total time a comparison may spend waiting for the price source (ms). When it runs out the API answers with the stores priced so
   * far, `partial: true` and the `pending` store ids; the unanswered requests keep running and fill the cache. Clients read it from
   * GET /v1/settings to size their own timeout.
   */
  COMPARE_BUDGET_MS: z.coerce.number().int().min(1000).default(15000),

  // price cache and background refresh (basket price sources; docs/PRICEIL_NOTES.md)
  /** a cached (store, product) price older than this is still used, but refreshed in the background (stale-while-revalidate) */
  PRICE_CACHE_TTL_HOURS: z.coerce.number().positive().default(6),
  /** products per /basket/total call: larger calls take 15-30 s or never answer */
  PRICEIL_BATCH_SIZE: z.coerce.number().int().min(1).max(50).default(10),
  /** run the background refresh (false: only comparisons fetch prices) */
  REFRESH_ENABLED: bool.default('true'),
  /** how often the refresh plans which prices to fetch next (minutes) */
  REFRESH_PLAN_MINUTES: z.coerce.number().positive().default(10),
  /** baskets compared within this many days are kept fresh */
  REFRESH_LOG_DAYS: z.coerce.number().positive().default(30),
  /** stores per area: a comparison considers these (one per branch, every chain's nearest branch first, nearest first) and the refresh keeps exactly them fresh */
  REFRESH_STORES_PER_AREA: z.coerce.number().int().min(1).default(40),
  /** a background fetch that keeps failing is given up after this many attempts (until a comparison asks for it again) */
  REFRESH_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(3),
  /** JSON list of popular baskets (barcodes + areas) kept fresh after the compared ones; relative to the API's working directory */
  POPULAR_BASKETS_FILE: z.string().default('../../data/popular-baskets.json'),
  /** per chain of the real source: does it supply club prices (docs/CLUBS_DATA.md); relative to the API's working directory */
  CLUBS_FILE: z.string().default('../../data/clubs.json'),
  // promotions and club prices from the chains' price-transparency files (Phase 10, docs/TRANSPARENCY_NOTES.md); PriceIL basket mode only
  /** fetch the chains' PromoFull files once a day and apply their promotions on top of PriceIL's regular prices */
  TRANSPARENCY_ENABLED: bool.default('true'),
  /** chains to fetch: shufersal, rami_levy, carrefour, victory (comma-separated) */
  TRANSPARENCY_CHAINS: z.string().default('shufersal,rami_levy,carrefour,victory'),
  /** the daily run starts after this Israel time (the chains publish PromoFull between 00:10 and 06:00) */
  TRANSPARENCY_RUN_AT: z.string().regex(/^\d{1,2}:\d{2}$/).default('06:30'),
  /** promotions from a file published longer ago than this are not applied (regular price, "not current") */
  TRANSPARENCY_MAX_AGE_HOURS: z.coerce.number().positive().default(36),
  /** chain file store → DB store ids (pnpm transparency:stores); relative to the API's working directory */
  TRANSPARENCY_STORES_FILE: z.string().default('../../data/transparency-stores.json'),
  /** per request to a chain's portal (ms) */
  TRANSPARENCY_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  // regular prices from the chains' own price files (Phase 11 Layer 1, docs/PHASE11_LAYER1_DESIGN.md section 11); PriceIL basket mode
  // with the Phase 10 promotions on (the same target branches and store mapping)
  /** off: nothing is ingested. shadow: the files are ingested and checked, the comparison stays on PriceIL. ("on", the per-chain
   *  switch, comes with the compare path and needs the owner's agreement check C6 first) */
  PRICE_FILES_MODE: z.enum(['off', 'shadow']).default('off'),
  /** chains whose price files are ingested (a subset of TRANSPARENCY_CHAINS) */
  PRICE_FILES_CHAINS: z.string().default('shufersal,rami_levy,carrefour,victory'),
  /** the hourly Price files of Rami Levy and Victory (minute 20 of every hour after the daily pass, until 23:20) */
  PRICE_FILES_DELTAS: bool.default('false'),
  /** the daily full pass starts after this Israel time (the chains publish PriceFull by about 05:15) */
  PRICE_FILES_RUN_AT: z.string().regex(/^\d{1,2}:\d{2}$/).default('07:00'),
  /** the eval baskets whose barcodes fitness check C3 looks for; relative to the API's working directory */
  PRICE_FILES_EVAL_FILE: z.string().default('../../data/eval-baskets.json'),
  /** Phase 11 Layer 3: off = the classic compare path only; shadow = the classic path answers and, for a sample of requests, the
   *  fast path runs afterwards and any difference is logged and counted; on = the fast path (local data only, no network while
   *  answering), with the classic path as its fallback. Turning shadow or on for the real API is the owner's call. */
  FAST_ENGINE: z.enum(['off', 'shadow', 'on']).default('off'),
  /** the chains whose stores the fast path serves: `all`, or a comma list of chain keys (shufersal, rami_levy, carrefour, victory)
   *  or chain ids; other chains' stores in the same comparison go through the classic path (fetched when not cached) */
  FAST_ENGINE_CHAINS: z.string().default('all'),
  /** with FAST_ENGINE=shadow: the share of comparisons that also run the fast path (0–1) */
  FAST_ENGINE_SHADOW_RATE: z.coerce.number().min(0).max(1).default(0.1),
  /** a fast answer that takes longer than this is dropped and the classic path answers instead */
  FAST_ENGINE_DEADLINE_MS: z.coerce.number().int().positive().default(250),
  /** stores the fast path considers per area (design default 4): the nearest, chain-diverse set, of which only the first
   *  REFRESH_STORES_PER_AREA are ever fetched from PriceIL; the others count only when their prices are already local */
  FAST_ENGINE_STORES: z.coerce.number().int().min(1).max(1000).default(300),
  /** the fast path's area snapshots: estimated memory cap (least recently used areas go first above it) and idle expiry */
  SNAPSHOT_MEMORY_MB: z.coerce.number().positive().default(256),
  SNAPSHOT_IDLE_MINUTES: z.coerce.number().positive().default(120),
  /** what promo minPurchase is compared to: regular (default) | after_item_promos */
  MIN_PURCHASE_BASIS: z.enum(['regular', 'after_item_promos']).default('regular'),
  PROMO_MAX_STATES: z.coerce.number().default(50000),
  /** per-store promo search time cap (ms) */
  PROMO_MAX_MILLIS: z.coerce.number().default(500),
  /** whole-request promo search budget across all stores (ms) */
  PROMO_TOTAL_MILLIS: z.coerce.number().default(2500),
  /**
   * A "chain" fallback means PriceIL borrowed the price from another branch of the same chain, so the item may not be on this
   * branch's shelf. true (default): counts as found, marked "availability not verified"; false: counts as missing.
   */
  CHAIN_FALLBACK_COUNTS_AS_FOUND: bool.default('true'),
  /**
   * At most this share of a store's basket lines may be borrowed ("chain" fallback) for the store to count as carrying the whole basket;
   * beyond it the borrowed lines count as missing. Live, Nov 2026: a branch with EVERY line borrowed (availability never verified, and
   * a "milk 3%" price at half the shelf price of the same product elsewhere) ranked first in Ariel.
   */
  PRICEIL_MAX_BORROWED_SHARE: z.coerce.number().min(0).max(1).default(0.5),
  /**
   * A borrowed ("chain" fallback) price more than this many times the median of the stores' OWN prices for the same product (at least
   * 2 of them) counts as missing. Live, Nov 2026 (Netivot): Victory's borrowed "Coca-Cola 1 l" was ₪38.80 (a case price) while four
   * other stores charged ₪4.66-7.50. 0 = off. This is the DEFAULT; a user may choose another value within the range below
   * (preferences.borrowedPriceRatio), and the web UI reads the range from GET /v1/settings.
   */
  PRICEIL_MAX_BORROWED_PRICE_RATIO: z.coerce.number().min(0).default(3),
  /** smallest borrowed-price ratio a user may choose */
  PRICEIL_MIN_BORROWED_PRICE_RATIO: z.coerce.number().positive().default(1.5),
  /** largest borrowed-price ratio a user may choose */
  PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT: z.coerce.number().positive().default(10),
  /**
   * Stores with no known location (no coordinates, address, city or postcode) are compared only when the user asks for them, and only
   * those of a chain that has a branch inside the radius. At most this many of them are priced per comparison (one breakdown call each).
   */
  MAX_UNLOCATED_STORES: z.coerce.number().int().min(0).default(3),
  /**
   * List stores that lack some basket items too: after every full-basket store, marked with how many items they lack and with a
   * partial total that is never compared as a full one. false = only full-basket stores are listed. Exposed in GET /v1/settings.
   */
  SHOW_PARTIAL_STORES: bool.default('true'),
  /** a city-level store is placed at its city centre: its distance is never below this typical in-city distance (km) */
  CITY_LEVEL_MIN_DISTANCE_KM: z.coerce.number().min(0).default(2),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(raw: Record<string, string | undefined> = process.env): Env {
  // an empty value ("KEY=" in .env) means unset, so defaults apply
  const source = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== ''));
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error('Invalid environment: ' + JSON.stringify(parsed.error.flatten().fieldErrors));
  }
  const e = parsed.data;
  if (e.PRICEIL_MIN_BORROWED_PRICE_RATIO > e.PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT) {
    throw new Error(`Invalid environment: PRICEIL_MIN_BORROWED_PRICE_RATIO (${e.PRICEIL_MIN_BORROWED_PRICE_RATIO}) is above PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT (${e.PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT})`);
  }
  const ratio = e.PRICEIL_MAX_BORROWED_PRICE_RATIO;
  if (ratio !== 0 && (ratio < e.PRICEIL_MIN_BORROWED_PRICE_RATIO || ratio > e.PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT)) {
    throw new Error(`Invalid environment: PRICEIL_MAX_BORROWED_PRICE_RATIO (${ratio}) must be 0 (off) or within ${e.PRICEIL_MIN_BORROWED_PRICE_RATIO}-${e.PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT}`);
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.JWT_SECRET.startsWith('dev-only')) {
    throw new Error('JWT_SECRET must be set in production');
  }
  return parsed.data;
}
