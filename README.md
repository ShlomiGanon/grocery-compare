# Grocery Compare (Israel) — Grocery price comparison

Build a grocery basket, say where you are, and the app tells you **which single supermarket near you** sells the whole basket
for the best price, weighing the total price against the distance (and, in demo mode, promotions and loyalty-club discounts).
The UI is in Hebrew (right-to-left). All business logic runs on the API; the website only sends the basket, the location and
the preferences, and shows the result.

Architecture and data flow: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Every endpoint: [docs/API.md](docs/API.md) (error codes:
[docs/ERROR_CODES.md](docs/ERROR_CODES.md)). Detailed technical reference (comparison rules, store placement, data-quality notes, every
setting): [docs/TECHNICAL.md](docs/TECHNICAL.md). What changed per release: [CHANGELOG.md](CHANGELOG.md). Work after v1.0.0:
[docs/BACKLOG.md](docs/BACKLOG.md). System audit this improvement plan is based on: [docs/SYSTEM_DISCOVERY_REPORT.md](docs/SYSTEM_DISCOVERY_REPORT.md).
Loyalty-club data per chain (what the real source supplies, what the demo does): [docs/CLUBS_DATA.md](docs/CLUBS_DATA.md).
Screenshots of every page before the improvements: [docs/screenshots/v0](docs/screenshots/v0/README.md).

## Status

Current version: **v1.0.2** (v1.0.0 was the release, Phase 9; v1.0.1 added the database guard and daily backups; v1.0.2 a backlog
cleanup). In progress: **v1.1.0** (Phase 10), promotions and club prices from the chains' price-transparency files, in its 3-day
unattended run. Next: Phase 11 (fast, source-independent comparison, v1.2.0) and Phase 12 (Expo app, v1.3.0). Branches, the work
queue, the machines and what waits on the owner: **[docs/STATUS.md](docs/STATUS.md)**, updated with every merge. What changed in
every release: [CHANGELOG.md](CHANGELOG.md) and the Phase log below.

**Documentation:** [docs/README.md](docs/README.md) is the index and reading order (status, setup, contributing, plan, decisions,
runbook, glossary). New machine: [docs/SETUP.md](docs/SETUP.md) (`scripts\setup-windows.bat`; on a restricted network or without
administrator rights it installs Node.js and gitleaks per-user, without winget). Coding agents: [AGENTS.md](AGENTS.md)
(entry point) and [docs/AGENT_SETUP.md](docs/AGENT_SETUP.md) (one-time agent setup).

### Sensitive data

The repository is private and treated as public: no `.env` files, API keys or tokens, real databases or their backups, logs,
session data, users' personal data or private portal credentials are ever committed. A tracked pre-commit hook
(`bash scripts/install-hooks.sh`) blocks secrets and forbidden paths, `scripts/hygiene.sh` scans the whole history with gitleaks
(`.gitleaks.toml`) before every merge and push, and the CI `secrets` job runs the same scan on GitHub. Rules and what to do if a
secret slips in: [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md#sensitive-data).

## Journeys

Taps from opening the app to results on screen, demo data, phone size; counted by `apps/e2e/scripts/taps.spec.ts` (a tap = a
pointer press, including a tap into a text field; typing is not counted). The browser's own location-permission prompt is outside
the page and listed separately. Same script, same API, production builds of v0.6.0 (before) and v0.7.0 (after).

| Journey | v0.6.0 | v0.7.0 |
|---|---|---|
| New user → first results, device location | 5 (+1 browser prompt): tap the search field, add a product, "המשך למיקום והעדפות", "השתמשו במיקום שלי", "השוואת חנויות" | **1** (+1 browser prompt): "השתמש במיקום שלי" (sample basket already in) |
| New user → first results, address | not measured (the script drives the device-location path of v0.6.0) | **2**: tap the address field, "חיפוש" (a single match is taken at once) |
| Returning user → results | 1: the home page was the basket, "תוצאות" | **0**: results on the home page, compared again only when older than 15 min |

The v0.6.0 new-user count is the least the old flow allows, with a one-product basket; v0.7.0 starts with a sample
basket (4 products on demo data; 5 curated staples on real data). Acceptance (Phase 7): returning 0 taps, new user ≤ 3: met, and checked by the script.

## Architecture

- **Web app:** Next.js 15 (15.5.29, App Router) + React 19, TypeScript; port **3000**; folder `apps/web`. Every page is a client
  component; state (basket, location, preferences, last result) is kept in the browser's `localStorage`; the preferences (with the last
  and recent places) are also saved on the server per account (`/me/preferences`). Map: Leaflet + OpenStreetMap tiles.
  With real prices the results page reads the comparison as a stream and shows stores as they arrive.
- **API:** Node.js ≥ 20, Fastify 5, Zod validation, OpenAPI docs at `/docs`; port **4000**; folder `apps/api`.
- **Shared schemas:** `packages/shared` (Zod request/response schemas and types used by both sides).
- **Database:** SQLite, single file `apps/api/data/grocery.db` (WAL mode). Tables: `chains`, `stores`, `products`, `products_fts`
  (Hebrew full-text search), `product_aliases`, `users`, `baskets`, `sync_state`, `geocode_cache`, `store_location_overrides`,
  `price_cache`, `fetch_jobs`, `compare_log`, `schema_migrations`.
- **Price cache (real prices):** every price PriceIL returns is stored per (store, product) in `price_cache`, with its match kind
  (exact / by name / borrowed from another branch / not carried) and fetch time. A comparison reads the cache first; stale prices
  (older than 6 h) are shown and refreshed in the background (stale-while-revalidate). Design and measurements: [docs/PRICEIL_NOTES.md](docs/PRICEIL_NOTES.md).
- **Request queue:** every PriceIL request goes through one prioritized queue in the API: the comparison a user is waiting for first,
  retries next, background refresh last. At most 18 requests per rolling minute (the server allows 20), at most 2 in flight, background
  work never takes the last slot or the last quarter of the window, and the requests of a comparison that has answered drop to
  background priority. A token is spent at the moment a request is sent.
- **Background refresh:** a scheduler in the API keeps the cache warm in the order of expected user value: baskets users compared in the
  last 30 days in the areas they used (recent and frequent first), then the popular baskets of [data/popular-baskets.json](data/popular-baskets.json).
  Fetch jobs live in `fetch_jobs`; `GET /v1/status` shows the cache size and the queue.
- **Other caches:** in-process LRU (default) or Redis when `REDIS_URL` is set, for raw PriceIL answers (search, products, breakdowns).
- **Store sync:** the branch list is downloaded on start and every 24 h; store addresses are geocoded in the background.
- **Time limits:** each PriceIL request a user waits for times out after 8 s (`PRICEIL_TIMEOUT_MS`), background requests after 30 s.
  A comparison answers as soon as every store it considers has answered, failed once, or is on the 60 s skip list; 15 s
  (`COMPARE_BUDGET_MS`) is only the ceiling. Stores without a final answer are listed as `pending` with `partial: true`. The web app
  waits the budget + 5 s, then shows a Hebrew timeout message with a retry button.
- **External services:** price provider **PriceIL** (`https://api.priceil.dev`, free plan, **20 requests/minute**); geocoding
  **Nominatim/OpenStreetMap** (or Google Geocoding with a key); map tiles from OpenStreetMap.
- **Tests:** Vitest (API, `apps/api`), Playwright end-to-end (`apps/e2e`). **Mobile:** none yet (`apps/mobile` holds only a plan).

```mermaid
flowchart LR
  B[Browser: Next.js web, Hebrew RTL] -- "REST /v1 + GET /v1/compare/stream (SSE)" --> API[apps/api Fastify]
  B -- map tiles --> OSM[(OpenStreetMap tiles)]
  API --> CS[CompareService + engine]
  CS -- "1. read" --> PC[(price_cache, SQLite)]
  CS -- "2. misses, within 15 s" --> F[PriceFetcher]
  CS -- "3. rest of the area" --> J[(fetch_jobs)]
  R[PriceRefresher: plans every 10 min, by user value] --> J
  R --> F
  F --> Q{{Prioritized queue: user > retry > background, 18/min, 2 in flight}}
  Q --> PIL[(PriceIL API, 20 req/min)]
  F -- every answer, late ones too --> PC
  CS --> DB[(SQLite: stores, products, accounts)]
  P[Demo data provider] --> CS
  SYNC[Store sync, every 24 h] --> DB
  SYNC --> GEO[(Nominatim / Google)]
```

### Database migrations

Migrations are plain SQL files in `apps/api/migrations` (`001_init.sql` … `007_price_cache.sql`). They run automatically, in name
order and each in a transaction, whenever the API starts (and with `pnpm db:setup`); applied ones are recorded in `schema_migrations`.
`007_price_cache.sql` (Phase 2) adds `price_cache` (key `(store_id, product_id)`, indexes on `fetched_at` and `product_id`),
`fetch_jobs` (key `(store_id, basket_hash)`, index on `(status, next_run_at, priority)`) and `compare_log` (index on `compared_at`).
Nothing else changes; an existing database upgrades on the next start and the cache fills from there.

### Database backups

The API copies its database file once a day into `apps/api/data/backups/` (git-ignored, like the rest of `apps/api/data/`), as
`grocery-YYYYMMDD-HHMMSS.db`, and keeps the newest 7. It checks every hour whether the newest backup is older than 24 hours, so an
API that was stopped or a machine that slept catches up on the next start. The copy is SQLite's online backup: consistent, taken
while the API keeps running. Nothing is backed up for `DATABASE_PATH=:memory:`. Settings: `DB_BACKUP_ENABLED`,
`DB_BACKUP_INTERVAL_HOURS`, `DB_BACKUP_KEEP`.

```bash
pnpm db:backup       # one backup now (also while the API runs), then the oldest beyond DB_BACKUP_KEEP are deleted
```

To restore one: stop the API, delete `grocery.db`, `grocery.db-wal` and `grocery.db-shm` in `apps/api/data`, copy the backup there
as `grocery.db`, and start the API again.

### Demo data never overwrites real data

The demo data source (`PRICE_PROVIDER=mock`) syncs its own 55 stores into the database it opens and removes every other store. So
the API **refuses to start in demo mode on a database that holds real price-source data**: stores outside the demo set, the store-sync
markers of a real source, or cached real prices. It exits with a message that says what it found and what to do: use
`DATABASE_PATH=:memory:` (or another file) for demo runs, or set `DEMO_ALLOW_REAL_DB=1` to replace the real data on purpose. A
database that only ever held demo data starts as before. The e2e suite, the measurement scripts and `scripts/ci-local.sh` all start
their API with `DATABASE_PATH=:memory:`.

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

The home page is the comparison (Phase 7).

1. **First visit:** one card asks where to look, with two equal options: "השתמש במיקום שלי" (the browser asks for the location
   only when you tap it, never on page load) or an address / city field. A sample basket of everyday products is already filled
   in, and the comparison starts the moment a location exists. The default radius is 5 km.
2. **Returning:** with a saved location the comparison runs by itself when the app opens (a result younger than 15 minutes for
   the same settings is shown as it is). The bar shows the area ("תל אביב-יפו · 5 ק״מ") with **"שינוי"**, which opens the location
   sheet: device location, address search, the **last 3 places** (one tap switches back) and the radius.
