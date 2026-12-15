# API reference (v1)

Every endpoint of the API, as of v1.0.0. The machine-readable contract is [openapi.json](openapi.json) (regenerate with
`pnpm --filter @grocery/api openapi`); a running API serves it interactively at `http://localhost:4000/docs` (raw JSON at
`/docs/json`). Request and response schemas live in `packages/shared/src/schemas` (Zod) and are shared by the API and the web app.

`apps/api/src/test/endpoints.test.ts` calls every endpoint below, with its success answer and its typical error, and fails when this
list, the OpenAPI document and the test's own list differ.

## Conventions

- **Base path** `/v1`, JSON in and out (`Content-Type: application/json`), except the comparison stream (`text/event-stream`).
- **Auth.** Endpoints marked *Bearer* need `Authorization: Bearer <token>`. A token comes from `POST /v1/auth/anonymous`,
  `/auth/register` or `/auth/login` and is valid for 90 days. Anonymous accounts count: a device starts anonymous and can save
  baskets and preferences from the first moment.
- **Errors** always have the shape `{ "error": { "code", "message", "details"? } }`. `code` is stable and the only thing a client
  should act on; `message` is English, for developers. Codes and statuses: [ERROR_CODES.md](ERROR_CODES.md).
- **Rate limits** per client IP: `RATE_LIMIT_MAX` requests per `RATE_LIMIT_WINDOW` (default 120 per minute) on every endpoint
  except `/health` and `/status`; the comparison endpoints have their own `COMPARE_RATE_LIMIT_MAX` (default 30). Over the limit:
  429 `RATE_LIMITED`.
- **Money** is shekels including VAT, as numbers (`12.9`); the client formats them. **Distances** are kilometres, straight line.
- **Logging.** Each request is logged as one line, `METHOD path status ms [code]` (no query string; a free-text `q` only as its length
  and a hash; no Hebrew).

## Meta

### `GET /v1/health`

Liveness and operator state. No auth, no rate limit. 200 when the database answers (`status` `ok` or `degraded`), **503** with
`status: "error"` when it does not.

```json
{
  "status": "ok",
  "provider": "priceil",
  "uptimeSeconds": 5321,
  "database": { "ok": true, "latencyMs": 0.4 },
  "stores": { "ready": true, "count": 771 },
  "priceSource": { "limit": 18, "windowSeconds": 60, "available": 11, "blockedForSeconds": 0, "waiting": 0, "inFlight": 1, "maxInFlight": 2, "keyed": false },
  "queue": { "depth": 42, "byStatus": { "queued": 41, "running": 1, "done": 380, "failed": 3 } },
  "cache": { "rows": 5120, "stale": 310, "staleAfterHours": 6, "oldest": "2026-12-01T20:11:04.000Z", "newest": "2026-12-02T09:41:12.000Z" },
  "lastRefresh": { "at": "2026-12-02T09:40:00.000Z", "jobs": 66 }
}
```

- `degraded`: the store list is still loading on the first start, or the price source answered 429 and the client is waiting
  (`priceSource.blockedForSeconds` > 0).
- `priceSource`, `queue`, `cache` and `lastRefresh` are `null` with demo data (no external source). `keyed` says whether a
  PriceIL key is set; the key itself, the JWT secret, URLs and file paths never appear (tested).
- `snapshots` (Phase 11 Layer 3; `null` with `FAST_ENGINE=off`): `{ engine, chains, areas, stores, memoryMb, capMb, paused,
  pausedSeconds, oldestAgeSeconds, hitRate, fastAnswers, fallbacks, lastFallback: "deadline" | "error" | null, shadowRate,
  shadowDifferences, shadow: { sampled, same, differences, skipped, errors, lastDifferenceAt } }`. `degraded` also when `paused` has
  lasted more than 10 minutes.

### `GET /v1/status`

Store-data and price-cache progress, for the first start with real prices: `{ provider, stores: { ready, count, byPrecision,
geocoding: { done, total } | null }, prices: { running, lastPlan, jobs, cache, done, failed, queuedRequests } | null, promotions,
priceFiles, fastEngine }`. `fastEngine` (null with `FAST_ENGINE=off`) is health's `snapshots` block plus `areaList`: the areas held,
most recently used first, `{ id, radiusKm, stores, rows, ageSeconds, idleSeconds }`; `id` is a hash, never the location.

### `GET /v1/settings`

Defaults and allowed ranges of the user-adjustable settings, all from the server's environment, so the web app builds its controls
from them: `borrowedPriceRatio { default, min, max }`, `unlocatedStores { maxPerComparison }`, and `compare { budgetMs,
streaming, showPartialStores, rankingModes, defaultRankingMode }`.

## Catalog and location

### `GET /v1/clubs`

`{ items, chains, demo }`: the loyalty clubs a user can choose (only clubs of chains whose data has club prices), every chain with
its `clubData` flag, and whether this is demo data. See [CLUBS_DATA.md](CLUBS_DATA.md).

### `GET /v1/products/search`

Query `q` (1–100 characters, Hebrew name or barcode), `limit` (1–50, default 10). `{ items: [{ id, gtin, nameHe, brand, category,
size, isWeighted }] }`. 400 `VALIDATION_ERROR` for an empty `q`.

### `GET /v1/stores/near`

Query `lat`, `lng`, `radiusKm` (0.5–50, default 5). `{ items: [{ id, chainId, chainName, name, address, city, location,
distanceKm }] }`, nearest first, at most 100.

### `GET /v1/geocode`

