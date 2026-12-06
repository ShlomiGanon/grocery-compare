# System Discovery Report — Grocery Compare (Web; mobile planned)

Audit date: 2026-12-01. Read-only audit: no code, config or data in the project was changed. All measurements were taken on the author's Windows 11 dev machine against **throw-away instances** (an API on port 4100 with an in-memory database and demo data, and a production build of the web app copied to a temp folder, served on port 3100). Real-data (PriceIL) timings come from the existing `logs/api.log`. The project database was opened **read-only** for row counts.

Conventions: **Fact** = what the code does / what was measured. **Observation** = something that looks slow, confusing or inaccessible (no fixes proposed). `UNKNOWN — reason` = could not be determined.

---

## 1. High-level architecture

### 1.1 Layout (pnpm monorepo, `pnpm-workspace.yaml`: `apps/*`, `packages/*`)

```
grocery-compare/
├─ apps/
│  ├─ api/            Fastify REST API: search, stores, comparison engine, auth, SQLite
│  │  ├─ src/engine/        pure comparison logic (promo optimiser, evaluate, scoring, rank/explain)
│  │  ├─ src/compare/       CompareService: orchestrates one comparison
│  │  ├─ src/providers/     price sources: mock/ (demo) and priceil/ (real), normalize/ (pack sizes)
│  │  ├─ src/sync/          background store sync + geocoding of branches
│  │  ├─ src/geocode/       Nominatim / Google geocoders, store locator
│  │  ├─ src/catalog/       ProductRegistry (stable prd_ ids, aliases, FTS search)
│  │  ├─ src/repos/         SQLite repositories (stores, accounts/baskets)
│  │  ├─ src/cache/         LRU / Redis cache, PriceDataService
│  │  ├─ migrations/        001–006 SQL migrations
│  │  ├─ scripts/           db setup, OpenAPI export, store overrides, position audit, data builders
│  │  └─ data/grocery.db    the SQLite database (1.66 MB)
│  ├─ web/            Next.js app (Hebrew, RTL) — the only client today
│  ├─ e2e/            Playwright end-to-end tests
│  └─ mobile/         README only — plan for a future Expo app (no code)
├─ packages/shared/   Zod schemas + DTO types shared by API and web
├─ docs/              TECHNICAL.md (technical reference), openapi.json
├─ logs/              api.log / web.log (teed by run.bat)
├─ scripts/           launcher helpers (serve.cmd, stop-ports.ps1, tee.mjs)
├─ run.bat / stop.bat Windows one-click launcher
└─ docker-compose.yml, .github/workflows/ci.yml
```

### 1.2 Tech stack (versions from `package.json` ranges; resolved versions where seen)

| Layer | Technology |
|---|---|
| Web | Next.js 15 (resolved **15.5.29**, App Router), React ^19, TypeScript ^5.6. Every page is a client component (`'use client'`). No CSS framework: one hand-written `globals.css` (92 lines). Maps: Leaflet ^1.9.4 + OpenStreetMap tiles. |
| Mobile | **None.** `apps/mobile/README.md` describes a future Expo/React Native app reusing `api-client.ts`. Not a PWA (no manifest, no service worker). |
| API | Node ≥20, Fastify ^5.2, fastify-type-provider-zod ^4, Zod ^3.24, @fastify/jwt ^9 (HS256, 90-day tokens), @fastify/rate-limit ^10, @fastify/cors ^10, @fastify/swagger + swagger-ui (`/docs`). Dev runner tsx; prod bundle tsup → `dist/main.js`. |
| Database | SQLite via better-sqlite3 ^12.2 + Kysely ^0.28. WAL, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL` (`apps/api/src/db/database.ts:24-27`). FTS5 trigram index for Hebrew product search. |
| Cache | In-process LRU (default, 50,000 entries) or Redis (ioredis ^5.4) when `REDIS_URL` is set (`apps/api/src/cache/cache.ts`). |
| Queue | None. Background work = in-process timers (`StoreSync`). |
| External data | PriceIL API (`https://api.priceil.dev`) for real stores/prices; Nominatim (OpenStreetMap) or Google Geocoding; OSM tile server for maps. |
| Hosting/CDN | UNKNOWN — no deployment target is configured. Dockerfiles for api and web + `docker-compose.yml` exist. No CDN. |
| CI | GitHub Actions `.github/workflows/ci.yml`: typecheck, unit/integration tests (+ Redis service), build + prod boot check, Playwright e2e, Docker build + persistence check. |
| Tests | Vitest ^2.1 (API), Playwright ^1.49 (e2e). Web and shared packages have no unit tests (`"test": "echo \"no tests in web\""`). |

### 1.3 Architecture diagram

```mermaid
flowchart LR
  U[Browser: Next.js web, RTL Hebrew] -- "REST /v1 JSON, Bearer JWT (anonymous by default)" --> API
  U -- "map tiles" --> OSM[(tile.openstreetmap.org)]
  M[Mobile app — planned, not built] -.-> API
  subgraph API[apps/api Fastify]
    R[Routes + Zod validation + rate limit] --> CS[CompareService]
    CS --> SR[StoreRepository]
    CS --> PDS[PriceDataService]
    CS --> ENG[engine/: promo, evaluate, scoring, rank]
    PDS --> C[(LRU or Redis cache)]
    PDS --> PP{PriceProvider}
    PP --> MOCK[MockPriceProvider: demo data, promos, clubs]
    PP --> PIL[PriceIlProvider + PriceIlClient: token bucket 20/min free]
    SYNC[StoreSync background timer] --> SR
    SYNC --> GEO[StoreLocator → Nominatim / Google]
    R --> ACC[AccountRepository]
  end
  SR --> DB[(SQLite grocery.db)]
  ACC --> DB
  PIL --> PRICEIL[(api.priceil.dev)]
  GEO --> NOM[(Nominatim / Google Geocoding)]
  R -- "/v1/geocode (user address search)" --> NOM
```

### 1.4 Environments and config

