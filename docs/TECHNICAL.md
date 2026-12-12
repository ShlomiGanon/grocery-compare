# Grocery Compare — technical reference

> New here? Start with the [README](../README.md): installing, starting the servers and using the app.

Build a basket, share your location, and the server tells you **which single supermarket** to buy at,
weighing total price, promotions, loyalty-club discounts and distance.

**Hard rule:** all business logic runs on the server. Clients send a basket + location + preferences and
render the result; they never see raw price feeds and never compute totals or rankings.

## Quick start

```bash
cp .env.example .env
docker compose up --build          # api :4000 (SQLite file on a volume, in-memory cache) + web :3000
docker compose --profile redis up --build   # optionally also start Redis (set REDIS_URL=redis://redis:6379)
```
- Web: http://localhost:3000  · API docs (Swagger UI): http://localhost:4000/docs · OpenAPI JSON: `docs/openapi.json`

### Windows: double-click `run.bat`
`run.bat` (repo root) starts everything with no other steps; `stop.bat` stops it.
1. Checks Node.js ≥ 20 and pnpm ≥ 9 (prints what is required if missing), runs `pnpm install` if `node_modules` is missing, copies `.env.example` → `.env` if `.env` is missing, and creates the SQLite file (migrations + seed, `pnpm db:setup`) if it does not exist yet.
2. Starts the API in its own window titled **Grocery API**, polls `/v1/health` every 2 s for up to 60 s (curl, PowerShell fallback), then starts the web app in **Grocery Web**, waits until it answers and opens the browser.
3. Ports come from `.env` (`PORT` = API, default 4000; `WEB_PORT` = web, default 3000); the launcher passes matching `CORS_ORIGINS` / `NEXT_PUBLIC_API_URL` to the servers.
4. Each server window shows its live output (startup, every request, warnings, errors, stack traces) and is also teed to `logs\api.log` / `logs\web.log`. If a server stops or crashes, its window stays open with the error. If any launcher step fails it prints what failed and pauses.
5. `stop.bat` kills the processes **listening on the API and web ports** (and closes the two windows by title), never all `node` processes.

Console and log output is English only. API logs are human-readable in development (pino-pretty, one line per request: `time LEVEL: METHOD /path status duration`) and raw JSON when `NODE_ENV=production`. Logs contain ids (`productIds=["prd_…"]`) and free-text search queries only as length + hash (`qLen`, `qHash`), never Hebrew names; a test (`src/test/logging.test.ts`) fails if any log line contains Hebrew characters (U+0590–U+05FF). The web UI and the Hebrew explanation field in API responses are unaffected.

Sample (API window):
```
[14:56:18.708] INFO: GET /v1/products/search 200 9ms {"reqId":"req-6","qLen":3,"qHash":"4cb09b46"}
[14:56:33.550] INFO: compare: 3 products, 16 stores evaluated {"productIds":["prd_f8a2f67447d460ef", ...]}
[14:56:33.554] INFO: POST /v1/baskets/compare 200 64ms {"reqId":"req-j"}
```
(For scripted use: set `NO_PAUSE=1` / `NO_BROWSER=1` to skip the final pause / browser launch.)

Without Docker and without the launcher (needs Node ≥ 20 and pnpm):
```bash
pnpm install
pnpm dev:api                       # SQLite file ./data/grocery.db, in-memory LRU cache, mock prices: no external services
pnpm dev:web
pnpm test                          # unit + SQLite repository/search/geo + API integration tests (nothing skipped except the optional Redis suite)
pnpm test:e2e                      # Playwright end-to-end (starts API + web itself; first run: pnpm --filter @grocery/e2e exec playwright install chromium)
pnpm --filter @grocery/api openapi # regenerate docs/openapi.json
```

Production build (no TypeScript at runtime): `pnpm --filter @grocery/api build && pnpm --filter @grocery/api start`
(`dist/main.js`, bundled with tsup; `@grocery/shared` is compiled into it). `pnpm dev:api` uses tsx and is for development only.

## Architecture

```
 ┌──────────────┐   ┌──────────────────┐         HTTPS /v1 (JSON, JWT)
 │ apps/web     │   │ apps/mobile      │──────────────┐
 │ Next.js, RTL │   │ Expo (later)     │              │
 └──────┬───────┘   └────────┬─────────┘              ▼
        │  packages/shared (Zod schemas + DTO types)  ┌────────────────────────────────────┐
        └──────────────────────────────────────────►  │ apps/api (Fastify)                 │
                                                       │  routes ─ Zod validation ─ OpenAPI │
                                                       │  CompareService (orchestration)    │
                                                       │    ├─ StoreRepository ──► SQLite   │
                                                       │    ├─ DistanceProvider (straight)  │
                                                       │    ├─ PriceDataService ─► LRU/Redis│
                                                       │    │     └─ PriceProvider          │
                                                       │    │         ├ MockPriceProvider   │
                                                       │    │         └ PriceIlProvider     │
                                                       │    └─ engine/ (pure, no I/O)       │
                                                       │        promo · evaluate · scoring  │
                                                       │        missing · rank/explain      │
                                                       └────────────────────────────────────┘
```

Hybrid data model: **stores** are synced from the provider into SQLite on boot (nearby-store search = indexed lat/lng bounding box, then exact haversine in code);
**prices**: the demo provider answers per chain from memory (cached in an LRU cache, or Redis when `REDIS_URL` is set); PriceIL prices are cached per (store, product) in SQLite (`price_cache`), kept warm by a background refresh, and fetched live only for what a comparison is missing (see "How the PriceIL integration works"). Accounts, saved baskets and the product registry live in SQLite (`DATABASE_PATH`, WAL mode, foreign keys on).
The provider interface is flexible enough to switch to full ingestion (e.g. file-based feeds → DB-backed provider) without touching the engine or API.