Query `q` (2–200 characters): an address, street or town in Israel → `{ items: [{ label, location: { lat, lng } }] }`. Nominatim
by default, Google with `GEOCODER=google`. 502 `GEOCODER_UNAVAILABLE` when the service fails.

### `POST /v1/areas/prepare`

The user set a location. Body `{ location: { lat, lng }, radiusKm?, productIds? }` → `{ area, prewarm: { enabled, queued } }`.
`area` is the town most of the nearest stores (within 15 km) are in, for the location bar (`null` when none). With real prices the
area's prices are queued at pre-warm priority (behind a running comparison, ahead of the planned refresh; the same area at most
once per 10 minutes); with demo data `enabled` is false.

## Comparison

### `POST /v1/baskets/compare`

Body:

```json
{
  "items": [{ "productId": "prd_…", "qty": 2 }],
  "location": { "lat": 32.08, "lng": 34.78 },
  "radiusKm": 5,
  "preferences": { "clubs": [], "rankingMode": "cheapest", "distanceWeight": 0.5, "includeUnlocated": false, "borrowedPriceRatio": 3 },
  "topN": 5
}
```

Answer `{ options, unlocatedOptions, meta, partial, pending }`:

- `options`: single-store options in `rankingMode` order (`cheapest`, `nearest`, `balanced`). Stores that carry the whole basket
  come first (`complete: true`); stores missing items follow (`complete: false`, `missingItems`), never ranked among full baskets.
  Each option has its `items` (unit price, totals, applied promotions, match kind, price date), `subtotal`, `savings`,
  `clubSavings`, `finalTotal`, `score` and `scoreBreakdown`, `relative` (difference to the cheapest full basket) and a Hebrew
  `comparisonLine` and `explanation`.
- `unlocatedOptions`: with `includeUnlocated`, stores whose location is unknown, ranked by price only.
- `meta`: `generatedAt`, `provider`, store counts (`candidateStores`, `evaluatedStores`, `fullBasket`), `noStoresInRange` and
  `coverage`, `storesLoading`, `failedChains`, `unknownProductIds`, `notFoundNearby`, `clubs` (club data per chain in range),
  `rankingMode`, `sourceCalls` (the requests the source got for this answer).
- `partial` / `pending`: the time budget (`COMPARE_BUDGET_MS`, 15 s) ran out before every store answered; the stores priced so far
  are ranked and the rest are listed in `pending`.

400 `VALIDATION_ERROR` for an empty basket or an out-of-range value; 502 `PROVIDER_UNAVAILABLE` / 503 `PROVIDER_RATE_LIMIT` when the
price source fails. The normal "nothing found" situations are 200 answers (ERROR_CODES.md, "Not errors").

### `GET /v1/compare/stream`

The same comparison as Server-Sent Events. Query `q` = the request body above as base64url JSON. Events: `progress` (a partial
answer of the same shape: cached stores at once, then more as they are priced), then one `done` (the final answer, identical to
`POST /baskets/compare`) or `error` (`{ error: { code, message } }`). The web app uses it when `GET /v1/settings` says
`compare.streaming` (real prices). 400 for a `q` that is not a valid request.

### `GET /v1/baskets/sample`

A new user's starter basket: `{ items: [{ productId, nameHe, qty: 1 }] }`, the staples of `data/popular-baskets.json` the active
source carries (by barcode; searches as a fallback). Cached for an hour.

## Auth and account

### `POST /v1/auth/anonymous`

Starts an anonymous account: `{ token, user: { id, email: null, isAnonymous: true } }`.

### `POST /v1/auth/register`

Body `{ email, password }` (password ≥ 8 characters). With the bearer token of an anonymous account, that account (its baskets and
preferences) becomes the registered one; otherwise a new account. 409 `EMAIL_TAKEN`.

### `POST /v1/auth/login`

Body `{ email, password }`. With the bearer token of the device's anonymous account, that account's preferences and baskets are
merged into the logged-in one (the account wins on conflict, the anonymous data fills gaps; an identical basket is not duplicated, a
same-named one is renamed "… (2)") and the anonymous account is removed; the answer then also has `merged`. 401
`INVALID_CREDENTIALS`.

### `POST /v1/auth/google`

Reserved for Google sign-in: 501 `NOT_IMPLEMENTED`.

### `GET /v1/me`

*Bearer.* `{ id, email, isAnonymous }` of the token's account. 401 `UNAUTHORIZED`.

### `GET /v1/me/preferences`

*Bearer.* `{ clubs, rankingMode, distanceWeight, includeUnlocated, borrowedPriceRatio?, radiusKm, lastLocation, recentLocations,
savedAt? }`. An account that never saved preferences has no `savedAt` (the web app then writes the device's settings to it).

### `PUT /v1/me/preferences`

*Bearer.* The same object; the server sets `savedAt`. `recentLocations` holds at most 3 places, newest first. 400 for an
out-of-range value.

## Saved baskets

All *Bearer*; a basket belongs to one account, and another account's basket answers 404 `NOT_FOUND`. A basket is
`{ id, name, items: [{ productId, qty, nameHe }], updatedAt }` (name 1–100 characters, at most 100 items).

### `GET /v1/baskets`

`{ items: [basket] }`, newest first.

### `POST /v1/baskets`

Body `{ name, items }` → 201 with the new basket.

### `GET /v1/baskets/{id}`

One basket. 400 for an id that is not a UUID, 404 when it does not exist.

### `PUT /v1/baskets/{id}`

Replaces its name and items; returns the basket.

### `DELETE /v1/baskets/{id}`

204; 404 when it does not exist.