- **Facts:** No formal dev/staging/prod split. Modes are selected by env vars: `NODE_ENV` (development/test/production) and `PRICE_PROVIDER` (`mock` = demo data, `priceil` = real data). The current local `.env` uses `PRICE_PROVIDER=priceil` (log line "provider: priceil").
- Config loading: `apps/api/src/main.ts:20-27` loads `.env` or `../../.env` with `process.loadEnvFile`; values are validated by a Zod schema in `apps/api/src/config/env.ts:7-115`. The API refuses to start with an invalid config, or with the default `JWT_SECRET` in production (`env.ts:134`).
- Web config: `NEXT_PUBLIC_API_URL` (inlined at build time; default `http://localhost:4000`, `apps/web/src/lib/state.tsx:61`).
- Env var names (values not read): `NODE_ENV, PORT, HOST, WEB_PORT, LOG_LEVEL, CORS_ORIGINS, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW, COMPARE_RATE_LIMIT_MAX, JWT_SECRET, DATABASE_PATH, REDIS_URL, LRU_MAX_ENTRIES, PRICE_PROVIDER, PRICEIL_BASE_URL, PRICEIL_API_KEY, PRICEIL_RATE_LIMIT, PRICEIL_RATE_WINDOW_MS, PRICEIL_MAX_CONCURRENCY, PRICEIL_TIMEOUT_MS, PRICEIL_MAX_RETRIES, PRICEIL_TTL_SEARCH, PRICEIL_TTL_GROUPS, PRICEIL_TTL_BASKET, PRICEIL_TOP_CANDIDATES, PRICEIL_MAX_TOTAL_CALLS, PRICEIL_MAX_DETAIL_CALLS, PRICEIL_TRUST_COMPARE_MISSING, PRICEIL_FALLBACK_PENALTY, PRICEIL_STORE_GEOCODE, PRICEIL_MAX_BORROWED_SHARE, PRICEIL_MAX_BORROWED_PRICE_RATIO, PRICEIL_MIN_BORROWED_PRICE_RATIO, PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT, STORE_SYNC_INTERVAL_HOURS, GEOCODER, NOMINATIM_URL, NOMINATIM_USER_AGENT, GOOGLE_GEOCODING_API_KEY, GOOGLE_GEOCODING_KEY, CACHE_TTL_PRICES, CACHE_TTL_PROMOS, CACHE_TTL_PRODUCTS, COST_PER_KM, TRIP_MULTIPLIER, DISTANCE_WEIGHT_MAX, CIRCUITY_FACTOR, STALE_AFTER_HOURS, MAX_CANDIDATE_STORES, MIN_PURCHASE_BASIS, PROMO_MAX_STATES, PROMO_MAX_MILLIS, PROMO_TOTAL_MILLIS, CHAIN_FALLBACK_COUNTS_AS_FOUND, MAX_UNLOCATED_STORES, CITY_LEVEL_MIN_DISTANCE_KM, NEXT_PUBLIC_API_URL`.
- Secrets: `JWT_SECRET`, `PRICEIL_API_KEY`, `GOOGLE_GEOCODING_*`. Stored in a plain `.env` file (git-ignored per `.gitignore`); `.env.backup-2026-11-17` also exists. No secret manager.

---

## 2. Frontend — screens and flows

Global facts (all screens):
- Root layout `apps/web/src/app/layout.tsx`: `<html lang="he" dir="rtl">`, sticky top bar with brand link and 4 text links: **סל** (`/`), **מיקום** (`/location`), **תוצאות** (`/results`), **חשבון** (`/account`). No active-page indicator in the nav.
- **State:** one React Context, `AppStateProvider` (`apps/web/src/lib/state.tsx`). Basket, location, radius, clubs, distance weight, unknown-location option, borrowed-price ratio and the **last comparison result** are saved in `localStorage` key `gc_state_v1` (`state.tsx:39`) and synced across tabs with the `storage` event (`state.tsx:121-125`). JWT in `localStorage` key `gc_token`.
- **Data fetching:** plain `fetch` through `createApiClient` (`apps/web/src/lib/api-client.ts`). No SWR/React Query, no request de-duplication, no client cache, **no request timeout or abort** (`api-client.ts:42-64`). Every call goes through `ensureToken()`; a first visit creates an anonymous account (`POST /auth/anonymous`) before any other call.
- All pages are statically prerendered shells that render after hydration from localStorage (client-side only; no SSR data).
- Error boundary: `apps/web/src/app/error.tsx` (Hebrew message + retry).
- No offline handling anywhere (no `navigator.onLine` checks, no service worker). A network failure shows the generic Hebrew message "לא ניתן להתחבר לשרת" (`api-client.ts:54`).
- Fonts: system font stack (`globals.css:20`); no Hebrew web font loaded.
- Formatting: money `₪${n.toFixed(2)}` (`state.tsx:183`), distance `${n.toFixed(1)} ק״מ` (`state.tsx:193`), dates `toLocaleString('he-IL')` (`state.tsx:201-207`). Numbers are wrapped in `.num` (`direction: ltr; unicode-bidi: isolate`, `globals.css:74`).

### 2.1 `/` — Build the basket (`apps/web/src/app/page.tsx`)
- **Purpose:** search products, build the basket, save/load named baskets.
- **On load:** `GET /v1/baskets` (`page.tsx:55-58`) (+ `POST /auth/anonymous` on first visit).
- **Actions:**
  | Element | Triggers |
  |---|---|
  | Search input (type=search, `aria-label="חיפוש מוצר"`) | debounced 250 ms → `GET /v1/products/search?q=&limit=10` (`page.tsx:20-46`) |
  | "הוספה" per result | local `addProduct` (qty 1; disabled + "בסל" if already present) |
  | − / + per basket line | local `changeQty` (step 1, or 0.5 kg for weighted); − at qty 1 **removes the line** (`state.tsx:153-163`) |
  | ✕ per line | local `removeLine` (no confirm, no undo) |
  | Basket name input + "שמירה" | `POST /v1/baskets`, then `GET /v1/baskets` |
  | "טעינה" on a saved basket | replaces the current basket locally (no confirm) |
  | "מחיקה" on a saved basket | `DELETE /v1/baskets/:id` (no confirm) |
  | "המשך למיקום והעדפות ←" | navigation to `/location` (link `aria-disabled` when basket empty) |
