# Grocery Compare (Israel) — Grocery price comparison

Build a grocery basket, say where you are, and the app tells you **which single supermarket near you** sells the whole basket
for the best price, weighing the total price against the distance (and, in demo mode, promotions and loyalty-club discounts).
The UI is in Hebrew (right-to-left). All business logic runs on the API; the website only sends the basket, the location and
the preferences, and shows the result.

Detailed technical reference (comparison rules, store placement, data-quality notes, every setting): [docs/TECHNICAL.md](docs/TECHNICAL.md).
System audit this improvement plan is based on: [docs/SYSTEM_DISCOVERY_REPORT.md](docs/SYSTEM_DISCOVERY_REPORT.md).
Out-of-scope items: [docs/BACKLOG.md](docs/BACKLOG.md). API error codes: [docs/ERROR_CODES.md](docs/ERROR_CODES.md).
Screenshots of every page before the improvements: [docs/screenshots/v0](docs/screenshots/v0/README.md).

## Status

Current version: **v0.1.1 (Phase 1 + fix)** — a comparison answers as soon as every store has answered, failed once or is known
to be failing, and never waits longer than a 15 s budget (partial results instead); every request has a timeout, and every error is
shown in Hebrew. See the Phase log below.

## Architecture

- **Web app:** Next.js 15 (15.5.29, App Router) + React 19, TypeScript; port **3000**; folder `apps/web`. Every page is a client
  component; state (basket, location, preferences, last result) is kept in the browser's `localStorage`. Map: Leaflet + OpenStreetMap tiles.
- **API:** Node.js ≥ 20, Fastify 5, Zod validation, OpenAPI docs at `/docs`; port **4000**; folder `apps/api`.
- **Shared schemas:** `packages/shared` (Zod request/response schemas and types used by both sides).
- **Database:** SQLite, single file `apps/api/data/grocery.db` (WAL mode). Tables: `chains`, `stores`, `products`, `products_fts`
  (Hebrew full-text search), `product_aliases`, `users`, `baskets`, `sync_state`, `geocode_cache`, `store_location_overrides`, `schema_migrations`.
- **Cache:** in-process LRU (default) or Redis when `REDIS_URL` is set.
- **Background:** no queue. An in-process store sync downloads the branch list on start and every 24 h and geocodes store addresses
  in the background. Prices are fetched **live during each comparison** and cached for 15 minutes.
- **Time limits:** each PriceIL request times out after 8 s (`PRICEIL_TIMEOUT_MS`). A comparison answers as soon as every store has
  answered, failed once, or is on the 60 s skip list; a store that failed once is retried in the background, never inside the user's
  request. 15 s (`COMPARE_BUDGET_MS`) is only the ceiling: then it answers with the stores priced so far. Stores without a final
  answer are listed as `pending` with `partial: true`. The web app waits the budget + 5 s, then shows a Hebrew timeout message with a retry button.
- **External services:** price provider **PriceIL** (`https://api.priceil.dev`, free plan, **20 requests/minute**); geocoding
  **Nominatim/OpenStreetMap** (or Google Geocoding with a key); map tiles from OpenStreetMap.
- **Tests:** Vitest (API, `apps/api`), Playwright end-to-end (`apps/e2e`). **Mobile:** none yet (`apps/mobile` holds only a plan).

```mermaid
flowchart LR
  B[Browser: Next.js web, Hebrew RTL] -- "REST /v1 (JSON, JWT)" --> API[apps/api Fastify]
  B -- map tiles --> OSM[(OpenStreetMap tiles)]
  API --> CS[CompareService + engine]
  CS --> DB[(SQLite grocery.db)]
  CS --> C[(LRU / Redis cache)]
  C -. miss .-> P{Price provider}
  P --> MOCK[Demo data]
  P --> PIL[(PriceIL API, 20 req/min)]
  SYNC[Store sync, every 24 h] --> DB
  SYNC --> GEO[(Nominatim / Google)]
```

## Running locally

### 1. What you need