### API (`/v1`)
| | |
|---|---|
| `GET /products/search?q=` | Hebrew-first autocomplete by name or barcode |
| `GET /clubs` | the clubs a user can choose (only of chains with club data), every chain with its `clubData` flag, and whether it is demo data |
| `GET /stores/near`, `GET /geocode?q=` | catalog / location |
| `GET /settings` | defaults and allowed ranges of user-adjustable settings (from the environment); the web UI builds its controls from it |
| **`POST /baskets/compare`** | basket + location + radius + preferences → ranked single-store options |
| `GET /compare/stream?q=` | the same comparison as Server-Sent Events (`progress` events, then `done` or `error`) |
| `GET /status` | store data readiness, geocoding progress, price cache and refresh queue |
| `POST /auth/anonymous`, `/auth/register`, `/auth/login` | anonymous start; register upgrades the anonymous account (baskets kept). `/auth/google` is a reserved 501 hook |
| `GET/POST/PUT/DELETE /baskets[/:id]`, `GET/PUT /me/preferences` | saved baskets & preferences (Bearer token) |

Errors use `{ "error": { "code", "message", "details?" } }`. CORS is an allowlist (`CORS_ORIGINS`); native apps send no Origin and are unaffected. Global rate limit plus a stricter one on `compare`.

## How the comparison works

Per candidate store within the radius (nearest `MAX_CANDIDATE_STORES`):

1. **Prices** per branch (VAT-inclusive shelf prices; `priceUpdatedAt` is returned per item and flagged `isStale` past `STALE_AFTER_HOURS`).
   Chains are fetched in parallel; **a failing chain is dropped and reported in `meta.failedChains`**, never fatal.