- **States:** search loading "מחפש…", error notice, empty "לא נמצאו מוצרים", empty basket text. A "לא נמצא בסביבה" badge marks lines that the last comparison could not find (`page.tsx:136-138`).
- **Validation:** save button disabled until a name is typed; empty basket hides save.
- **Observations:** the search shows only 10 results with no "more" option; no image, price hint or category in results. No direct "compare" action from this page — the user must pass the Location page every time. Saved baskets section only appears when non-empty, so the feature is invisible to new users. Loading a saved basket silently overwrites the current basket.

### 2.2 `/location` — Location and preferences (`apps/web/src/app/location/page.tsx`)
- **On load:** `GET /v1/clubs` and `GET /v1/settings` (`location/page.tsx:21-24`).
- **Actions:**
  | Element | Triggers |
  |---|---|
  | "📍 השתמשו במיקום שלי" | `navigator.geolocation.getCurrentPosition` (timeout 10 s, low accuracy) → saves location labelled "המיקום הנוכחי שלי" |
  | Address input + "חיפוש" / Enter | `GET /v1/geocode?q=` → list of up to 5 options as buttons; picking one saves it |
  | Radius slider 1–30 km, step 1 (default 5) | local state only |
  | Club checkboxes (one per club) | local state only |
  | Price ↔ distance slider 0–1, step 0.05 (default 0.5) | local state only |
  | "לכלול גם סניפים שמיקומם לא ידוע" checkbox | local |
  | Borrowed-price ratio slider (range from `/settings`, step 0.5) + "חזרה לברירת המחדל" | local |
  | "השוואת חנויות" | `router.push('/results?run=1')` — the comparison itself runs on the Results page |
- **States:** busy flag disables both location buttons; error notices for unsupported/denied geolocation and "address not found"; selected location shown as an info notice; "טוען הגדרות…" while settings load. When the source has no clubs (real data), the club card shows a note instead of checkboxes.
- **Validation:** address search ignores input shorter than 2 chars silently; "השוואת חנויות" is disabled without a location **with no message explaining why** (only an empty-basket warning exists, `location/page.tsx:216-218`).
- **Observations:** 6 cards on one page; two of them (unknown-location stores, borrowed-price ratio) are technical data-quality controls written in long technical Hebrew. Changing radius/clubs/weight does not re-run anything; the user must press "השוואת חנויות" again. The radius slider shows its value in the heading but the distance slider has no numeric value. The address results list is unlabeled buttons with full Nominatim `display_name` strings (very long).