3. **Results:** the stores near you that carry **every** item in the basket first, on a list and a map, ordered by the mode you
   pick at the top:
   - **הכי זול** (default): the lowest basket total first; equal totals go by distance.
   - **הכי קרוב**: the nearest store first; equal distances go by total.
   - **משוקלל**: total plus the cost of the trip, weighted by the distance slider in "העדפות".

   Each card has one line comparing it with the others, e.g. "+₪12 מהזול ביותר · +3 ק״מ מהקרוב ביותר".
   Stores that lack some items come **after** every full basket, in their own group, marked "N מתוך M מוצרים לא זמינים"; their
   total ("סכום חלקי") covers the available items only and is never ranked against a full basket (server setting
   `SHOW_PARTIAL_STORES`, default on). Open a store to see the price of each item.
   - Changing the basket, place, radius, clubs or mode updates the results by itself; the old results stay on screen, dimmed,
     until the new ones arrive. "רענון" compares again.
   - If no store nearby has the whole basket, the page names the items that block it. Enlarge the radius or remove those items.
   - "מיקום משוער" means the store's exact address is not known, so it is placed at its town centre.
4. **Basket** ("סל", `/basket`): search for products by name or barcode, add them, set the quantities (weighed products are in
   kg); save a basket and load it later. Any change makes the basket yours (it is no longer the sample).
5. **Preferences** ("העדפות", `/location`): location and radius, loyalty clubs, how much distance matters compared to price
   (orders the results only in "משוקלל"), and two optional settings for real prices:
   - "לכלול גם סניפים שמיקומם לא ידוע": also check branches whose address is unknown in the source. They are listed
     separately under the main results, ranked by price only, marked "מיקום לא ידוע · אין נתוני מרחק", and not shown on the map.
   - "מחירים חריגים מסניף אחר": how strict the app is with prices copied from another branch of the chain (for example a
     case price shown for one bottle). The slider's range comes from the server settings.
6. **Account** ("חשבון") is optional. Preferences (ranking mode, radius, clubs, last and recent places, the other settings) are
   saved to the server automatically, also for anonymous use. Signing in shows your email, the same preferences in grouped lists,
   and "התנתקות" (logout) at the end. Logging in on a device that was used without an account **merges** that device's data into
   the account: the account's values win where both have one, the device fills what the account lacks, recent places are joined,
   and the device's saved baskets are kept (an identical basket is not duplicated; a same-named one is renamed "… (2)"). Logging
   out keeps the basket on the device and removes the account's places from it.

### 4. Tests

```bash
pnpm test               # unit and integration tests of every package (real SQLite, no network, no browser)
pnpm typecheck          # TypeScript checks for every package
pnpm lint               # eslint-plugin-jsx-a11y (strict) + react-hooks on the web app
pnpm e2e                # browser end-to-end tests, axe included (first time: pnpm --filter @grocery/e2e exec playwright install chromium)
pnpm build              # production build
bash scripts/ci-local.sh  # all of the above in the order CI runs them (see Continuous integration)
```

`pnpm e2e` (also `pnpm test:e2e`) starts its own demo-data servers on ports 3000/4000, but **reuses** servers already listening there,
so stop the app first (`stop.bat` or `Ctrl+C`), especially if it runs with real prices; or run the tests on other ports:
`E2E_WEB_PORT=3100 E2E_API_PORT=4100 pnpm e2e`.

The API tests include one integration test per endpoint (`apps/api/src/test/endpoints.test.ts`), which fails when an endpoint is
missing from [docs/API.md](docs/API.md) or the OpenAPI document. The end-to-end suite covers the two journeys (new user → first
results: `onboarding-account.spec.ts`, `accessibility.spec.ts` keyboard-only; returning user → results with no tap:
`onboarding-account.spec.ts`, and `scripts/taps.spec.ts` counts the taps).

Browser checks (not part of `pnpm test`; they need a web build running, as for the measure script). Each starts its own demo API
on port 4000 with `DATABASE_PATH=:memory:` and stops it at the end; `--api <url>` uses an API that is already running there instead
(a taken port 4000 without `--api` is an error, never silently reused):

```bash
node apps/e2e/scripts/axe.mjs --web <web url>       # axe-core on every page, light and dark, sheets open
node apps/e2e/scripts/targets.mjs --web <web url>   # touch targets: a tap in a 44 px circle on every control, every state
node apps/e2e/scripts/sr-tree.mjs --web <web url>   # what a screen reader is given: tab stops, live region, accessibility trees
node apps/e2e/scripts/visual.mjs --web <web url>    # the docs/screenshots/v0.6 captures
node apps/e2e/scripts/fps.mjs --web <web url>       # animation frame rate on a 4x CPU-throttled phone viewport
cd apps/e2e && TAPS_WEB=<web url> npx playwright test --config scripts/taps.config.ts   # taps per journey (README, Journeys); starts its own :memory: demo API unless TAPS_API=<url>
```

On a machine with little free memory (Chromium + the Next.js dev server can crash with `0xC0000142`), run them against a
production build instead, one file at a time:

