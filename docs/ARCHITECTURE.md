# Architecture (v1.0.0)

How the pieces fit and how data moves between them. The comparison rules, store placement and every setting are in
[TECHNICAL.md](TECHNICAL.md); the price-source design and its measurements in [PRICEIL_NOTES.md](PRICEIL_NOTES.md); every endpoint in
[API.md](API.md).

## Components

```mermaid
flowchart LR
  subgraph Browser["Browser: Next.js web app (Hebrew, RTL)"]
    UI["Pages: / (results), /basket, /location, /store/[i], /account"]
    ST[("localStorage: basket, location, preferences, last result + fingerprint, token")]
    UI <--> ST
  end
  UI -- "REST /v1 (JSON)" --> API
  UI -- "GET /v1/compare/stream (SSE)" --> API
  UI -- "map tiles" --> OSM[(OpenStreetMap tiles)]

  subgraph Server["apps/api: Fastify 5 + Zod"]
    API[Routes /v1] --> CS[CompareService]
    CS --> ENG["engine: evaluate, promotions, clubs, score, rank"]
    CS -- "1. read" --> PC[(price_cache)]
    CS -- "2. misses, within the 15 s budget" --> F[PriceFetcher]
    CS -- "3. the rest of the area" --> J[(fetch_jobs)]
    R["PriceRefresher: plans every 10 min by user value; pre-warm on POST /areas/prepare"] --> J
    R --> F
    F --> Q{{"PriceIlClient queue: user > retry > background; 18/min, 2 in flight"}}
    F -- "every answer, late ones too" --> PC
    API --> ACC[(users, baskets, preferences)]
    SYNC["StoreSync: branch list on start and every 24 h; geocoding in the background"] --> DB[(stores, products, FTS)]
    CS --> DB
    API --> H["/health, /status: DB, queue, cache freshness, rate limit"]
  end
  Q --> PIL[(PriceIL API, 20 req/min free)]
  SYNC --> GEO[(Nominatim or Google)]
  API -- "GET /v1/geocode" --> GEO
  MOCK[Demo data provider] -. "PRICE_PROVIDER=mock" .-> CS
```

One process and one SQLite file (`apps/api/data/grocery.db`, WAL) hold everything; Redis is an optional shared cache for raw
PriceIL answers (`REDIS_URL`), otherwise an in-process LRU. `packages/shared` holds the Zod schemas both sides use: the API validates
requests with them and checks every comparison answer before it is sent; the web app checks every answer it receives.

| Package | Role |
|---|---|
| `apps/web` | Next.js 15 / React 19 client pages (prerendered shells, all data client side), Leaflet map |
| `apps/api` | Fastify API: routes (`app.ts`), comparison (`compare/`, `engine/`), price cache and refresh (`prices/`), sources (`providers/`), store sync and geocoding (`sync/`, `geocode/`), SQLite (`db/`, `repos/`, `migrations/`) |
| `packages/shared` | Request/response schemas and the chain registry (names, colours) |
| `apps/e2e` | Playwright tests and the measurement / accessibility scripts |

## Data flow

### Opening the app (returning user)

1. The page shell is static HTML; React hydrates and reads `localStorage`.
2. A saved result is shown at once when it carries this app version's `RESULT_VERSION` and its fingerprint (FNV-1a of its JSON,
   written when it was saved) still matches: it is then the very result that passed the schema when it arrived. Anything else is
   checked against the schema (Zod, loaded on demand) and dropped if it fails.
3. In the background: `GET /v1/me/preferences` (settings saved on the account win over the device's) and, if the saved result is
   older than 15 minutes, a new comparison. The map loads after the list's entrance has finished.

### A comparison

1. A change of basket, place, radius, club or ranking mode re-runs the comparison after 400 ms of quiet (one request per burst; a
   newer one cancels an older one). The request goes to `POST /v1/baskets/compare`, or with real prices to `GET /v1/compare/stream`
   so stores appear as they are priced.
2. `CompareService` finds the stores in range, takes each chain's nearest branch first, reads their prices from `price_cache`, and
   asks PriceIL only for what is missing or stale, within the time budget (15 s); stores that do not answer in time are `pending`.
   Late answers are still stored. The rest of the area is queued as `fetch_jobs` for the background.
3. The engine prices each store's basket (promotions; club prices only for a member of a chain with club data), scores it
   (total + round-trip distance × weight + a penalty for less reliable matches) and ranks single stores by the chosen mode: full
   baskets first, stores with missing items after them, never mixed.
4. The answer is checked against the shared schema, sent, and saved by the web app with its fingerprint.

### Keeping prices warm (real data)

- Every PriceIL request goes through one queue: a user's comparison first, then retries, then background work; at most 18 requests a
  minute (the server allows 20) and 2 in flight; background work never takes the last quarter of the window. A 429 blocks the queue
  until the server's window resets.
- `PriceRefresher` plans every 10 minutes: baskets users compared in the last 30 days in their areas (recent and frequent first),
  then the popular baskets (`data/popular-baskets.json`). Setting a location (`POST /v1/areas/prepare`) queues that area at once at
  pre-warm priority.
- Prices older than `PRICE_CACHE_TTL_HOURS` (6) are still served and refreshed in the background.

### Accounts and preferences

A device starts with an anonymous account (`POST /v1/auth/anonymous`); baskets and preferences belong to the account. Registering
upgrades the anonymous account; logging in merges the device's anonymous data into the account (the account wins on conflict). The
web app writes preferences 800 ms after the last change.

### Observability

- One log line per request: method, path (no query string), status, duration and, for an error, its stable code; no Hebrew, free
  text only as length and hash. JSON in production, one readable line in development.
- `GET /v1/health`: database round trip, store data, the price source's rate limit and queue, price-cache freshness and the last
  refresh plan; 503 only when the database does not answer. `GET /v1/status`: store sync and geocoding progress. Neither shows a
  secret (tested).

### Data safety

- Demo mode (`PRICE_PROVIDER=mock`) checks the database before its store sync, which removes every store outside the demo set: on a
  database with real price-source data (other stores, a real source's store-sync markers, cached prices) it refuses to start unless
  `DEMO_ALLOW_REAL_DB=1` (`src/db/demo-guard.ts`). The e2e suite, the measurement scripts and CI use `DATABASE_PATH=:memory:`.
- `BackupScheduler` (`src/db/backup.ts`, on the API's own timer like the store sync and the refresh) copies a file database into
  `<database folder>/backups/` once a day with SQLite's online backup and keeps the newest 7; `pnpm db:backup` takes one at once.