### 2.3 `/results` — Results (`apps/web/src/app/results/page.tsx`)
- **On load:** if URL has `?run=1` the page strips it and calls `POST /v1/baskets/compare` (`results/page.tsx:58-65`); otherwise it shows the **saved last result from localStorage** (no network call). After a successful compare it fires `PUT /v1/me/preferences` (fire-and-forget, `results/page.tsx:49`).
- **Actions:** "רענון" (re-run compare), "נסו שוב" on errors, `<details>` "פירוט הציון" (score breakdown), "פירוט מוצר-מוצר" link per store (→ `/store/{index}`), Leaflet map zoom/pan/marker popups, recovery links "שינוי רדיוס" / "עריכת הסל" / "שינוי מיקום".
- **States (all present):** loading spinner with staged messages after 6 s / 20 s and elapsed seconds (`results/page.tsx:84-92`); schema-mismatch error; generic error + retry; "no comparison yet"; stores-loading (auto-retry every 20 s, `results/page.tsx:71-75`); locations refining; items not found nearby; no promotions note; approximate locations note; unknown product ids; no full-basket store (lists blocking items); nothing found; demo-mode no-stores (lists demo cities); empty store list; no stores in range (nearest store distance); generic no results; separate "stores with no known location" section.
- **Result card:** rank circle, chain · branch name, address + distance (or "מיקום משוער" badge), total, badges (savings, club savings, less-reliable prices, stale prices), a Hebrew explanation sentence, score breakdown, detail link. Map (280 px tall) above the cards.
- **Observations:** the previous result is hidden while a comparison runs (deliberate, comment at `results/page.tsx:115`), so a slow real-data compare shows only a spinner for 25–60 s. The results page does not show which basket/location/radius produced the result (only the generation time at the bottom). Up to 7 notices can stack above the results. Rank order is by score, not price, so a cheaper store can be ranked below a more expensive one (seen in the demo run: #4 ₪20.40 below #2 ₪21.00 and #3 ₪21.10); the reason is only in the explanation text and the collapsed score breakdown. The explanation uses "מדורג 2º" (degree-like ordinal sign, `apps/api/src/engine/rank.ts:40`). The shekel sign is placed before the number (`₪18.90`), while Hebrew convention is usually `18.90 ₪`.

### 2.4 `/store/[index]` — Store detail (`apps/web/src/app/store/[index]/page.tsx`)
- Reads the option **by array index** from the saved last result (`u3` = 4th unknown-location store, `store/[index]/page.tsx:14-15`). No API call.
- Shows totals table, applied promotions, and every item: name, badges (price matched by name / different size / borrowed from another branch), matched product name and shelf price, qty × unit price, update time, stale badge, item promotions.
- Empty state: "לא נמצאו נתוני חנות. בצעו השוואה מחדש." with link back.
- **Observations:** the URL is not shareable or stable (index into local data; a re-run can make `/store/0` show another store). No "navigate to store" / map link / opening hours / phone. Back link "→ חזרה לתוצאות" uses a right-pointing arrow (correct for RTL "back").

### 2.5 `/account` — Account (`apps/web/src/app/account/page.tsx`)
- Email + password (≥8 chars) with "הרשמה" (`POST /v1/auth/register`, upgrades the anonymous account) and "התחברות" (`POST /v1/auth/login`).
- States: info/error notice; buttons disabled while busy or invalid.
- **Observations:** after a page reload the page does not show whether the user is logged in (no "logged in as", **no logout button** — `logout()` exists in `api-client.ts:128` but is unused). Password rule is only in the label. Server error messages for register/login are **English** ("Email already registered", "Wrong email or password", `apps/api/src/app.ts:228,237`) and are shown as-is to Hebrew users. No password reset. Login replaces the anonymous token: baskets saved anonymously before login on this device are not merged (the register path does upgrade them).

### 2.6 Main user journeys (counted on the demo build, mobile 390×844)

| Journey | Steps (taps/inputs) | Screens |
|---|---|---|
| **First-time: open → location → compared prices** (3 products) | type query → "הוספה" (×3 products = 3 queries + 3 taps) → "המשך למיקום" → "השתמשו במיקום שלי" (+ browser permission prompt) → "השוואת חנויות" | 3 (`/` → `/location` → `/results`). **≈ 9 taps + 3 typed queries** minimum. |
| **Returning user: open → results** | open `/results` (or tap "תוצאות") — the last saved result shows instantly with no network call; to get **fresh** prices: "רענון" (1 tap) | 1–2 |
| **Build basket and compare totals** | as first-time; totals are per single store only (see 3.3) | 3 |
| **Select club memberships → prices update** | "מיקום" → tick club(s) → "השוואת חנויות" (results do not update automatically) | 2 screens, 3+ taps. With real data (`priceil`) there are **no clubs at all** (`GET /v1/clubs` → `[]`). |
| **Change location / radius** | "מיקום" → slider / location button / address search → "השוואת חנויות" | 2, ≥3 taps |
| **Save / load basket** | type name → "שמירה"; later "טעינה" | 1 |
| **Inspect a store** | "פירוט מוצר-מוצר" | +1 |
| **Register / login** | "חשבון" → email, password → button | 1 |
| Search across history, favorites, alerts, sharing | **Not supported** (no code for history, favorites, price alerts, push, share). | — |

---

## 3. Backend / API

### 3.1 Endpoints (all under `/v1`, defined in `apps/api/src/app.ts`)

| Method & path | Auth | Request → Response | Line | Used by web screen |
|---|---|---|---|---|
| GET `/health` | none, no rate limit | → `{status, provider}` | 149 | — (launcher, CI) |
| GET `/status` | none, no rate limit | → `{provider, stores:{ready,count,byPrecision,geocoding}}` | 154 | — (README only) |
| GET `/products/search?q&limit` | none (client sends token) | → `{items: Product[]}` | 171 | `/` |
| GET `/settings` | none | → borrowed-ratio `{default,min,max}`, `unlocatedStores.maxPerComparison` | 175 | `/location` |
| GET `/clubs` | none | → `{items: Club[]}` | 177 | `/location` |
| GET `/stores/near?lat&lng&radiusKm` | none | → up to 100 stores | 179 | **unused by UI** |
| GET `/geocode?q` | none | → `{items:[{label,location}]}`, 502 on geocoder failure | 184 | `/location` |
| POST `/baskets/compare` | none; own rate limit (30/min) | `{items[1..100]{productId,qty}, location, radiusKm 0.5–50, preferences{clubs, distanceWeight, includeUnlocated, borrowedPriceRatio?}, topN 1–20}` → `{options[], unlocatedOptions[], meta}` | 196 | `/results` |
| POST `/auth/anonymous` | none | → `{token, user}` | 214 | all (first call) |
| POST `/auth/register` | optional Bearer (anonymous account is upgraded) | `{email,password}` → token; 409 | 217 | `/account` |
| POST `/auth/login` | none | → token; 401 | 233 | `/account` |
| POST `/auth/google` | — | always 501 | 242 | — |
| GET `/baskets` | Bearer | → all baskets (no paging) | 249 | `/` |
| POST `/baskets` | Bearer | → 201 basket | 250 | `/` |
| GET `/baskets/:id` | Bearer | → basket / 404 | 252 | **unused by UI** |
| PUT `/baskets/:id` | Bearer | → basket / 404 | 256 | **unused by UI** (`updateBasket` defined, never called) |
| DELETE `/baskets/:id` | Bearer | 204 / 404 | 260 | `/` |
| GET `/me/preferences` | Bearer | → preferences | 265 | **unused by UI** (`getPreferences` never called) |
| PUT `/me/preferences` | Bearer | → preferences; 400 on bad ratio | 266 | `/results` (after compare) |
| GET `/docs` | none | Swagger UI | 115 | — |

Error envelope: `{error:{code,message,details?}}` (`app.ts:86-95`). Messages are English.

### 3.2 Business logic

**Store ranking** (`apps/api/src/engine/scoring.ts:10-29`, `rank.ts:7-17`):
```
roundTripKm     = oneWayKm × CIRCUITY_FACTOR(1) × TRIP_MULTIPLIER(2)
effectiveWeight = distanceWeight (user slider 0..1, default 0.5) × DISTANCE_WEIGHT_MAX(2)
score           = finalTotal + roundTripKm × COST_PER_KM(1.5 ₪) × effectiveWeight + reliabilityPenalty
reliabilityPenalty = Σ regularTotal × PRICEIL_FALLBACK_PENALTY(3%) for name-matched / borrowed prices   (evaluate.ts:100)
sort: score ↑, then total ↑, distance ↑, id; keep topN (web sends 5)
```
Only stores carrying **every** basket item are ranked (`compare/service.ts:189-190`). Items no candidate store carries are dropped from the whole comparison and reported (`meta.notFoundNearby`). There is no split-basket (multi-store) option and no substitutes.

**Distance/location:** user location = browser GPS or `/v1/geocode` (Nominatim by default; Google when `GEOCODER=google`). Distance is straight-line haversine (`repos/stores.ts:60-65`); `DistanceProvider.refine` is a no-op (`stores.ts:55`). Candidate search: indexed lat/lng bounding box, then exact distance in code (`stores.ts:116-141`). Stores placed only at their city centre get a minimum distance of 2 km (`CITY_LEVEL_MIN_DISTANCE_KM`).

**Club discounts:** promotions with a `clubId` apply only if the user ticked that club (`engine/promo.ts`, `evaluate.ts` passes `userClubs`). Only the **mock** provider has clubs/promos (3 demo clubs, `providers/mock/mock-provider.ts:87-91`). With real data (PriceIL) clubs = `[]` and promotions are never applied (`meta.promotionsIncluded=false`).

**Promo optimisation:** basket-level memoised search over promo assignments with time/state caps (`PROMO_MAX_STATES` 50,000; 500 ms per store; 2,500 ms per request) — returns `optimal:false` if a cap is hit (`compare/service.ts:205-227`).

**Product matching across chains** (`catalog/registry.ts`, `kysely-registry.ts`): (1) known (chain, item code) alias → product; (2) barcode (GTIN) match; (3) normalised Hebrew name key for barcode-less items; (4) else new product. Manual `merge()` exists (no UI). For PriceIL: products are PriceIL "product groups"; per store breakdown can match by exact barcode, **by name** (`fallback:"name"`) or **borrowed from another branch** (`fallback:"chain"`); name-matched pack sizes are normalised by unit price (`compare/service.ts:437-455`).

**PriceIL comparison flow** (`compare/service.ts:289-457`): 1× `POST /basket/compare` (nationwide), then per-store `POST /basket/total` breakdowns in batches, chain-diverse order, until 5 complete stores found or 10 calls; then ≤10 `GET /products/:barcode` size lookups. Implausible borrowed prices (> 3× median) are discarded.

### 3.3 Background jobs
- **Store sync** (`apps/api/src/sync/store-sync.ts`, 313 lines): on boot and every `STORE_SYNC_INTERVAL_HOURS` (24 h): downloads chains + all stores (3 pages × 1000), places each store (manual override → source coords → address geocode → city centre). Phase B geocodes street addresses in the background: Nominatim 1 req/s for the first bulk pass (~35 min for ~2000 addresses per docs), 1 per 15 s later; Google 50 ms. Failures are logged and retried on the next sync (log: "address geocoding failed (timeout); will retry on a later sync"). Measured from logs: store download + placement took **2–5 s** when geocodes were cached.
- **Size backfill** (`main.ts:113-117`): one-time background `GET /products/:barcode` for saved products without size.
- **Price ingestion:** none — prices are fetched **live per comparison** and cached (basket results 15 min, searches 1 h, groups/products 24 h). There is no price history.

### 3.4 Third-party services
PriceIL API (prices, stores; free tier 20 req/min, paid 500/min), Nominatim/OSM (geocoding), Google Geocoding (optional), OSM tile server (map tiles, `ResultsMap.tsx:22`). **No** analytics, error tracking, push, payments, or auth provider (Google login is a 501 stub).

---

## 4. Data model (`apps/api/migrations/001–006.sql`; counts from `apps/api/data/grocery.db`, read-only)

| Table | Key fields | Indexes | Rows |
|---|---|---|---|
| `chains` | id, name_he | PK | 37 |
| `stores` | id `<chain>:<store>`, chain_id, name, address, city, lat/lng (NULL allowed), loc_precision (exact/address/city/manual/unknown), address_key, synced_at | (lat,lng), chain_id, address_key, partial (chain_id) where unknown | 1,968 (address 1,263 · city 619 · unknown 86); 30 chains have stores |
| `products` | id `prd_…`, gtin unique, name_he, brand, category, size_value/unit, is_weighted, match_key, search_text, merged_into | gtin unique, match_key (partial), category | 132 (64 without size, 107 without GTIN, 0 merged) |
| `products_fts` | FTS5 trigram over search_text (triggers) | — | 132 |
| `product_aliases` | (chain_id, chain_item_code) PK → product_id, chain_name | product_id | 461 |
| `users` | id, email (NOCASE unique), password_hash (scrypt), is_anonymous, preferences JSON, auth_provider/subject | unique email, unique (provider,subject) | 102 (**all anonymous**) |
| `baskets` | id, owner_id, name, items JSON, updated_at | (owner_id, updated_at DESC) | 0 |
| `sync_state` | key/value bookkeeping | PK | 8 |
| `geocode_cache` | query (`addr:`/`city:`), lat, lng, found, source | PK | 1,873 (454 negative) |
| `store_location_overrides` | store_id → lat/lng, note | PK | 0 |
| `schema_migrations` | applied migrations | — | 6 |

- **Prices:** not stored in the database. Cached in memory/Redis per (provider, store, item code) for mock, or per PriceIL request for real data. **No price history.**
- **Catalog normalisation:** see 3.2 (aliases + GTIN + name key; PriceIL groups map multiple barcodes to one product).
- **Known data-quality issues** (from `docs/TECHNICAL.md`, `to_be_continue.md` (now `docs/history/worklog-2026-11-17.md`) and the DB): 86 of 1,968 branches have no location; 619 are approximate (city centre); real prices are often borrowed from another branch or matched by name; no promotions or club prices in real data; item prices have no update timestamp (staleness cannot be flagged with real data); 96 duplicate branch records in the feed; mixed pack sizes in some groups; ~75% of PriceIL products have no unit label (here 64/132 products have no size); "תנובה חלב 3%" has no size. 102 anonymous users vs 0 baskets suggests most anonymous accounts are never used (one per new browser/test run).

---

## 5. Performance measurements

### 5.1 API latency — demo data (mock provider, in-memory DB, localhost, client-side timing)

| Endpoint | n | p50 | p95 | max |
|---|---|---|---|---|
| GET /health | 30 | 2.1 ms | 6.7 ms | 118 ms (first call) |
| GET /settings | 30 | 1.9 ms | 2.7 ms | 3.4 ms |
| GET /clubs | 30 | 1.6 ms | 2.2 ms | 2.8 ms |
| POST /auth/anonymous | 20 | 2.7 ms | 10.6 ms | 10.6 ms |
| GET /products/search (6 queries) | 20 each | 2.0–2.4 ms | ≤5.4 ms | 5.4 ms |
| POST /baskets/compare, 3 items, 5 km | 15 | 9.3 ms | 25.9 ms | 25.9 ms (8.3 KB response) |
| … 10 items | 15 | 13.5 ms | 18.0 ms | 18.0 ms (18 KB) |
| … 20 items | 15 | 20.7 ms | 33.4 ms | 33.4 ms (26 KB) |
| … 24 items (whole searchable demo catalog) | 15 | 21.0 ms | 35.4 ms | 35.4 ms (30 KB) |
| … 10 items, 30 km | 10 | 15.1 ms | 21.6 ms | 21.6 ms |
| … 10 items, 3 clubs | 10 | 10.9 ms | 13.8 ms | 13.8 ms |
| … no stores in range | 10 | 3.3 ms | 7.8 ms | 7.8 ms |
| PUT /me/preferences | 20 | 2.0 ms | 5.3 ms | 5.3 ms |
| POST /baskets | 20 | 2.4 ms | 4.0 ms | 4.0 ms |
| GET /baskets (20 saved) | 20 | 2.5 ms | 3.0 ms | 3.0 ms (13.8 KB) |
| GET /stores/near 5 km | 20 | 2.3 ms | 3.2 ms | 3.2 ms |

### 5.2 API latency — real data (PriceIL, from `logs/api.log`, server-side duration)

| Endpoint | Observations |
|---|---|
| POST /baskets/compare | 9 requests: 17 ms (cache), 308 ms, 4.6 s, 8.7 s, **11.7 s (median)**, 25.0 s, 27.4 s, 50.5 s, **59.7 s (max)**. Today's two runs (3 products): 25.0 s and 27.4 s with 9–13 breakdown calls each. |
| GET /products/search | cache hit 17–46 ms; cache miss (PriceIL call) **2.1–4.4 s** (5 of 23). |
| GET /geocode (Nominatim) | 68 ms – **2.9 s** (6 requests, avg 698 ms). |
| Others | /baskets ≤21 ms, /clubs ≤10 ms, /settings ≤4 ms, /me/preferences ≤23 ms. |

**Break-down of a real cold compare (log 12:24:01–12:24:29, 27.4 s):** `/basket/compare` cache hit (0 s) → 9 `/basket/total` calls spread over 27 s (gaps of 3–8 s between calls = rate-limit queueing at 20 req/min and max 2 in flight) → engine + ranking **<10 ms**. Network to PriceIL per call: 0.1–3 s. DB time: negligible (ms).

### 5.3 End-to-end user actions (demo data, production web build, headless Chromium)

| Action | Mobile 390×844 | Mobile throttled (4× CPU, 1.6 Mbps, 150 ms RTT) | Desktop |
|---|---|---|---|
| Cold home load (FCP / LCP / load) | 464 / 464 / 297 ms | 864 / 864 / 1,606 ms | 132 / 132 / 174 ms |
| Cold home: requests / transferred | 20 / 150 KB | 20 / 150 KB | 20 / 150 KB |
| CLS | 0 | 0 | 0.0022 |
| Type "חלב" → results shown (incl. 250 ms debounce) | 410 ms | 1,067 ms | 361 ms |
| Home → Location page ready | 94 ms | 522 ms | 128 ms |
| Tap "use my location" → selected (fake GPS) | 79 ms | 124 ms | 80 ms |
| Tap "compare" → result cards | 138 ms | 960 ms | 127 ms |
| Tap "compare" → map markers visible | 511 ms | 1,867 ms | 466 ms |
| Result → store detail | 110 ms | 998 ms | 865 ms |
| Store detail → back to results | 87 ms | 451 ms | 73 ms |
| Tick 2 clubs + re-compare | 233 ms | 532 ms | 236 ms |
| Returning user: reload /results (cached result) LCP | 116 ms | 752 ms | 128 ms |

With real data, "tap compare → cards" ≈ the 5.2 figures (median ~12 s, observed 25–60 s cold), because nothing renders until the whole compare finishes.

- **INP/FID/TTI:** UNKNOWN — not measured (no Lighthouse run; interaction timings above stand in).
- **Mobile app cold start / memory:** UNKNOWN — there is no mobile app.

### 5.4 Bundle sizes (`next build`, Next 15.5.29)

| Route | Page JS | First-load JS |
|---|---|---|
| `/` | 1.82 kB | 126 kB |
| `/account` | 0.93 kB | 122 kB |
| `/location` | 2.79 kB | 123 kB |
| `/results` | 5.28 kB | 129 kB (+ Leaflet chunk 149 KB raw / 42.6 KB gzip, lazy-loaded; + Leaflet CSS + 3 PNGs) |
| `/store/[index]` | 1.94 kB | 126 kB |
| Shared by all | — | 103 kB |

- **Fact:** a 57 KB (12.9 KB gzip) chunk containing **Zod schemas** (`validateCompareResponse` imported in `state.tsx:5`) loads on every route.
- Leaflet is loaded only on `/results` via `next/dynamic` (`results/page.tsx:9-12`).
- No images other than Leaflet assets; map tiles from `tile.openstreetmap.org` (count depends on zoom).

### 5.5 Caching

| What | Where | TTL |
|---|---|---|
| Mock prices per store×item (incl. negative "not stocked") | LRU/Redis | 900 s (`CACHE_TTL_PRICES`) |
| Mock promos per store | LRU/Redis | 900 s |
| PriceIL search (`/products/groups`) | LRU/Redis | 3,600 s |
| PriceIL product/group details | LRU/Redis | 86,400 s |
| PriceIL `/basket/compare` and `/basket/total` | LRU/Redis | 900 s, key = basket refs (quantities not part of key) |
| Store-address geocodes | SQLite `geocode_cache` | permanent |
| Last comparison result | browser localStorage | until next compare / version change |
| CORS preflight | browser | 86,400 s |
| **Not cached:** user `/v1/geocode` lookups (every search hits Nominatim, `app.ts:184-193`); compare results themselves (each compare re-runs engine; cheap); `/v1/clubs` (mock: in memory anyway) | | |
- No HTTP cache headers on API responses; no CDN. LRU cache is per process and lost on restart.

### 5.6 Inefficiencies found (file:line)
1. **Sequential breakdown batches** — `compare/service.ts:355-376`: `while` loop awaits each batch before planning the next; combined with the client token bucket (20/min free, 2 concurrent, `providers/priceil/client.ts:177-179`) this is the main cause of 25–60 s compares.
2. **No overall compare deadline** — a PriceIL call may take up to 15 s × 5 attempts plus backoff and up to 60 s 429 waits (`client.ts:242-288`); the web `fetch` has no timeout (`api-client.ts:45`).
3. **Search shares the PriceIL budget with compare** — every debounced keystroke on a new query is a PriceIL request (`price-data.ts:43`, `priceil-provider.ts:332-335`), drawing from the same 20/min bucket.
4. **Sequential registry resolves in search** — `cache/price-data.ts:44-45` (`for … await this.registry.resolve(it)`), one DB round-trip per hit.
5. **Per-row upserts** in store sync — `repos/stores.ts:102-113` (~2,000 individual statements inside one transaction; acceptable on SQLite but O(n) round trips).
6. **`coverage()` full scan** — `repos/stores.ts:216-221` calls `near(..., 25,000 km, 1)` = loads and computes distance for every store, plus a GROUP BY over all stores; runs on every "no stores in range" compare.
7. **Unpaginated lists** — `GET /v1/baskets` returns all baskets (`app.ts:249`); `unlocatedOfChains(..., 1000)` (`compare/service.ts:164`).
8. **Repeated linear searches** in hot loops — `basket.find(...)` inside per-item loops (`compare/service.ts:422, 440, 446`); negligible at current basket sizes.
9. **Duplicate requests in dev** — React StrictMode doubles `/clubs`, `/settings`, `/baskets` in dev (visible in log); not in production.
10. **User geocoding uncached and on the 1 req/s Nominatim client** (`geocode/geocoder.ts:29`; `app.ts:184`).
11. **Zod schemas shipped to every page** (5.4).

### 5.7 Rate limits / timeouts configured
Global API limit 120 req/min per IP; compare 30 req/min (`app.ts:105,198`). PriceIL: 20 req/60 s (free) or 500 (key), 2 concurrent, timeout 15 s, 4 retries (`env.ts:31-37`). Nominatim 1 req/s, timeout 6 s, 2 retries. Google 20 req/s, 5 s. Browser geolocation timeout 10 s. JWT expiry 90 days. Promo search 500 ms/store, 2.5 s/request.

---

## 6. Accessibility audit

### 6.1 Automated (axe-core 4.10.2, WCAG 2.0/2.1/2.2 A+AA + best practices, mobile viewport, demo data)
| Page | Violations |
|---|---|
| `/` with 3 items | 0 |
| `/location` | 0 |
| `/results` | 1 serious: `link-in-text-block` — Leaflet attribution link contrast 2.55:1 (third-party map control) |
| `/store/0` | 0 |
| `/account` | 0 |
No ESLint / `eslint-plugin-jsx-a11y` is configured (Next build reports no lint step config). Lighthouse a11y score: UNKNOWN — not run.

### 6.2 Manual findings (facts)
- **Labels:** search input has `aria-label`; qty buttons have `aria-label` "הפחת"/"הוסף"/"הסר" **without the product name** (`page.tsx:141-145`), so a screen reader hears "הוסף, הוסף, הוסף…". Address input and basket-name input have only a placeholder (no label) (`location/page.tsx:87-94`, `page.tsx:152-158`). Club and unknown-location checkboxes are wrapped in `<label>` (OK). Account inputs are wrapped in labels (OK).
- **Live regions:** loading uses `role="status"` (`results/page.tsx:85`); error notices on Results mismatch use `role="alert"`; other errors (search, location, account, save) are plain `div`s — not announced.
- **Prices for screen readers:** totals are bare text like "₪18.90" with no context label; rank is a visual circle with just a digit; badges are text (OK).
- **Map:** Leaflet markers are focusable `div`s whose accessible name is just "1"…"5"/"●"; the map adds **9 tab stops** before the first result card (tab order on desktop: "רענון" → map container → 6 markers → zoom in/out → Leaflet link → first card). No skip link anywhere. Map popups contain only the store name.
- **Focus:** browser default focus outlines are kept (no `outline:none` in CSS). No focus management on route change or after a compare completes (focus stays on the clicked element / body). No modals exist (no focus-trap concerns).
- **Disabled link:** "המשך למיקום והעדפות" uses `aria-disabled` + `pointer-events:none` (`globals.css:51`) — still activatable by keyboard Enter.
- **Contrast (computed):** body/muted text 4.97:1 on white, 4.64:1 on page background; grey badge 4.42:1 (12 px text — **below 4.5:1**); warn 5.20, club 7.02, ok 5.11, info 5.57, err 6.05; primary button 5.39. Input borders #e3e6eb on white **1.25:1** (WCAG 1.4.11 asks 3:1 for component boundaries). Disabled primary button ≈2.2:1.
- **Color alone:** warning/club/ok badges also carry text (OK). Rank circles all the same color.
- **Touch targets (mobile 390 px, < 44×44 px):** top-nav links 17–45 × 21 px (the "סל" link is **17×21 px**); qty −/+ 32×32; ✕ 35×34; "הוספה" 69×34; checkboxes 13×13 (label text enlarges the hit area); range sliders 16 px tall; `<summary>` "פירוט הציון" 20 px tall; Leaflet zoom 30×30.
- **Font scaling:** all sizes in `px` (`globals.css`: 12–22 px). Browser zoom works; user font-size preference is not honored. Viewport allows pinch zoom (`layout.tsx:11`, no `maximum-scale`).
- **RTL:** `dir="rtl"` on `<html>`; logical properties used for some margins (`marginInlineStart`); numbers isolated as LTR. Leaflet controls stay on the left (LTR library defaults). Explanation strings mix "2º" ordinal; `₪` placed before numbers. Arrow "←" in "המשך למיקום והעדפות ←" points left = forward in RTL (correct). English strings leak to users: API error messages (e.g. "Email already registered", "Invalid request", "Internal server error"), Leaflet "Zoom in/out", attribution.

---

## 7. Feature inventory and discoverability

| Feature | Location | Taps from home | Onboarding / hint | Usage data |
|---|---|---|---|---|
| Product search (name/barcode) | `/` | 0 | placeholder text | none |
| Add / qty / remove | `/` | 1 | none | none |
| Weighted items (0.5 kg steps) | `/` | 1 | "ק״ג" badge | none |
| Save named basket | `/` (only after ≥1 item) | ~2 | none | 0 baskets in DB |
| Load / delete saved basket | `/` (section hidden when none) | 1 | none | — |
| GPS location | `/location` | 1 | none | — |
| Address/city search | `/location` | 1 | placeholder | — |
| Radius 1–30 km | `/location` | 1 | value in heading | — |
| Price ↔ distance weight | `/location` | 1 | end labels only | — |
| Loyalty clubs | `/location` | 1 | one-line note; **absent with real data** | — |
| Include unknown-location stores | `/location` | 1 | paragraph | — |
| Borrowed-price threshold | `/location` | 1 | paragraph | — |
| Compare | `/location` → `/results` | 2–3 | none | — |
| Map of results | `/results` | — | none | — |
| Score breakdown | `/results` (collapsed `<details>`) | +1 | none | — |
| Per-item store detail | `/store/n` | +1 | none | — |
| "Not found nearby" basket badge | `/` | — | `title` tooltip only | — |
| Register / login | `/account` | 1 | one sentence | 0 registered users |
| Demo-mode banner | `/results` | — | banner | — |

**Backend features not exposed in UI:** `GET /me/preferences` (preferences are saved but never read back, so they do not follow the user to another device), `PUT /baskets/:id` (cannot rename/update a saved basket), `GET /baskets/:id`, `GET /stores/near` (no "stores around me" view), `GET /v1/status` (store-loading progress is not shown in UI), `topN` up to 20 (UI fixed at 5), `radiusKm` up to 50 (UI max 30), `meta.sourceCalls`, `optimal:false` flag (never shown), `staleAfterHours`, `POST /auth/google` (501 stub), `registry.merge` (no admin UI), store location overrides (CLI only), position audit (CLI only).

**Settings persistence:** all preferences + basket + last result in `localStorage` (`gc_state_v1`) — per browser, survive reloads, **not** synced across devices (server copy is write-only). Saved baskets are server-side per account (anonymous token in localStorage; clearing storage loses access to them unless registered).

**Observations:** no onboarding, empty-state guidance is minimal, no tooltips (except one `title`). The bottom-of-page footer is the only place that says prices include VAT.

---

## 8. Quality and observability

- **Tests:** API: 27 test files, ~320 tests per `to_be_continue.md` (now `docs/history/worklog-2026-11-17.md`) (engine, promo, registry, stores, accounts, PriceIL client/contract/cities/streets/sizes/matching/full-basket, store sync, compare integration + perf, logging). E2E: 5 Playwright specs, 31 tests (`flow` 7, `results-shapes` 11, `states` 9, `unlocated-settings` 3, `priceil-live` 1). **Untested:** web unit logic (state/localStorage merge, formatting), the account page flow (register/login in browser), saved-basket load/delete in browser, geocode address search UI, accessibility (no axe in CI), visual/RTL regressions, performance budgets on the web, real-data compare latency (only a manual live test).
- **Logging:** pino; one line per request (`apps/api/src/logging.ts:46-55`); free-text queries logged as length + hash; a test forbids Hebrew in logs. JSON in production. Logs teed to `logs/api.log`, `logs/web.log` by `run.bat`.
- **Monitoring / error tracking / analytics:** **none** (no Sentry, no metrics endpoint, no product analytics, no events tracked). `GET /v1/health` and `/v1/status` exist.
- **TODO / FIXME / HACK:** none found in `apps/`, `packages/`, `scripts/` source.
- **Known open issues** (from `to_be_continue.md` (now `docs/history/worklog-2026-11-17.md`) "Still open"): 86 stores with no location; "תנובה חלב 3%" has no size; מיתרים and תל ציון cannot be audited. `docs/TECHNICAL.md` "Known limitations": Docker never run locally; Nominatim for dev only; promo optimiser bounds; no admin UI for merging duplicates.
- **Issue tracker:** UNKNOWN — the folder is not a git repository and no tracker link exists.

---

## Top 15 observations (ranked by likely user impact)

1. **Real-data comparison takes 12 s median, 25–60 s cold** — PriceIL free tier (20 req/min, 2 in flight) and sequential breakdown batches; `compare/service.ts:355-376`, `providers/priceil/client.ts:177-179`; log evidence 25.0 s / 27.4 s / 59.7 s.
2. **Nothing is shown until the whole comparison finishes** (no streaming/partial results; previous result hidden) — `results/page.tsx:84-92,115`.
3. **No timeouts end-to-end** — web `fetch` has no abort (`api-client.ts:45`) and server compare has no deadline; worst case is minutes of spinner.
4. **Loyalty clubs and promotions do not exist with real data** — the core "club prices" promise only works in demo mode (`GET /v1/clubs` → `[]`, `meta.promotionsIncluded=false`).
5. **Product search on real data is 2–4.4 s on a cache miss** and consumes the same 20/min PriceIL budget as comparisons — `price-data.ts:43-45`.
6. **First result needs ≈9 taps over 3 screens**, and changing any preference (clubs, radius) needs a manual re-compare — `location/page.tsx:75-77`.
7. **Ranking by "score" can put a cheaper store below a pricier one**, explained only in prose and a collapsed breakdown — `engine/scoring.ts:18`, `rank.ts:37-46`.
8. **Results do not show which basket/location/radius they belong to**, and the cached result is shown on return without a "prices from X minutes ago, refresh?" prompt — `results/page.tsx:271-273`.
9. **Small touch targets on mobile** — nav links 17–45×21 px, qty buttons 32×32, summary 20 px tall — `globals.css:29,53`.
10. **Screen-reader ambiguity** — "הוסף/הפחת/הסר" buttons lack the product name; unlabeled address and basket-name inputs; map markers named only "1"–"5" and add 9 tab stops with no skip link — `page.tsx:141-145`, `location/page.tsx:87`, `ResultsMap.tsx:28-37`.
11. **English error messages shown to Hebrew users** (auth, validation, 500) — `app.ts:88,93,228,237`.
12. **Account page has no logged-in state or logout**, and preferences never sync back from the server — `account/page.tsx`, `getPreferences` unused.
13. **Location page mixes core inputs with technical data-quality controls** (borrowed-price ratio, unknown-location stores) in long technical Hebrew; "compare" disabled without a reason when location is missing — `location/page.tsx:165-218`.
14. **Store-detail URLs are array indexes into local storage** (`/store/0`), not shareable or stable; no navigation/directions link — `store/[index]/page.tsx:14-15`.
15. **Low-contrast component borders (1.25:1) and grey badges (4.42:1), px-only font sizes** — `globals.css:8,41,57`.

---

### Measurement artifacts
Scripts and raw outputs were kept in a local temporary folder (not part of the repository): `bench.mjs` (API latency), `flows.cjs` + `flows.json` (browser flows, axe, touch targets, tab order), `dbstats.cjs` (read-only DB counts), `results-mobile.png` (full-page mobile screenshot of results).