- **Node.js 20 or newer**: download the LTS version from https://nodejs.org. Check with `node -v`.
- **pnpm 9 or newer** (the package manager): after installing Node, run `corepack enable` or `npm install -g pnpm`. Check with `pnpm -v`.
- Internet access, only for the **real prices** mode. The demo mode works offline.

You do **not** need Docker, a database server or Redis. The database is a single SQLite file that is created for you.

### 2. Start the app

**Option A: Windows, one double-click (easiest)**

1. Double-click **`run.bat`** in the project folder.
2. On the first run it installs the dependencies, creates `.env` from `.env.example` and creates the database. This takes a few minutes.
3. Two windows open, **Grocery API** and **Grocery Web**, and then your browser opens http://localhost:3000.

Keep the two windows open while you use the app: they show the live server output. The same output is saved in `logs\api.log` and `logs\web.log`.
**To stop:** double-click **`stop.bat`**. It stops only the processes on the app's two ports, not your other Node programs.

**Option B: any system, from a terminal**

```bash
pnpm install            # first time only
cp .env.example .env    # first time only (Windows cmd: copy .env.example .env)
pnpm db:setup           # first time only: creates the database
```

Then start the two servers, each in its **own** terminal:

```bash
pnpm dev:api            # terminal 1: API on http://localhost:4000 (API docs: http://localhost:4000/docs)
pnpm dev:web            # terminal 2: website on http://localhost:3000
```

Open http://localhost:3000. Stop each server with `Ctrl+C`.

**Option C: Docker**

```bash
cp .env.example .env
docker compose up --build
```

### 3. Using the app

1. **Build your basket** (main page, "בנו את הסל"): search for products by name or barcode, add them, and set the quantities
   (weighed products are in kg). You can save a basket and load it later.
2. **Location and preferences** ("מיקום והעדפות"): press "📍 השתמשו במיקום שלי", or search for an address or a city.
   Choose the search radius and how much distance matters compared to price ("המחיר הנמוך ביותר" ↔ "הכי קרוב").
   Two optional settings (real prices):
   - "לכלול גם סניפים שמיקומם לא ידוע": also check branches whose address is unknown in the source. They are listed
     separately under the main results, ranked by price only, marked "מיקום לא ידוע · אין נתוני מרחק", and not shown on the map.
   - "מחירים חריגים מסניף אחר": how strict the app is with prices copied from another branch of the chain (for example a
     case price shown for one bottle). The slider's range comes from the server settings.
3. **Results** ("תוצאות"): the stores near you that carry **every** item in the basket, best first, on a list and a map.
   Open a store to see the price of each item.
   - If no store nearby has the whole basket, the page names the items that block it. Enlarge the radius or remove those items.
   - "מיקום משוער" means the store's exact address is not known, so it is placed at its town centre.
4. **Account** ("חשבון") is optional: you can use everything without signing up; an account syncs saved baskets between devices.

### 4. Tests

```bash
pnpm test               # all unit and integration tests (no network needed)
pnpm typecheck          # TypeScript checks for every package
pnpm test:e2e           # browser end-to-end tests (first time: pnpm --filter @grocery/e2e exec playwright install chromium)
pnpm build              # production build
```

`pnpm test` also runs the browser tests. They start their own servers with demo data, but they **reuse** servers that are already
running on ports 3000/4000, so stop the app first (`stop.bat` or `Ctrl+C`), especially if it runs with real prices.

On a machine with little free memory (Chromium + the Next.js dev server can crash with `0xC0000142`), run them against a
production build instead, one file at a time:

```bash
NEXT_PUBLIC_API_URL=http://localhost:4000 pnpm --filter @grocery/web build
# terminal 1: demo-data API exactly as the tests expect
DATABASE_PATH=:memory: PRICE_PROVIDER=mock LOG_LEVEL=warn RATE_LIMIT_MAX=10000 COMPARE_RATE_LIMIT_MAX=10000 pnpm --filter @grocery/api start:dev
# terminal 2
pnpm --filter @grocery/web exec next start -p 3000
# terminal 3 (the tests reuse the two servers)
cd apps/e2e && npx playwright test tests/flow.spec.ts --workers=1     # then results-shapes, states, unlocated-settings, safety-net
```