2. **Promotions, optimized at basket level** (`engine/promo.ts`). Promos are *not* chosen per item in isolation:
   - Supported: **bundles / mix-and-match** (“any 3 of group X for ₪20”), **percent** and **per-kg price** promos on a product *group* (with `minQty`), **basket-level** promos (₪/% off the basket), `minPurchase` conditions, validity dates, club-only promos (only for the user's clubs), `maxApplications`.
   - Each unit is slotted into at most one promo. A memoised search over promo applications finds the assignment with the **largest total saving**, so overlapping promos compete for the same units (e.g. “2 of {milk, yogurt} for ₪10” vs “25% off yogurt”).
   - Nothing stacks unless the source flags a percent promo `stackable`; those apply on top afterwards.
   - **`minPurchase` basis** (`MIN_PURCHASE_BASIS`): `regular` (default) compares against the **regular-price subtotal** of the whole basket, independent of which promos win. `after_item_promos` compares against the subtotal **after** item promos; that is circular for item promos, so the engine enumerates sets of conditional promos and keeps only self-consistent ones (every enabled promo's threshold is still met by the resulting total), choosing the largest saving. Basket-level promos (% / ₪ off the basket) apply to the post-item-promo total; the best non-stackable one wins.
   - **Search bounds and `optimal`**: independent promo groups are solved separately (exact, fast). The search is bounded by `PROMO_MAX_STATES` and a time budget (`PROMO_MAX_MILLIS` per store, `PROMO_TOTAL_MILLIS` per request). If a bound is hit, the best assignment found is completed greedily, the result is still a *valid* basket price, the option is returned with **`optimal: false`**, and a warning is logged (store, chain, basket size, promo count).
3. **Whole basket first**: a store that lacks some basket items is priced on the items it carries and listed only after every store that carries the whole basket (see "Ranking: whole basket at ONE store"); items found in no store are left out and reported.
4. **Score** (lower is better; full breakdown in the response):

```
roundTripKm       = oneWayKm × CIRCUITY_FACTOR × TRIP_MULTIPLIER        (2 = home → store → home)
effectiveWeight   = distanceWeight(0..1, user slider) × DISTANCE_WEIGHT_MAX   (0.5 ⇒ 1.0 neutral)
score             = finalTotal + roundTripKm × COST_PER_KM × effectiveWeight + reliabilityPenalty
```
5. **Rank** (`engine/rank.ts`) in the request's `preferences.rankingMode` (echoed in `meta.rankingMode`):
   - `cheapest` (default): lowest `finalTotal` first; ties by distance, then score, then store id.
   - `nearest`: shortest distance first; ties by total, then score, then store id.
   - `balanced`: the score above (the only mode that uses `distanceWeight`); ties by total, then distance, then store id.

   Every order ends in the store id, so equal stores always come out in the same order. The full-basket stores come first (top N),
   then the partial ones (top N, fewest missing items first, then the same mode order); ranks run over both groups. Every option is
   **exactly one store**, with its distance, per-item prices/promos, club savings, total, score, a Hebrew explanation and a
   **comparison line**: its total vs. the cheapest full basket (over the items both carry when either is partial, `relative.sameItemsOnly`)
   and its distance vs. the nearest listed store with a precise location (`relative.distanceDiffKm`; none for city-level stores),
   e.g. "+₪12 מהזול ביותר · +3 ק״מ מהקרוב ביותר". The references are taken over every evaluated store, so the line is the same in every mode.

Distance is straight-line (haversine). To use real travel distance, implement `DistanceProvider.refine()` (Google/OSRM/Waze) and pass it in `main.ts`; nothing else changes.

### Results in the web app: auto-refresh
The comparison runner lives in the app state (`apps/web/src/lib/state.tsx`), not in a page. The first comparison is started by the
"השוואת חנויות" button on the Location page; after that, a change of basket, place, radius, clubs, ranking mode or any other
preference re-runs it once the settings have been quiet for 400 ms (`AUTO_REFRESH_MS`), so a burst of changes sends one request. The
request is keyed by its JSON: a request identical to the one the result on screen answers is not sent, one identical to the request
already running is joined, and a newer request aborts the older one (the stream's connection is closed; `ABORTED` errors are never
shown). If the settings change back to what is on screen while a newer request runs, that request is cancelled. The previous results
stay on screen, dimmed, until the new answer (or, when streaming, its first stores) arrives. The "רענון" button is the explicit retry:
it runs even when the result already answers the request. The ranking mode is kept on the device (`gc_state_v1` in localStorage). A
new result is written to localStorage as soon as it arrives, not only after the next render.

### Stable product identity
Product ids are **opaque and stable** (`prd_<random>`), minted once in the `products` table and **never derived from a name**.
Saved baskets reference only these ids, so a chain renaming an item cannot break them.
Providers speak only in *chain item codes*; the **ProductRegistry** (`catalog/registry.ts`, Kysely/SQLite impl in `catalog/kysely-registry.ts`) matches every chain item into the table:

1. **alias** — `(chain, item code)` already known → that product (rename-proof; the stored chain name is just refreshed)
2. **GTIN** — barcode equals a known product → that product, alias recorded (survives a chain re-coding an item)
3. **match key** — for items *without* a barcode (weighted produce, bakery, deli): normalised Hebrew name key (niqqud, quotes, packaging/freshness words, plurals/synonyms), so “עגבניות”, “עגבנייה טרייה במשקל”, “עגבניות ארוז” resolve to one product across chains
4. otherwise a new product (new stable id) + alias is created

Mistaken duplicates are fixed with `registry.merge(from, into)`: the old id stays as a redirect, so old saved baskets keep resolving (the compare endpoint canonicalises ids first).
Tables: `products` (gtin unique, `match_key`, `merged_into`, FTS5 trigram search index) and `product_aliases (chain_id, chain_item_code → product_id, chain_name)`.
Prices/promos are cached (LRU or Redis) in the chain's own vocabulary (item codes) and translated to product ids on read, so a merge never leaves stale ids in the cache. The catalog is synced into the registry on API boot (idempotent).

## Price sources: mock and PriceIL

`PRICE_PROVIDER=mock` (default, and always in tests) uses `MockPriceProvider`: deterministic Hebrew demo data with promotions and loyalty clubs.
`PRICE_PROVIDER=priceil` uses the real **PriceIL** API (`PRICEIL_BASE_URL`, default `https://api.priceil.dev`; `PRICEIL_API_KEY` optional). Set it in `.env`, or for a single run: `set PRICE_PROVIDER=priceil` before `run.bat`.

### How the PriceIL integration works
- **Stores**: all chains and stores are synced into SQLite on startup (when missing or older than `STORE_SYNC_INTERVAL_HOURS`, default 24) and then on that schedule, in the background (`GET /stores?limit=1000`, 3 pages). Nearby search stays local (bounding box + Haversine). Stores PriceIL cannot place are located by the sync (see below); those that cannot be located at all are skipped and counted in the log.
- **Products**: PriceIL *product groups* are the identity. A search (`GET /products/groups`, re-ranked locally because the API returns loose alphabetical matches) mints stable `prd_…` ids mapped to the group id and to every barcode of the group; a barcode query uses `GET /products/:barcode`. Saved baskets keep using our `prd_` ids.
Measurements behind the numbers below (latency, batch size, rate window, what the API does not supply) are in [PRICEIL_NOTES.md](PRICEIL_NOTES.md).

**Why a cache.** The free plan allows 20 requests per 60 s (fixed window), and one `POST /basket/total` (the per-item price breakdown of ONE store) takes 5–15 s for 10 items and longer, or never, for bigger lists. Asking every store in range during a comparison is impossible. A store's price for a product does not depend on the rest of the basket, so prices are cached per **(store, product)** and a comparison is served from that cache as far as possible.

- **Price cache** (migration `007`, `apps/api/src/prices/price-cache.ts`): `price_cache` holds one row per (store, product): the price as the source gives it (per unit, or per 100 g for weighted items; the engine converts to per kg), `match_kind` (`exact` / `name` / `borrowed` / `missing`), the item the store actually sells (`item_code`, `item_name`) and `fetched_at`. A row is fresh for `PRICE_CACHE_TTL_HOURS` (6); an older row is still used (stale-while-revalidate) and queued for a refresh. `fetch_jobs` is the background work queue (one row per store and batch of ≤ `PRICEIL_BATCH_SIZE` products, priority, attempts, next run); `compare_log` records what was compared, where and with what radius (no user ids, deleted after `REFRESH_LOG_DAYS`, 30).
- **Fetching** (`PriceFetcher`, `apps/api/src/prices/fetcher.ts`): a store is priced with `POST /basket/total` in batches of at most `PRICEIL_BATCH_SIZE` (10) products. The breakdown's lines come back unordered and without the group they answer, so they are paired with the requested products by barcode (through the product registry), then by name, then by elimination; products the source lists as missing are stored as `missing`. Every answer is written to `price_cache`, also one that arrives after the comparison that asked for it has already answered (`onFinal`).
- **Bounded area** (`areaStores()` in `compare/service.ts`): a comparison and the background refresh consider the same set of stores: one per branch (`onePerBranch`), in the chain-diverse order (every chain's nearest branch before any chain's second one, nearest first), at most `REFRESH_STORES_PER_AREA` (40). Once that set is cached, a repeat comparison of the area makes no source call.
- **A comparison** (`collectViaCache` in `compare/service.ts`), bounded by `COMPARE_BUDGET_MS` (15 s, `compare/budget.ts`):
  1. read the cache for every store of the area (and the unknown-location stores the user asked for); stale rows are used now and queued for refresh;
  2. when some stores are not fully known: one nationwide `POST /basket/compare`, waited for at most 3 s and never fatal. It is only an **ordering hint** (it matches exact barcodes only); stores whose row lists no missing item go first, `PRICEIL_TRUST_COMPARE_MISSING=true` skips the others without a call;
  3. fetch the unknown products of the stores in the chain-diverse order, in rounds, until `PRICEIL_TOP_CANDIDATES` (5) full-basket stores are known **and** every chain in range was tried, `PRICEIL_MAX_TOTAL_CALLS` (10) stores were asked, or the budget runs out;
  4. queue the rest of the area (stores not asked, stores still pending) in `fetch_jobs`, so the next comparison finds them in the cache;
  5. for full-basket stores, look up the pack size of name-matched items (`GET /products/:barcode`, at most `PRICEIL_MAX_DETAIL_CALLS`) when it can change a price.
  When the budget runs out with stores still being fetched, the answer is returned anyway with `partial: true` and those stores in `pending` (the UI says the comparison is incomplete and offers to refresh); their answers land in the cache. A comparison never waits for the whole area. `meta.sourceCalls` reports the calls it made, `meta.fullBasket.candidateStores` how many stores it considered.
- **Request scheduling** (`PriorityGate` in `providers/priceil/client.ts`): a request needs a connection slot (`PRICEIL_MAX_CONCURRENCY`, 2) and a rate-limit token; the gate grants both in one step at the moment the request is sent, so the limit holds for what the server actually receives. The limit is 18 requests per `PRICEIL_RATE_WINDOW_MS` (60 s) on the free plan (the server allows 20; 2 are kept as a margin) or 500 with `PRICEIL_API_KEY` (`PRICEIL_RATE_LIMIT` overrides). Waiters are served by urgency, then age: **user** (a comparison someone is waiting for) before **retry** before **background**. Retries and background work never take the last connection slot and only go while a quarter of the window's tokens stays free, so a user's comparison is never stuck behind the refresh.
- **Failures**: 429, 5xx and network errors are retried with exponential backoff and jitter (honouring `Retry-After`), at most `PRICEIL_MAX_RETRIES` times; one request times out after `PRICEIL_TIMEOUT_MS` (user work) or `PRICEIL_BACKGROUND_TIMEOUT_MS` (30 s, background). A breakdown a user waits for is tried once; if that attempt fails the store is reported pending and the retries continue in the background (a success fills the cache). A breakdown that finally failed is not asked again for 60 s (skip list). Identical calls in flight are shared instead of sent twice.
- **Background refresh** (`PriceRefresher`, `apps/api/src/prices/refresher.ts`; `REFRESH_ENABLED`): every `REFRESH_PLAN_MINUTES` (10) it queues the missing and stale prices of, in order of expected user value, (1) the baskets compared in the last `REFRESH_LOG_DAYS` days, in the areas and radii used (weight: sum of `exp(-age / 7 days)` over their comparisons), then (2) the popular baskets of `POPULAR_BASKETS_FILE` (`data/popular-baskets.json`). Jobs a comparison queued (priorities 0–2) run before planned ones (≥ 10). One job runs at a time at background urgency; a failed job is retried after 5 min × 2^attempts, at most `REFRESH_MAX_ATTEMPTS` (3) times. `GET /v1/status` reports the queue.
- **Streaming** (`GET /v1/compare/stream?q=<base64url JSON of the compare body>`, Server-Sent Events): `progress` events carry a full compare response, first from the cache at once, then after every round of fetches; then `done` (the final response, validated like `POST /baskets/compare`) or `error`. The web app streams only when `GET /v1/settings` reports `compare.streaming: true` (a basket source such as PriceIL; demo data answers at once) and otherwise sends one `POST /v1/baskets/compare` (`compareLive` in `apps/web/src/lib/api-client.ts`).
- **Other caching**: product search and groups (`PRICEIL_TTL_SEARCH` / `_GROUPS`) and the raw `/basket/compare` hint (`PRICEIL_TTL_BASKET`) in the LRU cache or Redis.
- **No clubs or promotions**: PriceIL supplies neither, so every chain is `has_club_data: false` in `data/clubs.json` and a club never changes a price; see [CLUBS_DATA.md](CLUBS_DATA.md).
- **Logging**: one English line per PriceIL call: `priceil POST /basket/total 201 cache=miss {"ms":…,"attempts":1}`; free text only as length + hash. Each comparison logs one summary line (stores in range, known, fetched now, pending, refresh jobs queued).

### Store locations (PriceIL returns none)
Every PriceIL store has `latitude`/`longitude` = `null` (observed Nov 2026), so the store sync places each store itself, in this order: manual override, coordinates from the source, **street address geocode**, **city centre geocode**. Each store carries a precision (`exact` / `address` / `city` / `manual`) in SQLite and in the API (`option.store.locationPrecision`); city-level stores show "מיקום משוער" in the UI and set `meta.approximateLocations`.
- **Phases**: (A) stores are fetched and placed at their city centre (first run: one geocode per distinct city, a few minutes); the data is then *ready*. (B) a **background** pass refines city-level stores to their street address, only for addresses never geocoded before. Until phase A finishes, compares answer `meta.storesLoading` and the UI shows "טוענים נתוני חנויות…" (auto-retrying) instead of "no stores"; `GET /v1/status` reports readiness, stores per precision and geocoding progress. A compare asks the sync to geocode the city-level stores around the user first.
- **Caching**: every geocode (also "not found") is stored in `geocode_cache`, keyed by the normalized address (`addr:…`) or city (`city:…`), so later syncs only geocode new or changed addresses and never redo existing ones. A result outside Israel, or more than 20 km from its city centre or exactly on it (the geocoder's fallback), is rejected and the store stays at its city centre. The allowed distance depends on the town's size: **12 km** for the 24 largest cities, **6 km** elsewhere (`maxKmFromCentre`), which rejects same-named streets in a neighbouring town. A cached address geocode that fails this check later is forgotten and retried, not blacklisted.
- **Which city a store is in** (`apps/api/src/providers/priceil/cities.ts`): the feed's `city` field is free text or a number.
  - Numeric values are official **CBS locality codes**, resolved from `apps/api/src/providers/priceil/localities.json` (the official list, built by `apps/api/scripts/build-localities.mjs` from data.gov.il with Wikidata P3466 coordinates).
  - Names are matched against the official list: exact, without spaces/punctuation (`ראשל"צ`), aliases, a unique hyphen segment, a one-letter typo in names of 7+ letters, and a קיבוץ/מושב prefix. Ambiguous names (רמות, חצור, גילה) are deliberately not mapped.
  - An empty or "unknown" city is learned from the feed's own `zipcode` (5/4/3/2-digit prefixes with strict agreement thresholds; old 5-digit codes accepted). A postcode vetoes a city guessed from the store name, but an explicit city field is never overridden. Only when all of this fails is the city inferred from the store name/address.
  - A city field that is **not an official locality** (a street, a mall, a junction, a regional council: "גורדון", "צומת בילו", "עמק חפר") yields to an official city named in the store's own name or address ("גורדון תל-אביב" → Tel Aviv), or to a **known place** with a verified centre (`KNOWN_PLACES` in `cities.ts`: Tzemach junction, Emek Hefer industrial park). Ambiguous names such as רמות stay as given.
  - **Street address only** (no city, no code, nothing in the name, no learned postcode): the official street list (`apps/api/src/providers/priceil/streets.json`, built by `apps/api/scripts/build-streets.mjs` from data.gov.il) gives the localities that have that street. A second, independent signal must single out one of them: the store's **postcode region** (3- or 2-digit prefix, learned from the feed), or, without a usable postcode, the towns where the **same chain** has 2+ stores. A street name alone is never enough ("שדרות החוצבים" exists only in Arad; that Super-Pharm is in Mevaseret Zion). This places about 40 stores (Super Yuda and Tiv Taam in Tel Aviv, Ma'ayan 2000 and Zol Ubegadol in Jerusalem, Carrefour in Herzliya / Ra'anana, …).
  - **Known branch addresses** (`KNOWN_STORE_ADDRESSES` in `priceil-provider.ts`) fill an empty address/city for records the feed delivers with neither: the 4 branches of ח. כהן (chain `7290455000004`, Netivot/Sderot), from the StoreNext EDI branch directory.
  - **House number first** ("1 הנשיא", ~7% of the feed) is read as "הנשיא 1" for both the geocoder query and the address cache key (`numberLast` in `geocode/address.ts`); the street used to be dropped entirely, so the geocoder got only "1, דימונה".
- **City centres** come from the official table (`StoreLocator.setKnownCities`, `provider.cityCentres()`), not from geocoding the city name as free text (which used to put whole towns on a same-named street elsewhere). Remaining name geocodes go to Nominatim with `countrycodes=il,ps` (OpenStreetMap files Judea and Samaria towns under "ps"; the Israel bounding-box check stays), no ", ישראל" suffix, and accept settlement-type results only.
- **Non-physical records** are skipped: online-only shops (`storeType` 2), offices / logistics centres (`storeType` 0), and names or addresses like "ONLINE", "מרלוג", "מרכז רשת" or a URL (`isNonPhysicalStore`).
- **Official centres before any address geocode**: the address pass loads the official centres itself when the server started without a sync (stores up to date), and first moves implausible address-level positions back to city level. Before this, a resumed pass had no centre to check against and accepted results 100-280 km away (Eilat, Kiryat Shmona, Dimona, Be'er Sheva stores).
- **Placement logic version**: `STORE_SYNC_LOGIC_VERSION` (`apps/api/src/sync/store-sync.ts`, now `8`). When the placement code changes, bump it: a database synced by an older version re-syncs on the next start and reruns the address pass as a one-time bulk job, instead of waiting for `STORE_SYNC_INTERVAL_HOURS`.
- **Manual fixes**: table `store_location_overrides` (storeId → lat/lng) wins over everything and survives syncs: `pnpm --filter @grocery/api store-override set <storeId> <lat> <lng> [note]` (`clear`, `list`).
- **Geocoder**: Google Geocoding when `GOOGLE_GEOCODING_KEY` is set (fast, paid). Otherwise public Nominatim with an identifying `NOMINATIM_USER_AGENT`, one request at a time, **1 request/s for the one-time bulk pass and 4 requests/min for later recurring passes**, results cached. **Is ~2000 addresses a problem on Nominatim?** Its policy says bulk geocoding "is not encouraged", permits modest one-time single-thread jobs that cache everything, and limits anything running longer than a day or at regular intervals to 4 requests/min. About 2000 lookups at 1 request/s take roughly 35 minutes once; that is at the edge of what the policy tolerates and is not something to repeat or run on a server with many users. For production use Google (`GOOGLE_GEOCODING_KEY`) or a self-hosted Nominatim.
- `PRICEIL_STORE_GEOCODE=address|city|off`: `city` skips street addresses, `off` skips every store without coordinates.

### Ranking: whole basket at ONE store
The user buys at a single store, so **stores that carry every basket item always come first, in every ranking mode** (since v0.4.0; before, a store missing any item was never listed). Stores with missing items follow in a separate group when `SHOW_PARTIAL_STORES` is true (default; reported in `GET /v1/settings` → `compare.showPartialStores` and `meta.partialStoresShown`): `complete: false`, `missingItems`, `basketItemCount`, and a `finalTotal` for the items they carry only, which the UI labels "סכום חלקי" and never compares with a full total. There are still no substitutes and no "buy the rest elsewhere" suggestion. With `SHOW_PARTIAL_STORES=false` only full-basket stores are listed (the earlier behaviour). Partial stores are listed, not searched for: the PriceIL call budget below still looks for full-basket stores, so showing them costs no extra request.
- **What counts as found** (PriceIL `/basket/total` `fallback`): `null` = found; `"name"` = found, marked "מחיר לפי התאמת שם" (with the matched product, see below); `"chain"` = the price was borrowed from another branch of the chain, controlled by `CHAIN_FALLBACK_COUNTS_AS_FOUND` (default true): counted as found and marked "מחיר מסניף אחר ברשת · זמינות בסניף לא מאומתת", or counted as missing. **Borrowed-price cap**: `PRICEIL_MAX_BORROWED_SHARE` (default 0.5): when more than this share of a store's basket lines is borrowed, its borrowed lines count as missing, so the store is not recommended. (Live, Nov 2026: in Ariel, branches whose whole basket was borrowed, e.g. "milk 3%" at ₪3.40 from another branch, ranked #1/#2.) `0` rejects every borrowed price, `1` disables the cap. **Implausible borrowed prices**: `PRICEIL_MAX_BORROWED_PRICE_RATIO` (default 3): a borrowed price more than this many times the median of the stores' own prices for the same product (at least 2 of them) counts as missing at that store (live, Nov 2026, Netivot: a borrowed "Coca-Cola 1 l" at ₪38.80, a case price, while four other stores charged ₪4.66-7.50). `0` turns it off. **Adjustable per user**: the Location page has a slider ("מחירים חריגים מסניף אחר"); its range and default come only from the environment (`PRICEIL_MIN_BORROWED_PRICE_RATIO` 1.5, `PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT` 10, default `PRICEIL_MAX_BORROWED_PRICE_RATIO` 3) through `GET /v1/settings`, and the server rejects a `preferences.borrowedPriceRatio` outside the range (400). The API refuses to start when the default is outside the range (other than 0) or the range is inverted. `meta.borrowedPriceRatio` reports the value a comparison used.
- **Not found anywhere nearby**: a basket product no candidate store carries is left out of the comparison for every store and listed in `meta.notFoundNearby` (results page, and a badge on the basket line). For PriceIL this is decided from the stores whose answers are known (cache plus this comparison’s fetches), so it is limited by what is known about the area.
- **No store has the whole basket**: no full-basket option (the partial group may still be listed); `meta.fullBasket.blockers` lists each item with in how many of the checked stores it is missing, and the UI says so in Hebrew with a suggestion to enlarge the radius or remove those items (never "buy the rest elsewhere"). `meta.fullBasket` also reports candidate / checked / complete / excluded store counts.
- **Chain diversity**: `/basket/compare` matches exact barcodes only, and discount chains (Rami Levy, Osher Ad, Carrefour, Victory, Yochananof) are often absent from it. Breakdowns are therefore requested round-robin over chains (`chainDiverseOrder` in `compare/service.ts`): every chain's best branch in range before any chain's second branch.
- **PriceIL call budget**: see step 3 of "A comparison" above: `PRICEIL_TOP_CANDIDATES` full-basket stores and every chain tried, at most `PRICEIL_MAX_TOTAL_CALLS` stores asked, within `COMPARE_BUDGET_MS`. `/basket/compare` only counts exact barcodes, while the breakdown also finds items by name or chain, so a store the hint marks incomplete can still be complete: such stores are tried after the complete-looking ones (`PRICEIL_TRUST_COMPARE_MISSING=true` skips them). A store with a full-basket answer in the cache counts without a call.
- **City-level distance**: a store placed at its city centre has no real position inside the city, so its distance is the distance to the centre but never below `CITY_LEVEL_MIN_DISTANCE_KM` (default 2). The UI shows the city and "מיקום משוער" instead of a distance for these stores. Address-level, exact and manual stores keep their real distance.
- **Pack sizes** come from PriceIL's own product fields (`quantity` + `unitQty` / `unitOfMeasure`, `qtyInPackage`, `isWeighted`) and fall back to parsing the name only when those are empty. On the live API ~75% of products have no unit label at all, a few carry junk (`"00000"`, `"לא ידוע"`), and `quantity` `1` with a unit usually means "one package", so a bare quantity is never guessed. Every saved product without a size is backfilled once at startup (`GET /products/:barcode`, background, rate-limited), and new products get theirs when first found.
- **Name-matched prices** (`fallback: "name"`): the store detail shows the product the store actually matched (its pack size comes from `GET /products/:barcode`, up to `PRICEIL_MAX_DETAIL_CALLS` lookups per compare, cached, and **only when the requested product's size is known**, i.e. when the lookup can change a price; on the free tier display-only lookups doubled a cold compare) and its shelf price. If the size differs from the requested one the line is marked "גודל שונה מהמבוקש" and the price is **normalized by unit price** before comparing; grams vs units cannot be compared and are flagged, not normalized. When the requested product has no known size, the matched size is shown but nothing can be normalized.
- **Product search** ranks whole-word matches first and, within them, groups with more barcodes (sold by more chains).
- A cold area is answered within `COMPARE_BUDGET_MS` (15 s), partial if needed; with streaming the cached stores appear at once and the rest as they arrive. A warm area (its bounded set cached) is answered from the cache with no source call.

### Other data quality notes (observed against the live API, Nov 2026)
- **Prices are often borrowed**: `/basket/total` returns `fallback: "name"` or `"chain"`. They are labelled in the UI and returned as `priceSource` / `unreliableItemCount`; `PRICEIL_FALLBACK_PENALTY` (default 3% of the line total) is added to the score only.
- `/basket/compare` only counts exact-barcode matches, so it can rank a store lower than its per-item breakdown (which includes fallbacks) deserves; it is therefore used only to order the stores to fetch, never to rank or price them.
- Many groups are a single barcode, so a very specific product can be missing in most stores.
- **Duplicate branches**: the feed lists some branches under two store ids (all Carrefour, Shufersal "יוניברס", "BE אריאל"; 96 records), often with prices only on the older one. Results keep one per chain + branch name + city (`onePerBranch`), preferring the copy that has prices.
- **Mixed pack sizes in a group**: some groups mix sizes (Coca-Cola group 14758: 0.5 l bottles and a 12-pack). A group gets a size only when its members agree or its name states one (`groupSize()`); the startup size backfill only touches single-barcode products, and migration `005_real_data_repairs.sql` cleared sizes stored before this fix.
- **Unnamed chains**: `7290700100008` is shown as "חצי חינם"; `7290455000004` is ח. כהן סוכנות מזון ומשקאות (Netivot/Sderot, identified from the StoreNext EDI directory) and shown as "ח. כהן".
- **Stores with no known location** (86 of 1968 physical branches, Nov 2026: no address, no city, no usable postcode and nothing in the name, e.g. "BE אוסישקין"): **kept**, never dropped and never given made-up coordinates.
  - Database (migration `006_unlocated_stores.sql`): `lat`/`lng` NULL and `loc_precision = 'unknown'`; CHECK constraints make a half-located row impossible (both coordinates NULL together, exactly when the precision is `unknown`). A partial index serves the per-chain lookup.
  - Queries: `near()` (radius search, map, `/stores/near`) never returns them and is typed as returning located stores only (`LocatedStoreInfo`); `unlocatedOfChains()` returns them with `location: null, distanceKm: null`. The engine scores a store with no distance on price + reliability penalty only.
  - Comparison: only when the request sets `preferences.includeUnlocated` (the "לכלול גם סניפים שמיקומם לא ידוע" checkbox on the Location page). Only stores of chains with a branch inside the radius are considered, at most `MAX_UNLOCATED_STORES` (3) are priced, after the regular candidate search and with their own call budget. They come back in a separate `unlocatedOptions` list (schema `UnlocatedOptionSchema`: `distanceKm: null`, `store.location: null`, `locationPrecision: 'unknown'`), ranked among themselves by price only and never mixed into `options` or the map; they do not affect `notFoundNearby` or the full-basket counts. `meta.unlocatedStores` reports requested / candidates / checked / complete.
- **Position audit**: `pnpm --filter @grocery/api audit:positions` (`--json` for the full report; exit code 1 when there are outliers). Each city LABEL is judged as a group: the median position of its stores, candidate places from the official name, known places and the official street list (parent-municipality evidence). A label that may mean something else (ambiguous, not an official locality, or a group whose consensus is far from the official place) is resolved to the street-supported locality containing the group, e.g. "רמות" → ירושלים by the streets צונדק / דרך החורש, instead of the Golan moshav רמות. A single store with a confident official label is never explained away. Nov 2026: 1882 stores, 0 outliers, 3 resolved through context (Ramot), 2 unverifiable (מיתרים, תל ציון: no official centre).
- A stale `lastUpdateDate` alone does not mean a branch is closed (35 such Mahsanei HaShuk branches still have live prices).
- **No promotions or loyalty clubs** ([CLUBS_DATA.md](CLUBS_DATA.md)): promotions are always empty; `/v1/clubs` returns no club (`items: []`) and every chain with `clubData: false`, and each compare reports the same per chain in `meta.clubs`. The Location page says in one sentence that no chain has club data instead of showing a club list. The results page shows "המחירים אינם כוללים מבצעים או הטבות מועדון" and never shows promo/club savings (`meta.promotionsIncluded=false`). The promo engine and its tests are unchanged and still used by the mock provider.
- Item prices carry no update timestamp, so staleness is not flagged.

### Tests
Contract tests replay a few responses recorded from the real API (`apps/api/src/providers/priceil/fixtures`, re-record with `node apps/api/scripts/record-priceil-fixtures.mjs`) through a fake `fetch`: nothing touches the network. An optional live smoke test runs with `PRICEIL_LIVE=1 pnpm --filter @grocery/api test` (about 4 requests); an optional UI check with `PRICEIL_UI=1 pnpm test:e2e priceil-live` against a running `PRICE_PROVIDER=priceil` stack.

## Adding the mobile app later
`apps/mobile/README.md` has the plan. In short: create an Expo app in `apps/mobile`, depend on `@grocery/shared` (Zod schemas/types) and reuse the framework-free `apps/web/src/lib/api-client.ts`, with a token store backed by `expo-secure-store`. No backend changes.

## Database, geo search and product search (SQLite)

- **Database**: one SQLite file (`DATABASE_PATH`, default `./data/grocery.db`; `:memory:` for throw-away runs) via better-sqlite3 + Kysely. WAL and foreign keys are on. Migrations (`apps/api/migrations/*.sql`) run on boot, each in a transaction. JSON (`users.preferences`, `baskets.items`) is TEXT guarded by `json_valid()`. The product-redirect lookup is a recursive CTE. Demo mode refuses a database with real price-source data unless `DEMO_ALLOW_REAL_DB=1` (`src/db/demo-guard.ts`); a file database is backed up daily into `<database folder>/backups/`, the newest `DB_BACKUP_KEEP` (7) kept (`DB_BACKUP_ENABLED`, `DB_BACKUP_INTERVAL_HOURS`; `pnpm db:backup`). Both: README, "Database backups" and "Demo data never overwrites real data".
- **Migrations, two kinds, one runner** (Phase 11, `src/db/migrate.ts`): the hand-written `migrations/001-008*.sql` in name order, then
  the drizzle-kit migrations in `migrations/drizzle/` in the order of `meta/_journal.json`, each split at drizzle-kit's statement
  breakpoints and applied in one transaction, all recorded in `schema_migrations` (the drizzle ones as `drizzle/<tag>`). drizzle-kit only
  generates; it never applies. `drizzle/0000_baseline` is a no-op that gives drizzle-kit the tables of 001-008
  (`src/db/drizzle/legacy.ts`, a reviewed `drizzle-kit pull` of a scratch database). Before migrating a file database that already has
  migrations, the API start and `pnpm db:setup` copy it into `<database folder>/backups/`. New code reads and writes the price-file
  tables through Drizzle (`src/db/drizzle/prices.ts`); the rest stays on Kysely.
  **To add a table or a column:** change `src/db/drizzle/*.ts` → `pnpm --filter @grocery/api db:generate` → review the generated SQL →
  run the tests (the list and the two drift tests in `src/db/migrate.test.ts` fail until the migration is there) → commit the schema,
  the SQL and `meta/` together.
- **Nearby stores**: `stores(lat, lng)` is indexed. `KyselyStoreRepository.near()` prefilters with a bounding box (handles the antimeridian and poles), computes exact haversine distances in code, drops stores beyond the radius, sorts by distance. `DistanceProvider` is unchanged.
- **Product search**: `products.search_text` (niqqud stripped, final letters folded ך→כ ם→מ ן→נ ף→פ ץ→צ, quotes removed) is indexed in an FTS5 table with the `trigram` tokenizer, kept in sync by triggers. Terms of ≥3 characters use FTS5 (substring/prefix); 1–2 character terms use `LIKE`. A 6–14 digit query is an exact barcode match.
- **Cache**: `REDIS_URL` set → Redis (`rediss://` for TLS); otherwise an in-memory LRU with the same interface and TTLs (not shared between processes, lost on restart).

### Switching back to Postgres later (what would change)
All SQL access is behind the repositories (`repos/*.ts`, `catalog/kysely-registry.ts`) and `db/`, so the change is contained:
1. `db/database.ts`: use Kysely's `PostgresDialect` + `pg` instead of better-sqlite3; `db/migrate.ts` must run through Kysely instead of the raw handle.
2. `migrations/`: port the DDL: `TEXT` timestamps → `timestamptz`, `INTEGER 0/1` booleans → `boolean`, JSON `TEXT` → `jsonb`, `COLLATE NOCASE` email → `citext` or a lower() unique index.
3. `db/schema.ts` + the mappers (`is_weighted === 1`, `JSON.parse(items)`, ISO-string timestamps) follow the new column types.
4. `kysely-registry.ts` `search()` is the only SQLite-specific query (FTS5 `MATCH`): replace it with `pg_trgm` (`search_text ILIKE` + a GIN trigram index) and drop the FTS table and triggers.
5. `stores.ts` `near()` can stay as is (bounding box + haversine), or use PostGIS `ST_DWithin` for scale.
6. `accounts.ts` already treats SQLite and Postgres unique-violation codes; the recursive CTE, `ON CONFLICT` upserts and transactions are portable as written.
7. Docker/CI: add a Postgres service and run the same suites with it.

## Testing

| Suite | Command | Needs |
|---|---|---|
| Engine unit tests (promos, overlap, minPurchase bases, club, missing, scoring, perf) | `pnpm test` | nothing |
| SQLite: migrations/WAL, accounts, store geo search, registry identity, Hebrew FTS search, LRU cache | `pnpm test` | nothing (real SQLite, `:memory:` or a temp file per test) |
| Compare-endpoint integration + performance (MockPriceProvider on SQLite) | `pnpm test` | nothing |
| **Redis** cache path (TTL, read-through, negative cache, date revival, failure not cached) | `REDIS_URL=… pnpm --filter @grocery/api test:integration` | Redis (skipped when `REDIS_URL` is unset) |
| **Playwright end-to-end** (search → basket → location → compare → store detail, empty + error states) | `pnpm test:e2e` | Chromium (`playwright install chromium`) |

Redis tests use unique key prefixes and delete them afterwards. CI (`.github/workflows/ci.yml`) runs: typecheck, all tests (with a Redis service), production build + boot check, Playwright, and a job that builds both Dockerfiles, checks `/v1/health` and that data survives a container restart.

## Deploying

**Single container** (SQLite file on a volume; Redis optional):
```bash
docker build -f apps/api/Dockerfile -t grocery-api .
docker run -p 4000:4000 -v grocery-data:/data -e NODE_ENV=production -e JWT_SECRET=<long random> -e CORS_ORIGINS=https://your-web-origin grocery-api
# optional shared cache: add -e REDIS_URL=rediss://default:PASSWORD@HOST:PORT
```
SQLite is a single-writer file: run **one** API instance per database file (the LRU cache is per-instance too). Without a container: `pnpm --filter @grocery/api build && NODE_ENV=production DATABASE_PATH=./data/grocery.db … pnpm --filter @grocery/api start`.

## Known limitations / next steps
- The Docker files and `docker compose` have not been executed on the authoring machine (no Docker available); CI builds them. The production bundle was verified by running `dist/main.js` with plain Node against a production-only `npm install`.
- Nominatim is for development only (usage policy); use `GEOCODER=google` in production.
- The promo optimiser is exact only within its bounds; adversarial baskets (dozens of lines all coupled by overlapping promos) return `optimal: false` with a greedy-completed answer.
- Registry duplicates need a human decision: `merge()` exists, but there is no admin UI yet.