```bash
NEXT_PUBLIC_API_URL=http://localhost:4000 pnpm --filter @grocery/web build
# terminal 1: demo-data API exactly as the tests expect
DATABASE_PATH=:memory: PRICE_PROVIDER=mock LOG_LEVEL=warn RATE_LIMIT_MAX=10000 COMPARE_RATE_LIMIT_MAX=10000 pnpm --filter @grocery/api start:dev
# terminal 2
pnpm --filter @grocery/web exec next start -p 3000
# terminal 3 (the tests reuse the two servers)
cd apps/e2e && npx playwright test tests/flow.spec.ts --workers=1     # then results-shapes, states, unlocated-settings, safety-net, streaming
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
| Start over with an empty database | Stop the app, delete the folder `apps/api/data`, then run `pnpm db:setup` (or `run.bat`, which recreates it). With real prices the stores are downloaded and located again. Deleting the folder also deletes `backups/`: copy it elsewhere first if you may want it. |
| The API exits with "Refusing to start the demo data source (PRICE_PROVIDER=mock)…" | Demo mode was pointed at a database with real data. Use `DATABASE_PATH=:memory:` for a demo run, or switch `PRICE_PROVIDER` back to `priceil`; set `DEMO_ALLOW_REAL_DB=1` only to replace the real stores with the demo set on purpose ("Demo data never overwrites real data"). |
| The database was damaged or overwritten | Restore the newest copy from `apps/api/data/backups/` ("Database backups"). |
| Requests to PriceIL wait 15 s before timing out | An `.env` created before v0.1.0 still has `PRICEIL_TIMEOUT_MS=15000`; `run.bat` never rewrites an existing `.env`. Set it to `8000` (the current default). |
| A store is shown in the wrong place | Fix it by hand: `pnpm --filter @grocery/api store-override set <storeId> <lat> <lng>` (see docs/TECHNICAL.md, "Store locations"). |

### Project layout

```
apps/api        API server (Fastify, SQLite): src/engine = comparison logic, src/providers = price sources, migrations = database schema
apps/web        Website (Next.js)
apps/e2e        Playwright end-to-end tests
apps/mobile     Plan for a future mobile app
packages/shared Request/response schemas shared by the API and the website
docs            TECHNICAL.md, PRICEIL_NOTES.md, CLUBS_DATA.md, SYSTEM_DISCOVERY_REPORT.md, ERROR_CODES.md, BACKLOG.md, openapi.json
data            popular-baskets.json (kept fresh by the background price refresh), clubs.json (club data per chain of the real source)
docs/screenshots  screenshots of every page, one folder per version (v0 = the first version, v0.0.0)
```

## Continuous integration

`.github/workflows/ci.yml` has these jobs: **lint** (jsx-a11y strict, react-hooks), **typecheck**, **test** (`pnpm test`, then the
Redis cache tests against a Redis service), **e2e** (`pnpm e2e` on demo data, including axe on every route and sheet state),
**build** (`pnpm build`, then the production API bundle boots with plain `node` on `DATABASE_PATH=:memory:` and answers `/v1/health`) and **docker** (both images
build, the API container is healthy and keeps its data across a restart, `docker compose config` is valid).

A seventh job, **secrets**, runs `scripts/hygiene.sh --ci` with a pinned gitleaks over the full history (trailers, forbidden
paths, secret scan, LF). Hosted CI runs on GitHub on every push to `main` and every pull request (since 2026-12-06, decision D-26 in
[docs/DECISIONS.md](docs/DECISIONS.md)). Locally, `bash scripts/ci-local.sh` runs the lint, typecheck, test, e2e
and build jobs, in that order and with the same commands, and prints a pass/fail summary (`bash scripts/ci-local.sh lint test` runs
some of them). It skips what needs Docker: the Redis tests (run them with `REDIS_URL` set to a Redis of your own) and the docker
job. For v1.0.0 (2026-12-06) every job passed: lint 12 s, typecheck 17 s, test 40 s, e2e 702 s, build 92 s.
Locally the build job's smoke test listens on its own port (`CI_SMOKE_PORT`, default 4099), refuses a busy port and stops only the
API it started, so an API you run by hand (for example on 4010) is never touched.

## Health and logs

- `GET /v1/health`: `status` (`ok`, `degraded` while store data loads or the price source blocks us, `error` with HTTP 503 when the
  database does not answer), database round trip, store count, the price source's rate limit (free requests in the window, seconds
  blocked after a 429, requests waiting and in flight), the fetch-job queue depth, price-cache freshness (rows, stale rows, oldest,
  newest) and the last refresh plan. Example in [docs/API.md](docs/API.md#get-v1health).
- `GET /v1/health` → `promotions` (real prices, v1.1.0): `maxAgeHours`, `lastRunDay` (Israel date of the last daily run in which
  every chain succeeded) and per chain `lastRun` (`ok`, branches, stored, unchanged by checksum, failed, promotions kept, skipped per
  reason), `stores`, `failedStores`, `newestFileAt` / `oldestFileAt`, `current` (newest file within `maxAgeHours`), `promotions`,
  `items` and `skipped` per reason. `status` is `degraded` while a chain's last run failed as a whole. Counts and times only: no
  URLs or file names.
- `GET /v1/health` → `prices` (Phase 11, with `PRICE_FILES_MODE=shadow`; null otherwise): per chain the source the checks give it
  (`servedFrom`, `since`, `reason`, `pinned`), `failingChecks`, the newest agreement check, `stores` / `storesOnFiles`, the newest full
  and hourly file, and `shadow` (file price against PriceIL's cached exact price for the same branch and barcode: pairs, median
  difference, share within 5 %). With `on` (not offered yet) a chain cleared for files but on PriceIL makes `status` `degraded`.
- `GET /v1/health` → `snapshots` (Phase 11 Layer 3, with `FAST_ENGINE` `shadow` or `on`; null otherwise): the fast path's area
  snapshots (areas, stores, size and cap, paused, oldest age, hit rate), fast answers and fallbacks, and the shadow counts
  (`shadowDifferences`: any blocks moving to `on`). Snapshots paused for over 10 minutes make `status` `degraded`.
- `GET /v1/status`: store sync and background geocoding progress (the first start with real prices), the same `promotions` block,
  the `prices` block of health as `priceFiles`, and `fastEngine` (the `snapshots` block with the areas held, by an opaque id).
- Logs: one line per request, `GET /v1/products/search 200 12ms` (and the error code for an error, e.g.
  `POST /v1/baskets/compare 400 3ms VALIDATION_ERROR`); JSON in production, one readable line in development, in English, with no
  query strings and no Hebrew (free text only as its length and a hash). `run.bat` also writes them to `logs\api.log`.
- Neither endpoint ever shows a secret (API key, JWT secret, Redis password, URLs, file paths); a test checks it.

## Environment variables

All settings live in `.env` (copy it from `.env.example`, which explains every variable). After changing `.env`, restart the servers.
The most important ones:

| Name | Purpose | Example |
|---|---|---|
| `PRICE_PROVIDER` | `mock` = demo data, `priceil` = real prices | `mock` |
| `PORT` / `WEB_PORT` | Ports of the API and the website. If you change `PORT`, also change `NEXT_PUBLIC_API_URL` (`run.bat` does this for you). | `4000` / `3000` |
| `NEXT_PUBLIC_API_URL` | API address used by the browser (inlined at build time). Read from the environment, else from this root `.env` (also by a plain `pnpm dev:web` / `pnpm build`) | `http://localhost:4000` |
| `DATABASE_PATH` | SQLite file, relative to `apps/api` (`:memory:` for a throw-away run) | `./data/grocery.db` |
| `DEMO_ALLOW_REAL_DB` | `1` lets demo mode replace a database's real stores with the demo set; otherwise it refuses to start on one | `0` |
| `DB_BACKUP_ENABLED` / `DB_BACKUP_INTERVAL_HOURS` / `DB_BACKUP_KEEP` | Daily database backup into `apps/api/data/backups/`, newest kept | `true` / `24` / `7` |
| `JWT_SECRET` | Token signing secret. **Change it** before putting the app anywhere public | long random string |
| `CORS_ORIGINS` | Allowed web origins | `http://localhost:3000` |
| `PRICEIL_API_KEY` | Optional PriceIL key: 500 instead of 20 requests/minute | empty |
| `PRICEIL_TIMEOUT_MS` | Timeout of one PriceIL request (each retry gets its own) | `8000` |
| `COMPARE_BUDGET_MS` | Longest a comparison waits for the price source before answering with the stores priced so far | `15000` |
| `PRICEIL_RATE_LIMIT` | Requests per minute the API sends to PriceIL (the server allows 20 on the free plan) | `18` (500 with a key) |
| `PRICEIL_BACKGROUND_TIMEOUT_MS` | Timeout of one background PriceIL request (refresh, retries nobody waits for) | `30000` |
| `PRICEIL_BATCH_SIZE` | Products per PriceIL breakdown call (larger calls take 15–30 s or never answer) | `10` |
| `PRICE_CACHE_TTL_HOURS` | A cached price older than this is still shown, and refreshed in the background | `6` |
| `REFRESH_ENABLED` | Run the background refresh (`false`: only comparisons fetch prices) | `true` |
| `REFRESH_PLAN_MINUTES` / `REFRESH_LOG_DAYS` | How often the refresh plans; how far back compared baskets count | `10` / `30` |
| `REFRESH_STORES_PER_AREA` | Stores a comparison considers per area (every chain's nearest branch first), kept fresh by the refresh | `40` |
| `REFRESH_MAX_ATTEMPTS` | Background fetches of one store are given up after this many failures | `3` |
| `POPULAR_BASKETS_FILE` | Popular baskets kept fresh after the compared ones (relative to `apps/api`) | `../../data/popular-baskets.json` |
| `CLUBS_FILE` | Per chain: club data (`has_club_data`), promotions applied on top of the regular price (`promo_on_top`), the clubs a user can tick (relative to `apps/api`) | `../../data/clubs.json` |
| `TRANSPARENCY_ENABLED` | Read promotions and club prices from the chains' price-transparency files (real prices only) | `true` |
| `TRANSPARENCY_CHAINS` | Chains whose files are read: `shufersal`, `rami_levy`, `carrefour`, `victory` | `shufersal,rami_levy,carrefour,victory` |
| `TRANSPARENCY_RUN_AT` | Israel time after which the daily run starts (once a day; a failed chain is retried after an hour) | `06:30` |
| `TRANSPARENCY_MAX_AGE_HOURS` | Promotions from an older file are not applied (regular price, "מבצעים לא עדכניים") | `36` |
| `TRANSPARENCY_STORES_FILE` / `TRANSPARENCY_TIMEOUT_MS` | Chain file store → DB store map; timeout of one portal request | `../../data/transparency-stores.json` / `60000` |
| `FAST_ENGINE` | Phase 11 Layer 3 (in progress): `off`; `shadow` (the current path answers; for a sample the fast path runs afterwards with no side effect, and any difference is logged and counted); or `on` to answer comparisons from local data only (the price cache, the chains' files, kept pack sizes), with the current path as the fallback; stores not known locally are pending and fetched in the background. `shadow` and `on` on the real API wait for the owner | `off` |
| `FAST_ENGINE_CHAINS` | Chains the fast path serves: `all`, or chain keys (`shufersal`, `rami_levy`, `carrefour`, `victory`) or chain ids; other chains' stores in the same comparison go the current way | `all` |
| `FAST_ENGINE_SHADOW_RATE` | With `shadow`: the share of comparisons also run on the fast path (0–1) | `0.1` |
| `FAST_ENGINE_DEADLINE_MS` | Above this, a fast answer is dropped and the current path answers that request (counted) | `250` |
| `FAST_ENGINE_STORES` | Stores the fast path looks at per comparison: the nearest `REFRESH_STORES_PER_AREA` as before, the rest only when their prices are all known locally (never fetched for this) | `300` |
| `SNAPSHOT_MEMORY_MB` / `SNAPSHOT_IDLE_MINUTES` | The fast path's in-memory area snapshots: estimated size cap (least recently used areas go first) and how long an unused area is kept | `256` / `120` |
| `PRICE_FILES_MODE` | Phase 11 (in progress): `off`, or `shadow` to ingest and check the chains' own price files each day while the comparison stays on PriceIL (needs `TRANSPARENCY_ENABLED`) | `off` |
| `PRICE_FILES_CHAINS` | Chains whose price files are ingested (a subset of `TRANSPARENCY_CHAINS`) | all four |
| `PRICE_FILES_DELTAS` | Also apply Rami Levy's and Victory's hourly Price files (minute 20 of each hour until 23:20) | `false` |
| `PRICE_FILES_RUN_AT` | Israel time after which the daily price-file pass starts | `07:00` |
| `PRICE_FILES_EVAL_FILE` | The eval baskets whose barcodes fitness check C3 looks for | `../../data/eval-baskets.json` |
| `STORE_SYNC_ENABLED` | `false`: serve the branches already in the database and never ask the price source for its store list | `true` |
| `GOOGLE_GEOCODING_KEY` | Optional: locate stores with Google instead of Nominatim (much faster first start) | empty |
| `REDIS_URL` | Optional shared cache instead of the in-memory LRU | `redis://localhost:6379` |
| `RATE_LIMIT_MAX` / `COMPARE_RATE_LIMIT_MAX` | API rate limits per minute (all routes / comparison) | `120` / `30` |
| `PRICEIL_MAX_BORROWED_PRICE_RATIO` | Default strictness for prices copied from another branch (0 = off) | `3` |
| `PRICEIL_MIN_BORROWED_PRICE_RATIO` / `PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT` | The range users can choose on the Location page | `1.5` / `10` |
| `SHOW_PARTIAL_STORES` | Also list stores that lack some basket items, after every full basket, with a partial total | `true` |
| `MAX_UNLOCATED_STORES` | Stores with no known location checked per comparison, when a user asks for them | `3` |
| `COST_PER_KM`, `TRIP_MULTIPLIER`, `DISTANCE_WEIGHT_MAX` | Ranking: travel cost per km, round trip, maximum distance weight | `1.5`, `2`, `2` |

## Data source and limits

| Mode | What you get |
|---|---|
| `PRICE_PROVIDER=mock` | **Demo mode**: made-up stores and prices, with promotions and loyalty-club discounts, in a few cities; no internet needed. The results page says "מצב דמו" and names the promotions and clubs as demo data; the Location page labels the demo clubs as demo data and lists the chains without club data, disabled, as "אין נתוני מועדון לרשת זו". |
| `PRICE_PROVIDER=priceil` | **Real prices** from PriceIL: about 2,000 real branches across Israel, regular shelf prices. Since v1.1.0, promotions and club prices of Shufersal, Rami Levy, Carrefour and Victory come from the chains' own price-transparency files (below) and are applied on top; PriceIL itself has none ([docs/CLUBS_DATA.md](docs/CLUBS_DATA.md)). Other chains: regular prices only, `has_club_data: false`. |

**Promotions and club prices (v1.1.0):**

| | |
|---|---|
| Source | The chains' PromoFull files on their official portals, published under the Promotion of Competition in the Food Sector Law, 5774-2014 (חוק קידום התחרות בענף המזון, התשע"ד-2014) and its 2014 price-transparency regulations. Only the portals' file lists and the published files are read; nothing else on the chains' websites |
| Chains | Shufersal (`prices.shufersal.co.il`), Rami Levy (`url.publishedprices.co.il`, the chain's published public account), Carrefour (`prices.carrefour.co.il`), Victory (`laibcatalog.co.il`) |
| Refresh | Once a day after 06:30 Israel time (`TRANSPARENCY_RUN_AT`), on the API's own timer, separate from the PriceIL queue: the branches inside the areas compared in the last 30 days and the popular baskets' areas; one file at a time per chain; unchanged files skipped by checksum |
| Applied | Public promotions for everyone; club prices only for members of that chain's club; only within the promotion's dates and from a file at most 36 h old. Coupon-only, multi-group, time-window and weighted-bundle promotions are skipped and counted (`/v1/health`), never approximated |
| Cost | Read from SQLite at compare time: no extra request per comparison (tested) |

- **Rate limit:** PriceIL free plan, 20 requests per 60 s (500 with `PRICEIL_API_KEY`). The API sends at most 18 per rolling minute
  (`PRICEIL_RATE_LIMIT`), at most 2 at once, and queues the rest by priority instead of failing (see Architecture, request queue).
  Identical requests in flight are shared. A store breakdown whose first attempt fails is retried in the background, and one that
  failed after all retries is skipped for 60 s. The provider log records each request's send time (`sentAt`).
- **What one request buys** (measured, [docs/PRICEIL_NOTES.md](docs/PRICEIL_NOTES.md)): one store's prices for up to 10 products, in
  5–15 s (30-item calls take 15–30 s or time out). On the free plan the background refresh fetches about 10 store batches a minute.
- **Coverage:** a comparison considers the first 40 stores of its area (`REFRESH_STORES_PER_AREA`; one per branch, every chain's
  nearest branch first, nearest first) — the same stores the refresh keeps fresh. Once they are cached the comparison is a database read.
- **Cold areas:** a basket or area nobody compared before is fetched within the 15 s budget (only a few stores answer in that time on
  the free plan); the rest of the area is queued and arrives over the next minutes. With real prices the results page shows the stores
  as they arrive (streaming) and marks the answer as partial; a refresh a little later is complete. Partial answers never call an item
  "not found nearby".
- **Cache TTLs:** prices in `price_cache` are refreshed after 6 h (`PRICE_CACHE_TTL_HOURS`) and kept meanwhile; raw PriceIL answers in
  the LRU/Redis cache: breakdowns 15 min, product searches 1 h, product details 24 h; store-address geocodes permanently (SQLite).
- **Refresh:** branches are re-synced on start and every 24 h; prices by the background refresh (every 10 min it plans what to fetch next).
- **First start with real prices:** the branch list is downloaded and placed at city centres within a few minutes (until then the results
  page shows "טוענים נתוני חנויות…" and retries by itself). Street addresses are then geocoded in the background (about 35 minutes the first time with Nominatim).
- **Known gaps:** 86 of 1,968 branches have no known location; 619 are placed only at their city centre ("מיקום משוער"); many real prices are
  matched by product name or borrowed from another branch of the chain (labelled in the store detail); the update time shown for a real price is when it was fetched into the cache.

### Planned: chain files as the regular-price source (Phase 11, not active yet)

Approved design: [docs/PHASE11_LAYER1_DESIGN.md](docs/PHASE11_LAYER1_DESIGN.md); the indexing that follows it:
[docs/PHASE11_LAYER2_DESIGN.md](docs/PHASE11_LAYER2_DESIGN.md), and the fast engine over it:
[docs/PHASE11_LAYER3_DESIGN.md](docs/PHASE11_LAYER3_DESIGN.md). For Shufersal, Rami Levy, Carrefour and Victory, each
branch's own price file will replace PriceIL as the regular-price source, once a chain passes the checks below. PriceIL stays the
source for every other chain and the fallback for a chain that fails. Off by default (`PRICE_FILES_MODE=off`). The thresholds are
reviewed again after the shadow run.

| # | Check | Level | Threshold | On failure |
|---|---|---|---|---|
| F1 | Parse rate (valid barcode, price > 0 and < ₪5,000) | file | ≥ 99 % | file rejected, store keeps its last good prices |
| F2 | Items vs. the store's previous full file | file | ≥ 60 % | file rejected |
| F3 | Prices that doubled or halved vs. the previous file | file | ≤ 2 % | file rejected |
| S1 | Age of the store's newest applied file | store | ≤ 36 h | store served from PriceIL |
| C1 | Target stores with a fresh file | chain | ≥ 90 % | chain served from PriceIL |
| C2 | Chain's stores in compared areas that are mapped | chain | ≥ 90 % | chain served from PriceIL |
| C3 | Eval-basket barcodes at the chain's median store | chain | ≥ 75 % | chain served from PriceIL |
| C4 | Chain's median price relative to the other three chains | chain | 0.7–1.4 | chain served from PriceIL |
| C5 | Target stores with a current promotions file | chain | ≥ 90 % | warning in `/v1/status` |
| C6 | Agreement with PriceIL on 50 exact pairs | chain | median difference ≤ 2 %, ≥ 80 % within 5 % | chain stays on PriceIL (needed once before a chain switches) |

A chain falls back on the first failing chain check and returns after 2 consecutive green days. C6 is never scheduled: it runs only on
the owner's word, with `pnpm prices:agreement -- --chain <key>` (about 5 PriceIL requests per chain; `--dry-run` makes none).

Once a chain is on files, each store's comparison response carries `priceSource` (`files` or `priceil`; `null` with demo data) and
`pricesPublishedAt`, and the store page shows one line: "מחירים מקובץ הרשת, עודכן 06:30" or "מחירים מספק חיצוני". A product PriceIL
knows only as a group of barcodes is still priced through PriceIL, and a barcode a branch's file does not list counts as not sold
there.

## Performance (measured)

Measured with `apps/e2e/scripts/measure.mjs` (see the header of that file for how to run it) on a local Windows machine, against a
production web build and an API started with `COMPARE_RATE_LIMIT_MAX=1000 RATE_LIMIT_MAX=1000`. Times are p50 / p95 (n in brackets).
Real-data first comparisons are limited to 3 areas and UI comparisons to 2 runs (free PriceIL plan, 20 requests/minute), so their p95
is indicative only. Map tiles are not timed. The v0.1.0 column was dropped from this table; it is in the git history of this file.

Command: `pnpm measure -- --demo --web <web url>` starts its own demo API on port 4000 with `DATABASE_PATH=:memory:` (from v1.0.1;
`--api <url>` measures an API that is already running instead). `--real` needs an API on the real database at `--api` (default
`http://localhost:4000`). Before v1.0.1 a demo API started by hand on the default database path replaced the real stores with the
demo set; it now refuses to start ("Demo data never overwrites real data").

### Phase 11 Layer 3 (`feature/11-layer3`, not released): fast comparison path

Measured 2026-12-08 after the promotions moved into the snapshot (D-48), with `pnpm --filter @grocery/api engine:measure` (in
process: a synthetic 300-store area, a fake PriceIL, `:memory:`; the stream client in its own thread) on a development machine (Intel
i5-12500, 12 logical CPUs, Node 26.14, Windows 11, idle). 50 items × 300 stores unless stated; p50 / p95 over three runs of n = 40.
Targets from docs/PHASE11_LAYER3_DESIGN.md; environment and history in docs/PHASE11_LAYER3_FINDINGS.md.

| Row | p50 / p95 | Target |
|---|---|---|
| Fast path, warm snapshot | 33.5–34.6 / 43.6–44.3 ms | p95 ≤ 100 ms (R1): met |
| Fast path, cold area (slice reads from SQLite) | 71.4–71.9 / 100.6–102.3 ms | p95 ≤ 100 ms (R1): just over |
| Classic path, 40 stores | 17.1–17.3 / 19.5–20.2 ms | — |
| Fast path, 3 items, warm | 7.3–7.7 / 8.7–10.1 ms | classic 4.3–4.6 / 6.2–6.9 ms (40 stores) |
| Stream: first store | 18.5–20.2 / 22.4–24.5 ms | ≤ 30 ms (R2): met |
| Stream: whole answer | 41.8–43.8 / 49.1–51.6 ms | — |
| Snapshot memory, 300 stores × 60 products | 5.9 MB | reported |

CI guards the R1 rows at twice the target (`apps/api/src/test/fast-engine.perf.test.ts`, p95 < 200 ms).

### v1.0.0 (Phase 9): page-load regression, render cost, final measurement

Measured in two sittings: on 2026-12-02 with the machine under load (about 0.5 of 6 GB free, CPU at 100 % from other programs; the
page-load traces and the first frame-rate round), and on 2026-12-06 with it idle (1.8 GB free, CPU about 3 %; three frame-rate rounds
and `measure.mjs`). v0.8.0 and v1.0.0 production builds, one after the other, against the same demo API.

**Cause of the page-load p95 regression** (results 180 → 264 ms, store detail 244 → 288 ms since v0.7.0), found with page traces
(per-load timeline of scripts, API requests, DOM and LCP; Chrome performance traces):

- Not the preferences read: holding `GET /me/preferences` back by 1 s did not move the LCP. Not the auto-compare: a fresh saved result
  sends no comparison. Not the map: Leaflet loaded after the LCP paint.
- The results and store pages render nothing until the app state is hydrated, and hydration waited for the response validator
  (a 57 kB Zod chunk plus a 20 kB chunk, downloaded only after the page's own JavaScript had run) and a full schema check of the saved
  result (~24 ms to evaluate on this machine). This round trip, serial after the page scripts, was the critical path; its variance is
  what the p95 showed. Fix: a saved result that is byte for byte the one checked when it arrived (fingerprint saved with it) is shown
  at once; anything else is still checked in full and dropped if it fails. The validator is no longer downloaded on these page loads.
- Opening the results also rendered the whole page twice (a mount effect set a new empty array): now once. The map starts after the
  list's entrance animations instead of in the middle of them.

**Page loads (LCP), v0.8.0 vs v1.0.0**: production builds served one after the other against the same demo API, 30 loads per route per
run, two alternating runs (this machine under load, so the p95 column is noisy):

| Page (p50 / p95) | v0.8.0, run 1 | v1.0.0, run 1 | v0.8.0, run 2 | v1.0.0, run 2 |
|---|---|---|---|---|
| Results `/` (saved result) | 244 / 392 ms | 224 / 368 ms | 264 / 352 ms | 220 / 272 ms |
| Store detail `/store/0` | 260 / 436 ms | 180 / 248 ms | 172 / 280 ms | 148 / 204 ms |
| Basket `/basket` (control: no saved-result render) | 76 / 104 ms | 72 / 108 ms | 68 / 84 ms | 68 / 84 ms |

The p50 is 20–44 ms lower on the results and 24–80 ms lower on the store detail in both runs; the basket page, which does not wait
for the saved result, is unchanged. On the idle machine (2026-12-06, `measure.mjs`, 20 loads, table below) the store detail stays
faster (p50 148 → 120 and 124 ms in two v1.0.0 runs) and the results page is level (p50 168 → 168 and 176 ms; p95 180 → 196 ms in both
runs, one load of 20): the validator round trip mattered when the CPU was busy, and an idle machine hides it.

**Frame rate** (4× slowed CPU, 390 px touch viewport; the scenarios of `fps.mjs`). Kept: the single render and the deferred map.
Tried and dropped: windowing the list with `content-visibility: auto` on the store rows (only 1 of 8 cards is on screen at 390 px),
which gave no gain over the kept changes. One round on the loaded machine (2026-12-02):

| Scenario (fps / frames over 20 ms / longest frame) | v0.8.0 | v1.0.0 | v1.0.0 + content-visibility (dropped) |
|---|---|---|---|
| Open the results | 17.4 / 28.3 % / 1867 ms; 18.8 / 29.9 % / 767 ms (2 runs) | 24.4 / 23.5 % / 667 ms (1 run) | 22.6 / 25.9 % / 783 ms (1 run) |
| Switch ranking mode | 27.9 / 16.4 % / 417 ms; 26.6 / 22.2 % / 467 ms (2 runs) | 33.9 / 14.3 % / 300 ms (1 run) | 33.4 / 13.6 % / 333 ms (1 run) |

Three alternating rounds on the idle machine (2026-12-06, `fps.mjs --runs 5` per build per round; median of the rounds, range of the
fps in brackets):

| Scenario (fps / frames over 20 ms / longest frame) | v0.8.0 | v1.0.0 |
|---|---|---|
| Open the results | 38.8 (36.3–40.4) / 18.8 % / 267 ms | 40.5 (35.6–41.3) / 19.2 % / 233 ms |
| Switch ranking mode | 42.5 (40.4–43.5) / 13.4 % / 167 ms | 40.4 (37.7–41.3) / 15.3 % / 167 ms |
| Sheet open, drag and close | 56.1 (56.0–56.4) / 2.3 % / 117 ms | 55.7 (55.1–56.6) / 2.5 % / 133 ms |
| Scroll the results | 57.2 (50.2–57.2) / 4.8 % / 50 ms | 57.4 (56.1–58.3) / 4.3 % / 50 ms |

On the idle machine the two builds are within each other's round-to-round range in every scenario, so the settled result is **no
measurable frame-rate change**. The gain in the loaded round (one round only) did not hold up. The single render and the deferred map
were kept because they change no behaviour, do less work on open (one React render instead of two, no map start during the entrance)
and are not slower.

**Baseline v0.0.0 vs final v1.0.0** (demo data, `measure.mjs --demo --runs 20`). The v0.0.0 column is the Phase 0 measurement. The
v0.8.0 and v1.0.0 columns were measured on 2026-12-06, one build straight after the other, on the idle machine; the v0.8.0 run of
2026-12-02 (machine under load) is in the git history of this file. Requests per action: every comparison action sends 1 compare
request and makes 0 price-source requests on demo data, in v0.8.0 and v1.0.0 as in every version since v0.4.0. First comparisons:
8 of 8 areas fully priced, no partial answer.

| Action (p50 / p95) | v0.0.0 — demo | v0.8.0 — demo | **v1.0.0 — demo** |
|---|---|---|---|
| Product search (API) | 6 / 13 ms | 5 / 5 ms | 4 / 4 ms |
| Compare 3 items, first comparison per area (API) | 30 / 56 ms | 11 / 16 ms | 12 / 15 ms |
| Compare 3 items, repeat (API) | 13 / 17 ms | 9 / 11 ms | 8 / 13 ms |
| First store on screen (stream) | – | 8 / 12 ms | 7 / 13 ms |
| Add product to basket | 59 / 157 ms | 55 / 60 ms | 57 / 62 ms |
| Remove product | 54 / 69 ms | 45 / 59 ms | 43 / 55 ms |
| Set location with GPS | 67 / 151 ms | 50 / 66 ms | 53 / 68 ms |
| Change radius → results (no tap since v0.4.0 ‡) | 157 / 269 ms + a tap | 545 / 565 ms | 545 / 564 ms |
| Toggle a loyalty club → results (‡) | 144 / 186 ms + a tap | 573 / 620 ms | 573 / 615 ms |
| Compare again ("רענון" → results) | 117 / 165 ms | 82 / 104 ms | 79 / 119 ms |
| Switch ranking mode → re-ranked (‡) | – | 500 / 538 ms | 493 / 525 ms |
| Page load basket | 92 / 100 ms (`/`) | 60 / 72 ms (`/basket`) | 60 / 72 ms (`/basket`) |
| Page load `/location` | 100 / 120 ms | 108 / 120 ms | 104 / 116 ms |
| Page load results, saved result | 208 / 232 ms (`/results`) | 168 / 180 ms (`/`) | 168 / 196 ms (`/`) |
| Page load `/store/0` | 184 / 288 ms | 148 / 160 ms | 120 / 144 ms |
| Page load `/account` | 92 / 104 ms | 64 / 80 ms | 68 / 72 ms |
| Real data (`--real`) | see Earlier versions | – | not run: PriceIL unhealthy on 2026-12-06 (`GET /stores` answered 500, store sync failing) |
| First-load JavaScript per route (`next build`) | 122–129 kB | 103–131 kB | 103–131 kB (unchanged) |

‡ includes the 400 ms auto-refresh debounce that replaced the user's tap on "השוואת חנויות" (v0.4.0).

### v0.7.0 (Phase 7): before / after home = results

Measured 2026-12-02 on demo data with the same script, the same API (in-memory database, demo data, v0.7.0 code) and production web
builds of v0.6.0 (before) and v0.7.0 (after), one after the other. The script finds the routes of either UI (v0.7.0: the basket is
`/basket`, the results are `/`). API rows are within 3 ms of each other and omitted.

| Action (p50 / p95) | v0.6.0 — demo | **v0.7.0 — demo** |
|---|---|---|
| Add product to basket (tap → line shown) | 58 / 85 ms | 58 / 65 ms |
| Remove product (tap → line gone) | 43 / 58 ms | 44 / 59 ms |
| Set location with GPS (tap → selected) | 69 / 173 ms | 64 / 164 ms |
| Change radius → results shown | 571 / 720 ms ‡ | 546 / 587 ms ‡ |
| Toggle a loyalty club → results shown | 595 / 640 ms ‡ | 575 / 585 ms ‡ |
| Compare again (tap "רענון" → results) | 89 / 301 ms | 79 / 234 ms |
| Switch ranking mode → re-ranked results | 497 / 517 ms ‡ | 502 / 524 ms ‡ |
| Page load basket (`/` → `/basket`) (LCP) | 64 / 84 ms | 64 / 84 ms |
| Page load `/location` (LCP) | 104 / 116 ms | 108 / 120 ms |
| Page load results, saved result (`/results` → `/`) (LCP) | 172 / 180 ms | 172 / 264 ms § |
| Page load `/store/0` (LCP) | 164 / 244 ms | 160 / 288 ms § |
| Page load `/account` (LCP) | 64 / 96 ms | 68 / 76 ms |

‡ includes the 400 ms auto-refresh debounce. Requests per action are unchanged in both builds: every comparison action sends
1 compare request and 0 price-source requests (demo data). § p50 unchanged; the p95 is one slower load out of 10 (the home page now
also reads the preferences and, for a returning user, checks the result's age); not investigated further.

New requests outside the actions: on startup `GET /me/preferences` (once), after a change `PUT /me/preferences` (800 ms after the
last change, one per burst), on setting a location `POST /areas/prepare` (once), for a new user `GET /baskets/sample` (once).

**Pre-warm on real data** (2026-12-02, PriceIL free plan, healthy; a copy of the real database with an **empty** price cache, so
every area is cold; the same 3-product basket, radius 3 km; the background refresh running). Each area: the first comparison at
once (as the app does when a location is set), then again after 60 s. "Pending" = stores in range not priced yet when the
comparison answered (both comparisons stop at the 15 s budget).

| Area | Pre-warm | `/areas/prepare` | 1st comparison: priced / pending | After 60 s: pending |
|---|---|---|---|---|
| Kfar Saba | no | – | 0 / 10 | 9 |
| Rishon LeZion | no | – | 3 / 7 | 5 |
| Ra'anana | yes | 33 ms, "רעננה", 66 jobs queued | 2 / 8 | 5 |
| Holon | yes | 74 ms, "חולון", 80 jobs queued | 3 / 7 | 6 |

**No measurable effect** in this test: the areas differ more among themselves than with and without pre-warm, and two areas each
cannot show a small difference. The reason is structural rather than noise: in the new flow the first comparison starts the moment
the location is set, and its own price requests outrank the pre-warm queue (by design), so pre-warm can only add what the
comparison does not ask for itself (the popular products, and stores after the time budget). On the free plan the source answers
about 18 breakdowns a minute, which bounds a cold area either way (BACKLOG, Phase 2). Pre-warm should matter where there is time
between setting a location and comparing (e.g. typing an address, or a returning user's next visit); that was not measured.

### v0.6.0 (Phase 6): before / after the restyle

Measured 2026-12-02 on demo data with the same script, the same API (in-memory database, demo data) and production web builds:
v0.5.0 (before; its UI is the v0.4.0 UI) and v0.6.0 (after), one after the other. The comparison itself is unchanged, so the API
rows are omitted (within 1 ms).

| Action (p50 / p95) | v0.5.0 — demo | **v0.6.0 — demo** |
|---|---|---|
| Add product to basket (tap → line shown) | 56 / 77 ms | 56 / 66 ms |
| Remove product (tap → line gone) | 43 / 56 ms | 43 / 59 ms |
| Set location with GPS (tap → selected) | 50 / 143 ms | 51 / 144 ms |
| Change radius → results shown | 516 / 542 ms ‡ | 534 / 547 ms ‡ |
| Toggle a loyalty club → results shown | 543 / 562 ms ‡ | 559 / 580 ms ‡ |
| Compare again (tap "רענון" → results) | 108 / 205 ms | 78 / 168 ms |
| Switch ranking mode → re-ranked results | 513 / 534 ms ‡ | 492 / 505 ms ‡ |
| Page load `/` (LCP) | 60 / 68 ms | 60 / 72 ms |
| Page load `/location` (LCP) | 68 / 76 ms | 100 / 104 ms ¶ |
| Page load `/results`, saved result (LCP) | 144 / 160 ms | 152 / 188 ms |
| Page load `/store/0` (LCP) | 124 / 184 ms | 144 / 212 ms |
| Page load `/account` (LCP) | 52 / 68 ms | 56 / 64 ms |
| First-load JavaScript per route (`next build`) | 104–118 kB | 104–128 kB (`/results` +10 kB, `/store` +6 kB, `/location` and `/account` +5 kB) |

‡ includes the 400 ms auto-refresh debounce. The requests per action are unchanged: 1 compare request and 0 price-source requests
for every UI comparison, as in v0.4.0.
¶ Not a slower page: the large title paints at the same time as v0.5.0's first content (60–68 ms). The roomier layout pushed the
paragraph that was v0.5.0's largest element below the fold, so the LCP is now the clubs card, which needs the `/v1/clubs` answer.
That card is on screen **sooner** than in v0.5.0 (p50 86 ms vs 121 ms, 10 reloads each), because the answer is now kept for the
session and shown at hydration.

The JavaScript added is the Lucide icons used, the store-row, sheet and motion code and the chain registry (`data/chains.json`,
imported without its zod schema). No animation library was added: CSS does the entering, sheet and press motion, and the Web
Animations API does the two things CSS cannot do alone (layout reordering and count-up), so Framer Motion was not needed and there
is no bundle delta for it.

**Frame rate** (`apps/e2e/scripts/fps.mjs`): mid-range phone emulation (390×844 touch viewport, CPU slowed 4× through the
DevTools protocol, Lighthouse's "mid-tier mobile" factor), every animation frame recorded with `requestAnimationFrame`, 3 runs per
scenario; v0.5.0 measured with the same script for the scenarios it has.

| Scenario | v0.5.0: frames per second / frames over 20 ms / longest | **v0.6.0** |
|---|---|---|
| Scroll the results (sticky bar, large title moving into the bar) | 59.5 / 0.8 % / 33 ms | **59.8 / 0.3 % / 33 ms** |
| Open the location sheet, drag it, close it | – | **55.3 / 2.2 % / 117 ms** |
| Switch ranking mode (spring reorder + count-up) | 36.5 / 24.6 % / 133 ms | **44.4 / 12.9 % / 150 ms** |
| Open the results (list entry, 30 ms stagger) | 39.1 / 18.4 % / 333 ms | **38.3 / 20.1 % / 300 ms** |

Scrolling holds 60 fps. The re-ranking and the list entry do **not** hold 60 fps on this emulation, in either version: the dropped
frames are the main-thread work of those moments (rendering the new result and the page, which v0.5.0 does too), not the
animations, whose opacity and transform run on the compositor. Phase 6 made the re-ranking smoother than before (the map is no
longer rebuilt for each result; the count-up no longer re-renders React per frame) and left the list entry where it was. Running the
same check with GPU rasterisation (`--gpu`) gave the same numbers within 2 fps.

### v0.4.0 (Phase 4): before / after

Measured 2026-12-01 with the same script against v0.3.0 (exported from its tag) and v0.4.0, one after the other. On v0.4.0 a
change of radius, club or ranking mode re-runs the comparison by itself (no tap); on v0.3.0 the script taps "השוואת חנויות".
The real-data columns were measured with PriceIL healthy (18:05–18:20 UTC; a first run during a PriceIL outage was replaced), each
version starting from the same **cold** copy of the local database (empty price cache) with the background refresh and store sync
off. On the free plan (about 18 requests a minute, 2 at a time) a cold area answers partially at the 15 s budget and the five warm-up
comparisons are not enough to price it fully, so the real UI rows are repeats of a partly priced area (the warm numbers are in the
v0.2.0 table below). The machine was busier during these runs than during the demo runs, so compare the two real columns with each
other, not with the demo ones.

| Action (p50 / p95) | v0.3.0 — demo | **v0.4.0 — demo** | v0.3.0 — real, cold | **v0.4.0 — real, cold** |
|---|---|---|---|---|
| Compare 3 items, first comparison per area (API) | 11 / 32 ms | 10 / 22 ms | 15.1 / 15.1 s, all partial | 15.1 / 15.1 s, all partial |
| Compare 3 items, repeat (API) | 9 / 14 ms | 8 / 10 ms | 15.0 / 15.0 s, partial (52 of 770 stores priced) | 15.1 / 15.6 s, partial (25 of 770) |
| First store on screen (stream) | 7 / 13 ms | 7 / 9 ms | 40 ms / 15.0 s (2 of 3 areas) | 28 / 33 ms (3 of 3 areas) |
| Add product to basket (tap → line shown) | 57 / 69 ms | 58 / 73 ms | 63 / 100 ms | 60 / 107 ms |
| Remove product (tap → line gone) | 43 / 45 ms | 41 / 58 ms | 57 / 74 ms | 57 / 63 ms |
| Set location with GPS (tap → selected) | 51 / 136 ms | 51 / 133 ms | 68 / 140 ms | 66 / 138 ms |
| Change radius → results shown | 133 / 181 ms (+ a tap) | 519 / 552 ms, no tap ‡ | 154 / 168 ms (+ a tap) | 640 ms / 15.8 s, no tap ‡ § |
| Toggle a loyalty club → results shown | 169 / 211 ms (+ a tap) | 549 / 563 ms, no tap ‡ | n/a (no clubs) | n/a (no clubs) |
| Compare again (tap "רענון" → results) | 72 / 148 ms | 106 / 210 ms | 149 ms / 1.30 s | 216 / 303 ms |
| Switch ranking mode → re-ranked results | – | 501 / 513 ms ‡ | – | 620 / 751 ms ‡ |
| Page load `/` (LCP) | 56 / 88 ms | 56 / 68 ms | 88 / 100 ms | 88 / 140 ms |
| Page load `/location` (LCP) | 64 / 72 ms | 68 / 84 ms | 92 / 108 ms | 96 / 112 ms |
| Page load `/results`, saved result (LCP) | 132 / 168 ms | 160 / 188 ms | 212 / 348 ms | 224 / 260 ms |
| Page load `/store/0` (LCP) | 140 / 184 ms | 128 / 208 ms | 200 / 368 ms | 224 / 344 ms |
| Page load `/account` (LCP) | 60 / 64 ms | 56 / 60 ms | 92 / 92 ms | 80 / 84 ms |
| First-load JavaScript per route (`next build`) | 108–117 kB | 109–119 kB (`/results` +2 kB) | | |

‡ includes the 400 ms auto-refresh debounce, which replaces the user's tap on "השוואת חנויות"; the radius and club rows also include
opening the results page. The `/results` page load is ~25 ms slower on demo data because it now also lists the partial-basket group.
§ the second of the two runs (6 km) found a store missing from the cold cache and fetched it within the 15 s budget.

**Requests per user action** (the number Phase 4 must not raise), counted by the script for every UI comparison: the comparison
requests the page sent and the price-source requests the API made for them (`meta.sourceCalls.networkRequests`).

| Action | v0.3.0 — demo | **v0.4.0 — demo** | v0.3.0 — real, cold | **v0.4.0 — real, cold** |
|---|---|---|---|---|
| Change radius | 1 compare, 0 source | 1 compare, 0 source | 1 compare, 0 source | 1 compare, 0.5 source (max 1) § |
| Toggle a club | 1 compare, 0 source | 1 compare, 0 source | n/a | n/a |
| Compare again ("רענון") | 1 compare, 0 source | 1 compare, 0 source | 1 compare, 0 source | 1 compare, 0 source |
| Switch ranking mode | – | 1 compare, 0 source | – | 1 compare, 0 source |
| A burst of 3 changes within 400 ms (browser test) | – | 1 compare | – | – |

Demo data never calls a price source. On real data the price-source requests of a comparison depend on what the cache already holds,
not on the version: the fetch code did not change in Phase 4, and a test sends the same comparison in all three modes with partial
stores on and off and checks that PriceIL receives exactly the same requests (`priceil.fullbasket.test.ts`). The UI sends one
comparison per action, and none when the result on screen already answers it.

### Earlier versions

| Action | v0.0.0 — demo | v0.0.0 — real | v0.1.1 — real | **v0.2.0 — demo** | **v0.2.0 — real, cold** | **v0.2.0 — real, warm** |
|---|---|---|---|---|---|---|
| Product search (API, first query) | 6 / 13 ms | 2.24 / 2.34 s | 2.11 / 3.19 s | 4 / 7 ms | 2.44 / 3.42 s | 24 / 26 ms (cached) |
| Compare 3 items, first comparison per area (API) | 30 / 56 ms | **39.3 / 49.1 s** | 15.0 / 15.0 s, all partial | 13 / 30 ms | 15.0 / 15.0 s, all partial | 15.0 s, 2 of 3 partial (2 areas still warming) |
| Compare 3 items, repeat (API) | 13 / 17 ms | 14 / 16 ms (every store answered) | 12 / 20 ms, partial | 10 / 11 ms | 15.0 / 15.0 s, partial | **15 / 17 ms, 0 of 5 partial, 40 of 40 stores priced** |
| First store on screen (stream) | – | – | – | 8 / 10 ms | 20 ms where a store was cached (2 of 3 areas) | **14 / 15 ms** (3 of 3 areas) |
| Add product to basket (tap → line shown) | 59 / 157 ms | 54 / 98 ms | 58 / 88 ms | 56 / 69 ms | 58 / 80 ms | 58 / 83 ms |
| Remove product (tap → line gone) | 54 / 69 ms | 58 / 61 ms | 50 / 58 ms | 43 / 45 ms | 42 / 43 ms | 40 / 44 ms |
| Set location with GPS (tap → selected) | 67 / 151 ms | 65 / 160 ms | 49 / 110 ms | 50 / 123 ms | 55 / 145 ms | 52 / 102 ms |
| Change radius + compare (tap → results) | 157 / 269 ms | 134 ms / 25.6 s | 119 / 241 ms | 111 / 201 ms | 155 ms / 15.3 s | 107 / 248 ms |
| Toggle a loyalty club + compare | 144 / 186 ms | n/a | n/a | 121 / 143 ms | n/a | n/a |
| Compare again (tap "רענון" → results) | 117 / 165 ms | 144 / 213 ms | 85 / 136 ms | 87 / 136 ms | 101 ms / 11.2 s | 99 / 138 ms |
| Page load `/` (LCP) | 92 / 100 ms | 76 / 108 ms | 60 / 72 ms | 56 / 64 ms | 64 / 64 ms | 56 / 64 ms |
| Page load `/location` (LCP) | 100 / 120 ms | 88 / 108 ms | 68 / 72 ms | 60 / 68 ms | 56 / 72 ms | 64 / 68 ms |
| Page load `/results`, saved result (LCP) | 208 / 232 ms | 160 / 168 ms | 124 / 144 ms | 116 / 136 ms | 120 / 132 ms | 116 / 124 ms |
| Page load `/store/0` (LCP) | 184 / 288 ms | 136 / 160 ms | 120 / 188 ms | 132 / 184 ms | 132 / 148 ms | 136 / 148 ms |
| Page load `/account` (LCP) | 92 / 104 ms | 64 / 76 ms | 56 / 56 ms | 56 / 64 ms | 52 / 60 ms | 52 / 56 ms |
| First-load JavaScript per route (`next build`) | 122–129 kB | | 122–131 kB | **108–117 kB** | | |

**How the v0.2.0 real-data columns were measured** (2026-12-01, free PriceIL plan, a copy of the local database): *cold* is the first
run against a fresh server with an empty price cache (15:10 UTC); *warm* is a run after the background refresh had cached the first
measured area, Tel Aviv (15:28 UTC; the server was then restarted on the same database with the final code). The repeat row is Tel
Aviv: it now answers from the cache in 15 ms with all 40 considered stores priced and no source call. Jerusalem and Haifa were still
being warmed (the refresh fetches ~10 store batches a minute and also keeps the popular baskets fresh), so their first comparison still
reached the 15 s ceiling. A cold area is bounded by the 15 s budget; on the free plan only a few stores answer in that time, and the
rest arrive in the cache over the next minutes. The UI comparison rows are measured after a warm-up of the exact basket and radii.

**Provider rate limit, proved from the log** (send time of every request, `sentAt`): at most **17 requests in any 60 s window** (58
requests over 4 minutes of the warm run, comparisons and background refresh together; no 429). An earlier run of this phase found 23 in
one window: a token was spent before the request waited for a connection slot, fixed by granting both together at send time.

**Bundle:** the response validator (Zod, 57 KB raw / 12.9 KB gzip) is now loaded on demand, so every route's first-load JavaScript is
14 kB smaller. Static assets were already served with `Cache-Control: public, max-age=31536000, immutable` (hashed file names) and
pages are prerendered; nothing changed there.

Earlier numbers from the system audit ([docs/SYSTEM_DISCOVERY_REPORT.md](docs/SYSTEM_DISCOVERY_REPORT.md)): real-data compare median 11.7 s,
max 59.7 s (server log, 9 requests); cold home page on a throttled phone (4× CPU, 1.6 Mbps): LCP 864 ms; first-load JavaScript per
route 122–129 kB (+149 kB Leaflet on Results).

## Feature status

| Feature | Status | Notes |
|---|---|---|
| Product search (name / barcode) | Working | 10 results per query |
| Basket, quantities, weighed items | Working | stored in the browser |
| Saved baskets | Working | per account (anonymous accounts included) |
| Location: GPS or address search | Working | Nominatim by default; the browser prompt only on the "השתמש במיקום שלי" tap; a single address match is taken at once |
| Home = results, onboarding | Working | saved location: results with no tap; new user: one card (device location / address) and a sample basket (curated staples) |
| Location bar, recent places | Working | the area name (from the nearest stores) and radius, one-tap "שינוי"; the last 3 places |
| Area pre-warm | Working (real prices) | setting a location queues the area's prices at background priority (`POST /v1/areas/prepare`); no measurable effect on the first comparison on the free plan (Performance, v0.7.0) |
| Ranking modes | Working | cheapest (default, distance breaks ties) / nearest / balanced (price + travel cost); full-basket stores always first; deterministic order; saved with the preferences |
| Partial baskets | Working | stores lacking some items listed after every full basket, marked "N מתוך M מוצרים לא זמינים", partial total never ranked as full (`SHOW_PARTIAL_STORES`) |
| Comparison line per store | Working | vs. the cheapest total and the nearest store; over the same items when a store is partial |
| Loyalty clubs | Working (real data: Shufersal, Rami Levy, Carrefour, Victory) | one rule for both modes: a club changes a price only at a chain with club data, only for members. Real prices: club prices from the chains' transparency files; other chains have none, explained on the Location and results pages; no estimated discounts. Club prices are rare outside Carrefour (Impact of chain promotions, below). Demo mode: 3 demo clubs, labelled as demo data |
| Promotions | Working (real data: Shufersal, Rami Levy, Carrefour, Victory) | from the chains' daily PromoFull files, applied on PriceIL's regular prices; "מבצע" / "מועדון" tags, struck regular price, club saving per store; a branch with no current file says so and shows regular prices |
| Results map | Working | Leaflet + OpenStreetMap; filled pins for full baskets, hollow grey pins for stores with missing items |
| Chain identity in store rows | Working | two brand colours per chain from `data/chains.json` (stripe, tint, name where contrast allows); generic cart icon for every chain (no logo approved) |
| Location / clubs bottom sheets | Working | on the results page; the results follow the change by themselves |
| Dark mode | Working | follows the system setting (`prefers-color-scheme`) |
| Store detail (per item) | Working | |
| Account: register / login / logout | Working | signed-in email, editable preferences, logout; login merges the device's anonymous data into the account |
| Error messages | Working | Hebrew text for every error code, generic Hebrew fallback ([docs/ERROR_CODES.md](docs/ERROR_CODES.md)) |
| Preferences sync across devices | Working | read on startup and after login, written 800 ms after a change (`GET/PUT /me/preferences`) |
| Auto-refresh when settings change | Working | after the first comparison: 400 ms debounce, one request per burst, none for an unchanged request, a newer comparison cancels an older one (stream included); old results dimmed meanwhile |
| Timeouts / partial results | Working | answers as soon as every store resolved; 8 s per PriceIL request, 15 s ceiling per comparison, failing stores retried in the background; client waits budget + 5 s; partial-results banner; skeleton loaders |
| Price cache + background refresh | Working (real prices) | per (store, product) in SQLite, 6 h stale-while-revalidate; refresh by user value (compared baskets, then data/popular-baskets.json) |
| Streaming results | Working (real prices) | GET /v1/compare/stream; stores appear as they arrive, stable order, re-sort on request or when done |
| Accessibility | Working (NVDA pass open) | 44 px targets, screen-reader names and order, keyboard-only flow, focus rings, live updates, 200 % text; checked in CI (Accessibility, below) |
| Health and request logs | Working | `GET /v1/health`: database, store data, rate limit, queue, cache freshness, last refresh (503 when the database is down); one log line per request with duration and error code (Health and logs) |
| Continuous integration | Working, hosted on GitHub | secrets, lint, typecheck, test, e2e, build, docker in `.github/workflows/ci.yml`; `scripts/ci-local.sh` runs five of them locally |
| Mobile app | Not implemented (planned: Phase 12, Expo, after Phase 11) | options and decisions in `docs/MOBILE_PLAN.md` |

### Impact of chain promotions (v1.1.0)

Nine household baskets (`data/eval-baskets.json`, 15–25 items, barcodes all three chains list, fixed before looking at club deals)
priced at one real branch per chain on 2026-12-06 by `pnpm transparency:impact`: regular prices from the branch's own PriceFull,
promotions from its PromoFull, through the engine, as a non-member (club off) and a member of the chain's club (club on). Full table
and method: [docs/TRANSPARENCY_NOTES.md](docs/TRANSPARENCY_NOTES.md#8-impact-step-8).

| Branch | Baskets with a club saving | Total before | After (club off) | After (club on) | Saving club off | Saving club on |
|---|---|---|---|---|---|---|
| שופרסל 1 | 0/9 | ₪3574.22 | ₪3437.12 | ₪3437.12 | ₪137.10 (3.8%) | ₪137.10 (3.8%) |
| קרפור 89 | 1/9 | ₪3653.32 | ₪3507.62 | ₪3501.42 | ₪145.70 (4.0%) | ₪151.90 (4.2%) |
| רמי לוי 1 | 0/9 | ₪2821.18 | ₪2673.18 | ₪2673.18 | ₪148.00 (5.2%) | ₪148.00 (5.2%) |

| Basket | Shufersal 1: public / club items · saving club off → on | Rami Levy 1: same | Carrefour 89: same |
|---|---|---|---|
| משפחה עם ילדים | 4 / 0 · ₪20.30 (4.0%) | 5 / 0 · ₪18.50 (4.3%) | 1 / 0 · ₪6.00 (1.2%) |
| סטודנט | 4 / 0 · ₪12.60 (4.5%) | 1 / 0 · ₪2.00 (0.9%) | 5 / 0 · ₪16.60 (5.7%) |
| כשר מהדרין | 1 / 0 · ₪3.00 (1.1%) | 2 / 0 · ₪4.00 (1.7%) | 0 / 0 · ₪0.00 (0.0%) |
| טבעוני | 3 / 0 · ₪21.60 (5.5%) | 5 / 0 · ₪35.30 (13.2%) | 7 / 0 · ₪33.10 (8.0%) |
| ניקיון וטואלטיקה | 2 / 0 · ₪7.00 (1.9%) | 7 / 0 · ₪21.60 (7.2%) | 3 / 0 · ₪6.00 (1.6%) |
| אירוח בסוף השבוע | 5 / 0 · ₪35.70 (5.8%) | 4 / 0 · ₪26.20 (5.2%) | 4 / 0 · ₪31.60 (4.9%) |
| תינוק | 1 / 0 · ₪6.60 (1.6%) | 2 / 0 · ₪10.40 (3.0%) | 3 / 0 · ₪21.00 (4.9%) |
| בסיס חסכוני | 4 / 0 · ₪14.50 (4.5%) | 5 / 0 · ₪13.50 (5.0%) | 4 / 0 · ₪13.60 (4.2%) |
| ארוחת בוקר בריאה | 2 / 0 · ₪15.80 (4.1%) | 3 / 0 · ₪16.50 (6.6%) | 2 / 2 · ₪17.80 (4.7%) → ₪24.00 (6.3%) |

Public promotions save 3.8–5.2 % per branch. With these baskets only Carrefour shows a club saving: Shufersal's supermarket
branches published no club prices that day, and Rami Levy's few club deals (pads, chocolate, soy sauce, cookies) are not in the
baskets. A targeted check (`data/eval-club-check.json`, reported apart) shows the club path at every enabled chain: members pay
₪71.90 instead of ₪110.60 at Shufersal BE 145, ₪26.70 instead of ₪46.50 at Rami Levy 1, ₪37.90 instead of ₪83.60 at Carrefour 89, ₪23.60 instead of ₪50.80 at Victory 65.
Victory was enabled after the first run, so it joins the household table in the day-2 and day-3 measurements.

## Design system

The interface follows **Apple's Human Interface Guidelines** (HIG, <https://developer.apple.com/design/human-interface-guidelines/>),
translated to a Hebrew, right-to-left web app. The rules are in [docs/DESIGN_BRIEF.md](docs/DESIGN_BRIEF.md): 8 px spacing grid
and 16 px screen margins; a system font stack with Hebrew fallbacks and the HIG text styles as CSS variables in `rem`; semantic
colour tokens for light and dark mode, every text pair at least 4.5:1; web versions of the large-title navigation bar, segmented
control, grouped inset lists, bottom sheets and pill buttons, with Lucide or Phosphor icons (not SF Symbols); motion rules with
`prefers-reduced-motion` support; touch targets of at least 44×44 px.

Each value in the brief says where it comes from: a cited HIG page, or a project choice. The HIG states principles for motion,
not durations, so the 200–350 ms durations, 30 ms stagger, spring and 0.97 press scale are project choices that follow those
principles. Every UI change from Phase 6 on follows the brief. Phase 6 added three tokens to it (`--tint-on-fill`,
`--segment-selected`, the elevated sheet colours), each contrast-checked in both modes.

**Chain registry.** [data/chains.json](data/chains.json) lists the 37 chains of the database by chain id: Hebrew and English
display names, aliases, a `major` flag (the owner's list plus every chain with 30 or more stores), two brand colours each with the
text colour on it (`color`/`color_on`, `color2`/`color2_on`, every pair at least 4.5:1) and a logo path. `matchChain()` in
`@grocery/shared` resolves a store's chain by id, then by a whole-word alias in its chain or store name, else generic; tests run it
over all 37 chains and every distinct store name in the database. A store row shows the chain's two colours as a stripe on its
leading edge, tints the row with the first (8 % light, 14 % dark), and draws the chain name in that colour only where it reaches
4.5:1 on the tinted row (otherwise in the normal text colour). Zol uBegadol has no verified colour and is neutral; non-major
chains have no colours.

**Logo policy.** No chain logo is shown. [docs/BRAND_ASSETS.md](docs/BRAND_ASSETS.md) records each major chain's official logo
source, its URL, the date and what its published terms say: none grants permission to use the logo, so on 2026-12-02 the owner
approved none, and nothing was downloaded. Every chain shows the generic Lucide cart icon. The pipeline is kept: setting `logo` in
`data/chains.json` to a file under `apps/web/public/logos/` shows that logo (28 px in the 36 px container), after written
permission or legal advice (backlog).

**Screenshots** of the results list and the settings sheet, light and dark, mobile and desktop: [docs/screenshots/v0.6](docs/screenshots/v0.6/README.md).

## Accessibility

Phase 8 (v0.8.0). Full write-up, findings and the screen-reader checklist: [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md).

**axe-core 4.10 per route** (WCAG 2.0/2.1/2.2 A + AA and best practices, 390 px, demo data; `tests/accessibility.spec.ts` in CI):

| Route / state | Light | Dark |
|---|---|---|
| / (new user: onboarding) | 0 | 0 |
| /basket | 0 | 0 |
| /basket (search results) | 0 | 0 |
| /location | 0 | 0 |
| / (results) | 0 | 0 |
| / (results, score details open) | 0 | 0 |
| / + location sheet | 0 | 0 |
| / + clubs sheet | 0 | 0 |
| /store/0 | 0 | 0 |
| /account (signed out) | 0 | 0 |
| /account (signed in) | 0 | 0 |

22 scans, 0 violations. Touch targets: 0 below 44 px on all 11 states (`scripts/targets.mjs`).

**Manual checklist** (all automated in `tests/accessibility.spec.ts` unless marked):

- [x] Every interactive element takes a tap in a 44 px circle (hit-tested) on every screen and sheet state at 390 px.
- [x] Basket controls name the product ("הוסף חלב 3%", "הפחת …", "הסר …"); a quantity change is spoken.
- [x] Prices are read with the currency ("12.90 שקלים"); numbers and distances via `Intl.NumberFormat('he-IL')`.
- [x] Results: a list per group, a heading per store; rank, name, address, total, "הכי זול", comparison line in screen order.
- [x] Sheets are dialogs named by their title; focus in, Tab trapped, Escape closes, focus returns to the opener.
- [x] The auto-refresh is announced ("מעדכנים את התוצאות…", then the outcome) in one polite live region.
- [x] Skip links reach the content and the results; the map has no tab stops and is replaced by a text summary.
- [x] A visible 2 px focus ring at ≥ 3:1 on every control, light and dark.
- [x] Contrast ≥ 4.5:1 text (axe) and ≥ 3:1 for rings, the selected segment's edge and text-field edges, both modes.
- [x] Never colour alone: "הכי זול" (text + icon), partial (text), selected segment (edge + weight), old price (words), stale price (text).
- [x] Directional icons mirror in RTL (chevrons; `.icon.dir`).
- [x] 200 % text at 390 px and a 320 px screen: no sideways scroll, no clipped labels.
- [x] New user → results → a store → back, with Tab / Enter / Escape only.
- [x] eslint-plugin-jsx-a11y (strict) passes.
- [ ] **NVDA pass over both journeys: not run** (blocked on this machine; to be done by a person with the checklist in
  docs/ACCESSIBILITY.md). What NVDA is given was recorded with `scripts/sr-tree.mjs` instead.

**Known limits:** the NVDA, VoiceOver and TalkBack passes are open; the map offers no keyboard zoom or pan (the list carries the same
information); the sheet's drag-to-close has no keyboard twin besides Escape and the close button; numbers inside the server's prose
other than prices keep the server's formatting.

**Earlier:** v0.6.0/v0.7.0 had 0 axe violations on 16 scans; v0.5.0 had `link-in-text-block` on the map attribution and
`target-size` on overlapping pins; v0.0.0 findings in section 6 of [docs/SYSTEM_DISCOVERY_REPORT.md](docs/SYSTEM_DISCOVERY_REPORT.md).

## API

All endpoints are under `/v1`. The full reference, with every request and answer, is [docs/API.md](docs/API.md); interactive docs
at `http://localhost:4000/docs`, OpenAPI file `docs/openapi.json` (regenerate with `pnpm --filter @grocery/api openapi`).
Errors use `{ "error": { "code", "message" } }` with a stable code; the list and HTTP statuses are in [docs/ERROR_CODES.md](docs/ERROR_CODES.md).

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /health`, `GET /status` | – | health: database, store data, price-source rate limit and queue, cache freshness, last refresh (503 when the database is down); store-data readiness and geocoding progress |
| `GET /products/search?q=` | – | product autocomplete by name or barcode |
| `GET /clubs`, `GET /settings` | – | `{ items, chains, demo }`: the clubs a user can choose (only of chains with club data), every chain with `clubData`, demo flag; user-adjustable setting ranges; comparison budget, whether streaming pays off, whether partial stores are listed, the ranking modes (`compare.budgetMs`, `compare.streaming`, `compare.showPartialStores`, `compare.rankingModes`) |
| `GET /stores/near`, `GET /geocode?q=` | – | stores in a radius; address → coordinates |
| `POST /baskets/compare` | – | basket + location + radius + preferences → ranked single-store options in `preferences.rankingMode` (full baskets first, then stores with `complete: false` and `missingItems`; each with `relative` and `comparisonLine`); `partial` + `pending` when the time budget runs out; `meta.clubs` = `clubData` per chain in range |
| `GET /compare/stream?q=` | – | the same comparison as Server-Sent Events: `progress` events (cached stores at once, then more), then `done` or `error`; `q` = the request as base64url JSON |
| `POST /areas/prepare` | – | a location was set: `{ area, prewarm: { enabled, queued } }`; the area name is the town of the nearest stores (≤ 15 km); with real prices the area's prices are queued at pre-warm priority (behind a running comparison, ahead of the planned refresh; the same area at most every 10 min) |
| `GET /baskets/sample` | – | a new user's starter basket: the staples of `data/popular-baskets.json` by barcode, searches as a fallback |
| `POST /auth/anonymous`, `/auth/register`, `/auth/login` | – / Bearer | anonymous start; register (upgrades the anonymous account); login — with the device's anonymous token it **merges** that account's preferences and baskets into the logged-in one (account wins on conflict, anonymous fills gaps) and removes it; the answer says what was merged (`merged`) |
| `GET /me` | Bearer | the account of the token: `{ id, email, isAnonymous }` |
| `GET/POST /baskets`, `GET/PUT/DELETE /baskets/:id` | Bearer | saved baskets |
| `GET/PUT /me/preferences` | Bearer | preferences: clubs, ranking mode, distance weight, unlocated stores, borrowed-price ratio, radius, `lastLocation`, `recentLocations` (≤ 3); `savedAt` set by the server |

## Phase log

| Date | Phase | Branch | Tag | Summary |
|---|---|---|---|---|
| 2026-12-01 | 0 | main | v0.0.0 | Baseline import into git; no application changes. Real-data compare median 11.7 s (max 59.7 s); demo compare p50 9–21 ms |
| 2026-12-01 | 1 | feature/01-safety-net | v0.1.0 | Time budget (8 s per PriceIL request, 15 s per comparison) with partial results; stable error codes shown in Hebrew; client timeouts; skeleton loaders; measure script; first-version screenshots. Real uncached compare 39.3 s → 15.0 s (partial, PriceIL flaky during the run); demo unchanged within noise |
| 2026-12-01 | 1 (fix) | fix/early-partial-response | v0.1.1 | A comparison answers as soon as every store answered, failed once or is on the skip list; failing stores are retried in the background, yielding to users' requests; measure script measures true repeats; screenshots moved to docs/screenshots/v0. Real repeat compare 15.0 s → 12 ms (API), 15.1 s → 68 ms (UI, often partial); cold still 15 s (Phase 2) |
| 2026-12-01 | 2 | feature/02-price-cache | v0.2.0 | Item-level price cache with stale-while-revalidate, prioritized request queue (18/min, tokens spent at send), background refresh by user value, streaming results, 14 kB less JS per page. Real repeat compare 15 ms with 40/40 stores priced (was 15 s partial); first store shown in 14 ms; cold still bounded at 15 s; max 17 PriceIL requests in any 60 s |
| 2026-12-01 | 3 | feature/03-clubs-real-data | v0.3.0 | Research: PriceIL supplies no club or promotion data for any of its 31 chains (docs/CLUBS_DATA.md); data/clubs.json lists them all with has_club_data: false, no estimated discount rules. One applyClubPricing() for demo and real modes; meta.clubs and /v1/clubs report club data per chain (RESULT_VERSION 7). The club selector shows only chains with club data, explains the rest, and never shows an empty list; demo clubs labelled as demo data. TECHNICAL.md PriceIL section rewritten for the price cache flow |
| 2026-12-01 | 4 | feature/04-ranking-ux | v0.4.0 | Ranking modes cheapest (default) / nearest / balanced with a deterministic order; a comparison line per store (vs. the cheapest total and the nearest store); stores with missing items listed after every full basket, marked, with a partial total (SHOW_PARTIAL_STORES); auto-refresh after the first comparison (400 ms debounce, one request per burst, newer cancels older, old results dimmed). Requests per action unchanged (1 compare; same price-source requests in every mode, tested); real-data timings measured during a PriceIL outage (re-measured healthy in Phase 5) |
| 2026-12-01 | 5 | feature/05 (design brief) | v0.5.0 | Design brief docs/DESIGN_BRIEF.md from Apple's HIG (spacing, type scale, colour tokens with contrast checks, components, motion, touch targets; HIG values cited, motion numbers marked as project choices); README Design system section. v0.3.0 and v0.4.0 real-data timings re-measured with PriceIL healthy (cold cache, partial at the 15 s budget on the free plan). No application code changes |
| 2026-12-02 | 7 | feature/07-onboarding-account | v0.7.0 | Home = results: a saved location compares with no tap (a result younger than 15 min is shown as it is); a new user gets one card with two equal options (device location, asked only on the tap; address) and a sample basket of curated staples, and the comparison starts as soon as a location exists. Location bar with the area name (from the nearest stores) and a one-tap "שינוי" (location sheet); last 3 places. Preferences (ranking mode, radius, last/recent places and the rest) read from the server on startup and after login, written 800 ms after a change. Login merges the anonymous account (account wins on conflict, anonymous fills gaps, recent places joined, baskets kept; tested). Account page: email, editable preferences, logout as a destructive row. Area pre-warm queued at background priority when a location is set; no measurable effect on a first comparison on the free plan. Taps: new user 5 → 1 (+ browser prompt), returning 1 → 0. Demo timings within noise, requests per action unchanged; axe 0 violations including the onboarding card. `.gitattributes` (LF) |
| 2026-12-02 | 8 | feature/08-accessibility | v0.8.0 | Accessibility beyond axe. Touch targets hit-tested on every screen and sheet state at 390 px: 0 below 44 px (checkbox rows edge to edge, 44 px map zoom, pins drawn not tapped, attribution link in a 44 px row). Prices via `Intl.NumberFormat('he-IL')` and read as "שקלים"; results as lists with a heading per store in screen order; map `aria-hidden` with no tab stops and a text summary; attribution 16.8:1; sheets trap focus and return it; one polite live region for the auto-refresh; focus kept after onboarding; skip link to the results; segmented control with arrow keys and a 3:1 edge; text fields with a 3:1 edge; names carry the product/store; the nav wraps at 200 % text. axe 0 on 22 scans; jsx-a11y (strict) in CI; `tests/accessibility.spec.ts` (axe per state, targets, rings, sheets, live region, colour, 200 %/320 px, keyboard-only journey). NVDA pass not run (blocked on this machine; checklist in docs/ACCESSIBILITY.md) |
| 2026-12-02 | 6 | feature/06-visual-identity | v0.6.0 | Chain registry data/chains.json (37 chains by id; names, aliases, major flag, two brand colours per chain, all pairs ≥ 4.5:1) and matchChain(), tested over every chain and store name in grocery.db. docs/BRAND_ASSETS.md: official logo sources and terms of the major chains; none grants permission, so no logo is used (generic cart icon; backlog). Every screen restyled per docs/DESIGN_BRIEF.md in light and dark: large-title navigation bar, grouped inset lists, segmented control, location and clubs bottom sheets, pill buttons, store rows with the chain's two-colour stripe and tint, "הכי זול" as text with a check icon, hollow grey map pins for partial stores. CSS-first motion (no animation library) with reduced-motion fallbacks. axe 0 violations on every page (v0.5.0: 1–2 on /results); 60 fps when scrolling, re-ranking smoother than v0.5.0 but below 60 fps on a 4× throttled phone; page loads within noise except the /location LCP (+32 ms, a later LCP element; content on screen sooner). First-load JS +10 kB on /results |
| 2026-12-02 – 2026-12-06 | 9 | feature/09-release | v1.0.0 | Release. Page-load regression traced to hydration waiting for the response validator (Zod chunk + full re-check of the saved result): a saved result whose fingerprint matches is shown at once, anything else checked as before; under CPU load results p50 −20 to −44 ms, store detail −24 to −80 ms (two alternating runs); idle, `measure.mjs` store detail p50 148 → 120 ms, results level. Results open with one render instead of two; the map starts after the list's entrance; frame rate unchanged on an idle machine (3 alternating rounds; the gain of one loaded round did not hold up); list windowing tried and dropped. `/v1/health` with database, rate limit, queue, cache freshness, last refresh (503 on a database failure); error codes in the request log; no secrets (tested). An integration test per endpoint tied to docs/API.md and the OpenAPI document; club pricing and job-queue tests. `pnpm test` without Playwright, `pnpm e2e` for the browser suite; CI split into six jobs; `scripts/ci-local.sh`. docs/ARCHITECTURE.md, docs/API.md, CHANGELOG.md; backlog cleaned up. `pnpm test` 458 passed; `pnpm e2e` 80 passed (1 opt-in live test skipped); `scripts/ci-local.sh` all five jobs passed. `--real` not run: PriceIL `GET /stores` answered 500 on 2026-12-06 |
| 2026-12-06 | 9 (fix) | fix/db-guard | v1.0.1 | Database guard after the v1.0.0 measurement incident (a hand-started demo API on the default path replaced the 1968 real stores with the 55 demo stores; restored from a copy). The API refuses to start in demo mode on a database with real price-source data (stores outside the demo set, real store-sync markers, cached prices) unless `DEMO_ALLOW_REAL_DB=1`; the message says what to do; tested, including the API process itself. Daily backup into `apps/api/data/backups/` (newest 7), `pnpm db:backup`. Measurement and browser-check scripts start their own demo API on `DATABASE_PATH=:memory:` unless `--api` is given; CI boots the production API on `:memory:`. Backlog: `measure.mjs --real` for v1.0.0 when PriceIL's store list is back |
| 2026-12-06 | 9 (fix) | fix/backlog-cleanup | v1.0.2 | Backlog cleanup. `taps.config.ts` starts its own `:memory:` demo API (or `TAPS_API=<url>`). The clubs screen gives one sentence per chain state (included / few / none) from `clubData` and an optional `clubDeals` count in `/v1/clubs`, with no blanket club-price promise. Backlog items left: chain logos (needs permission), NVDA pass (needs a person), `measure.mjs --real` (needs PriceIL; quota frozen), price alerts and the native app (larger than an hour). Typecheck and lint clean; test suites deferred to the next verification window |