### 5. Troubleshooting

| Problem | What to do |
|---|---|
| `run.bat` says Node.js or pnpm is missing or too old | Install / update them (step 1), close the window and run it again. |
| "port 4000 (or 3000) is already in use" | Another program uses the port. Run `stop.bat` (an old copy of the app may still run), or change `PORT` / `WEB_PORT` in `.env`. |
| The website says "לא ניתן להתחבר לשרת" (cannot reach the server) | The API is not running or crashed: look at the **Grocery API** window or `logs\api.log`. |
| "טוענים נתוני חנויות…" for a long time | Normal on the first start with real prices (see "Data source and limits"). `http://localhost:4000/v1/status` shows the progress. |
| "אין נתוני דמו באזור שבחרתם" | Demo mode only has stores in a few cities (Tel Aviv area, Petah Tikva, Jerusalem, Haifa and a few more). Pick one of them or switch to real prices. |
| A comparison is very slow or fails with real prices | The free PriceIL limit was reached; wait a minute and try again, or add a `PRICEIL_API_KEY`. |
| Start over with an empty database | Stop the app, delete the folder `apps/api/data`, then run `pnpm db:setup` (or `run.bat`, which recreates it). With real prices the stores are downloaded and located again. |
| A store is shown in the wrong place | Fix it by hand: `pnpm --filter @grocery/api store-override set <storeId> <lat> <lng>` (see docs/TECHNICAL.md, "Store locations"). |

### Project layout

```
apps/api        API server (Fastify, SQLite): src/engine = comparison logic, src/providers = price sources, migrations = database schema
apps/web        Website (Next.js)
apps/e2e        Playwright end-to-end tests
apps/mobile     Plan for a future mobile app
packages/shared Request/response schemas shared by the API and the website
docs            TECHNICAL.md, SYSTEM_DISCOVERY_REPORT.md, ERROR_CODES.md, BACKLOG.md, openapi.json
docs/screenshots  screenshots of every page, one folder per version (v0 = the first version, v0.0.0)
```

## Environment variables

All settings live in `.env` (copy it from `.env.example`, which explains every variable). After changing `.env`, restart the servers.
The most important ones:

| Name | Purpose | Example |
|---|---|---|
| `PRICE_PROVIDER` | `mock` = demo data, `priceil` = real prices | `mock` |
| `PORT` / `WEB_PORT` | Ports of the API and the website. If you change `PORT`, also change `NEXT_PUBLIC_API_URL` (`run.bat` does this for you). | `4000` / `3000` |
| `NEXT_PUBLIC_API_URL` | API address used by the browser (inlined at build time) | `http://localhost:4000` |
| `DATABASE_PATH` | SQLite file, relative to `apps/api` (`:memory:` for a throw-away run) | `./data/grocery.db` |
| `JWT_SECRET` | Token signing secret. **Change it** before putting the app anywhere public | long random string |
| `CORS_ORIGINS` | Allowed web origins | `http://localhost:3000` |
| `PRICEIL_API_KEY` | Optional PriceIL key: 500 instead of 20 requests/minute | empty |
| `PRICEIL_TIMEOUT_MS` | Timeout of one PriceIL request (each retry gets its own) | `8000` |
| `COMPARE_BUDGET_MS` | Longest a comparison waits for the price source before answering with the stores priced so far | `15000` |
| `GOOGLE_GEOCODING_KEY` | Optional: locate stores with Google instead of Nominatim (much faster first start) | empty |
| `REDIS_URL` | Optional shared cache instead of the in-memory LRU | `redis://localhost:6379` |
| `RATE_LIMIT_MAX` / `COMPARE_RATE_LIMIT_MAX` | API rate limits per minute (all routes / comparison) | `120` / `30` |
| `PRICEIL_MAX_BORROWED_PRICE_RATIO` | Default strictness for prices copied from another branch (0 = off) | `3` |
| `PRICEIL_MIN_BORROWED_PRICE_RATIO` / `PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT` | The range users can choose on the Location page | `1.5` / `10` |
| `MAX_UNLOCATED_STORES` | Stores with no known location checked per comparison, when a user asks for them | `3` |
| `COST_PER_KM`, `TRIP_MULTIPLIER`, `DISTANCE_WEIGHT_MAX` | Ranking: travel cost per km, round trip, maximum distance weight | `1.5`, `2`, `2` |

## Data source and limits

| Mode | What you get |
|---|---|
| `PRICE_PROVIDER=mock` | **Demo mode**: made-up stores and prices, with promotions and loyalty-club discounts, in a few cities; no internet needed. The results page says "מצב דמו". |
| `PRICE_PROVIDER=priceil` | **Real prices** from PriceIL: about 2,000 real branches across Israel. Promotions and club discounts are **not** included (the source does not provide them). |

- **Rate limit:** PriceIL free plan, 20 requests per 60 s (500 with `PRICEIL_API_KEY`). The API queues requests (at most 2 in flight) instead of failing.
  Identical requests in flight are shared. A store breakdown whose first attempt fails is retried in the background (those retries go
  only while a quarter of the window stays free, so they never hold up users' requests), and one that failed after all retries is
  skipped for 60 s.
- **Time budget:** a comparison answers as soon as every store resolved (answered, failed once, or skipped); `COMPARE_BUDGET_MS`
  (15 s) is the ceiling. On a cold cache, with failing stores or when PriceIL throttles, the answer is partial (`partial: true`,
  `pending` store ids) and the results page says so with a refresh button; the pending requests keep running, so a refresh a little
  later is complete. Partial answers never call an item "not found nearby".
  A cold comparison uses about 6–13 requests.
- **Cache TTLs:** basket comparisons and store breakdowns 15 min; product searches 1 h; product details 24 h; store-address geocodes permanently (SQLite).
- **Refresh:** branches are re-synced on start and every 24 h. Prices are not stored; they are fetched during each comparison.
- **First start with real prices:** the branch list is downloaded and placed at city centres within a few minutes (until then the results
  page shows "טוענים נתוני חנויות…" and retries by itself). Street addresses are then geocoded in the background (about 35 minutes the first time with Nominatim).
- **Known gaps:** 86 of 1,968 branches have no known location; 619 are placed only at their city centre ("מיקום משוער"); many real prices are
  matched by product name or borrowed from another branch of the chain (labelled in the store detail); real prices carry no update time.

## Performance (measured)

Measured with `apps/e2e/scripts/measure.mjs` (see the header of that file for how to run it) on a local Windows machine, against a
production web build and an API started with `COMPARE_RATE_LIMIT_MAX=1000 RATE_LIMIT_MAX=1000`. Times are p50 / p95 (n in brackets).
Real-data uncached comparisons are limited to 3 runs and UI comparisons to 2 (free PriceIL plan, 20 requests/minute), so their p95 is
indicative only. Map tiles are not timed.

Command: `pnpm measure -- --demo --api <api url> --web <web url>` (or `--real`).

| Action | Baseline v0.0.0 — demo | Baseline v0.0.0 — real | v0.1.0 — real | **Current v0.1.1 — demo** | **Current v0.1.1 — real** | How measured |
|---|---|---|---|---|---|---|
| Product search (API) | 6 / 13 ms (3) | 2.24 / 2.34 s (3, cache miss) | 2.54 / 2.78 s | 6 / 12 ms | 2.24 / 2.42 s | measure.mjs |
| Compare 3 items, uncached (API) | 30 / 56 ms (8) | **39.3 / 49.1 s** (3; 31 PriceIL requests) | 15.0 / 15.0 s (all partial) | 9 / 31 ms | **15.0 / 15.0 s** (3, all partial) | measure.mjs |
| Compare 3 items, repeat (API) | 13 / 17 ms (10) | 14 / 16 ms (5) | 15.0 / 15.0 s (partial) | 8 / 13 ms | **12 / 15 ms** (5) | measure.mjs |
| Add product to basket (tap → line shown) | 59 / 157 ms (10) | 54 / 98 ms (5) | 56 / 80 ms | 57 / 72 ms | 54 / 85 ms | measure.mjs |
| Remove product (tap → line gone) | 54 / 69 ms (10) | 58 / 61 ms (5) | 45 / 55 ms | 43 / 54 ms | 45 / 58 ms | measure.mjs |
| Set location with GPS (tap → selected) | 67 / 151 ms (10) | 65 / 160 ms (5) | 52 / 130 ms | 49 / 117 ms | 50 / 133 ms | measure.mjs |
| Change radius + compare, repeat (tap → results shown) | 157 / 269 ms (10) | 134 ms / **25.6 s** (2) | 15.1 / 15.1 s | 117 / 240 ms | **115 / 115 ms** (2) | measure.mjs, warmed |
| Toggle a loyalty club + compare | 144 / 186 ms (10) | n/a (no clubs in real data) | n/a | 126 / 156 ms | n/a | measure.mjs |
| Compare again (tap "רענון" → results) | 117 / 165 ms (10) | 144 / 213 ms (5) | 15.1 / 15.2 s | 100 / 154 ms | **68 / 121 ms** (5) | measure.mjs, warmed |
| Page load `/` (LCP) | 92 / 100 ms | 76 / 108 ms | 56 / 68 ms | 60 / 72 ms | 56 / 64 ms | measure.mjs |
| Page load `/location` (LCP) | 100 / 120 ms | 88 / 108 ms | 68 / 104 ms | 68 / 76 ms | 68 / 72 ms | measure.mjs |
| Page load `/results`, saved result (LCP) | 208 / 232 ms | 160 / 168 ms | 128 / 128 ms | 140 / 148 ms | 96 / 112 ms | measure.mjs |
| Page load `/store/0` (LCP) | 184 / 288 ms | 136 / 160 ms | 116 / 132 ms | 112 / 140 ms | 116 / 120 ms | measure.mjs |
| Page load `/account` (LCP) | 92 / 104 ms | 64 / 76 ms | 56 / 68 ms | 60 / 76 ms | 56 / 68 ms | measure.mjs |

**Reading the real-data columns.** v0.1.0 (measured 2026-12-01 13:15 UTC, PriceIL failing about half of the store requests) capped every
comparison at the 15 s budget, but a repeat also waited the full budget while a failing store was retried. v0.1.1 (measured 14:05 UTC)
answers as soon as every store has answered, failed once or is on the skip list: repeats take 12 ms in the API and 68–115 ms in the
browser, versus 15 s in v0.1.0. They are often **partial**: on the free plan only 11 store breakdowns succeeded during the whole run, so
stores that had not answered yet are listed as pending (the warm-up never reached a complete answer in 5 tries). A **cold** comparison
still ends at the 15 s ceiling: its requests wait in the 20-per-minute queue behind requests of earlier comparisons (see docs/BACKLOG.md;
Phase 2). The baseline 14 ms repeat was measured on a run where every store answered; with failing stores the old code waited for every
retry. From v0.1.1 the UI rows are measured as true repeats (the script warms the exact basket and radii first; v0.1.0 UI rows were
partly cold because of a basket mismatch in the script).

Earlier numbers from the system audit ([docs/SYSTEM_DISCOVERY_REPORT.md](docs/SYSTEM_DISCOVERY_REPORT.md)): real-data compare median 11.7 s,
max 59.7 s (server log, 9 requests); cold home page on a throttled phone (4× CPU, 1.6 Mbps): LCP 864 ms; first-load JavaScript per
route 122–129 kB (+149 kB Leaflet on Results).

## Feature status

| Feature | Status | Notes |
|---|---|---|
| Product search (name / barcode) | Working | 10 results per query |
| Basket, quantities, weighed items | Working | stored in the browser |
| Saved baskets | Working | per account (anonymous accounts included) |
| Location: GPS or address search | Working | Nominatim by default |
| Ranking: price + travel cost | Working | single store that carries the whole basket; one combined score |
| Loyalty clubs | **Demo only** | the real data source has no club prices |
| Promotions | **Demo only** | the real data source has no promotions |
| Results map | Working | Leaflet + OpenStreetMap |
| Store detail (per item) | Working | |
| Account: register / login | Working | no logout button, no logged-in indicator |
| Error messages | Working | Hebrew text for every error code, generic Hebrew fallback ([docs/ERROR_CODES.md](docs/ERROR_CODES.md)) |
| Preferences sync across devices | **Not working** | saved to the server, never read back |
| Auto-refresh when settings change | Not implemented | press "השוואת חנויות" again |
| Timeouts / partial results | Working | answers as soon as every store resolved; 8 s per PriceIL request, 15 s ceiling per comparison, failing stores retried in the background; client waits budget + 5 s; partial-results banner; skeleton loaders |
| Ranking modes, partial baskets | Not implemented | planned for Phase 4 |
| Mobile app | Not implemented | plan in `apps/mobile/README.md` |

## Accessibility status

- **axe-core 4.10.2** (WCAG 2.0/2.1/2.2 A + AA and best practices, mobile viewport, demo data): `/` 0, `/location` 0, `/store/0` 0,
  `/account` 0 violations; `/results` 1 serious (`link-in-text-block`: the map attribution link, contrast 2.55:1).
- **Manual findings:** touch targets below 44×44 px (top navigation links down to 17×21 px, basket +/− 32×32); basket +/−/✕ labels
  do not include the product name; address and basket-name inputs have no label; the map adds 9 keyboard stops before the first result
  and there is no skip link; grey badges 4.42:1 and input borders 1.25:1 contrast; font sizes in px. (Fixed in Phase 1: server error messages no longer appear in English.)
- Details: section 6 of [docs/SYSTEM_DISCOVERY_REPORT.md](docs/SYSTEM_DISCOVERY_REPORT.md).

## API

All endpoints are under `/v1`; interactive docs at `http://localhost:4000/docs`, OpenAPI file `docs/openapi.json`.
Errors use `{ "error": { "code", "message" } }` with a stable code; the list and HTTP statuses are in [docs/ERROR_CODES.md](docs/ERROR_CODES.md).

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /health`, `GET /status` | – | health check; store-data readiness and geocoding progress |
| `GET /products/search?q=` | – | product autocomplete by name or barcode |
| `GET /clubs`, `GET /settings` | – | loyalty clubs; user-adjustable setting ranges and the comparison budget (`compare.budgetMs`) |
| `GET /stores/near`, `GET /geocode?q=` | – | stores in a radius; address → coordinates |
| `POST /baskets/compare` | – | basket + location + radius + preferences → ranked single-store options; `partial` + `pending` when the time budget runs out |
| `POST /auth/anonymous`, `/auth/register`, `/auth/login` | – / Bearer | anonymous start; register (upgrades the anonymous account); login |
| `GET/POST /baskets`, `GET/PUT/DELETE /baskets/:id` | Bearer | saved baskets |
| `GET/PUT /me/preferences` | Bearer | saved preferences |

## Phase log

| Date | Phase | Branch | Tag | Summary |
|---|---|---|---|---|
| 2026-12-01 | 0 | main | v0.0.0 | Baseline import into git; no application changes. Real-data compare median 11.7 s (max 59.7 s); demo compare p50 9–21 ms |
| 2026-12-01 | 1 | feature/01-safety-net | v0.1.0 | Time budget (8 s per PriceIL request, 15 s per comparison) with partial results; stable error codes shown in Hebrew; client timeouts; skeleton loaders; measure script; first-version screenshots. Real uncached compare 39.3 s → 15.0 s (partial, PriceIL flaky during the run); demo unchanged within noise |
| 2026-12-01 | 1 (fix) | fix/early-partial-response | v0.1.1 | A comparison answers as soon as every store answered, failed once or is on the skip list; failing stores are retried in the background, yielding to users' requests; measure script measures true repeats; screenshots moved to docs/screenshots/v0. Real repeat compare 15.0 s → 12 ms (API), 15.1 s → 68 ms (UI, often partial); cold still 15 s (Phase 2) |
