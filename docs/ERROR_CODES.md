# API error codes

Every error response of the API has the same shape:

```json
{ "error": { "code": "PROVIDER_UNAVAILABLE", "message": "The price source is unavailable", "details": "optional" } }
```

`code` is stable and is the only thing a client should act on. `message` is English, for developers and logs; it is never shown to
users. The web app maps every code to a Hebrew message (`apps/web/src/lib/errors.ts`) and shows a generic Hebrew message for any code it
does not know. The list lives in `packages/shared/src/schemas/errors.ts` (`API_ERROR_CODES`, `CLIENT_ERROR_CODES`); a test
(`apps/api/src/test/error-codes.test.ts`) checks that each code comes with its documented HTTP status.

## Codes sent by the API

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_ERROR` | 400 | The request body or query failed validation (`details` lists the fields), or a value is outside the allowed range (e.g. `borrowedPriceRatio`). |
| `BAD_REQUEST` | 400 | Any other malformed request (e.g. invalid JSON). |
| `UNAUTHORIZED` | 401 | Missing, expired or invalid bearer token. |
| `INVALID_CREDENTIALS` | 401 | Login with a wrong email or password. |
| `NOT_FOUND` | 404 | Unknown route, or a basket that does not exist / belongs to someone else. |
| `EMAIL_TAKEN` | 409 | Register with an email that already has an account. |
| `RATE_LIMITED` | 429 | This client sent too many requests to the API (`RATE_LIMIT_MAX`, `COMPARE_RATE_LIMIT_MAX`). |
| `INTERNAL` | 500 | Unexpected server error (details are logged, never sent). |
| `NOT_IMPLEMENTED` | 501 | A reserved feature (Google login). |
| `PROVIDER_UNAVAILABLE` | 502 | The price source failed or none of the stores it was asked about answered. |
| `GEOCODER_UNAVAILABLE` | 502 | The address lookup service failed. |
| `PROVIDER_RATE_LIMIT` | 503 | The price source refused because its request quota (20/minute on the free plan) is used up. |

## Codes produced by the client

| Code | When |
|---|---|
| `NETWORK` | The server could not be reached. |
| `TIMEOUT` | No answer within the client's timeout. For a comparison: the server's budget (`GET /v1/settings` → `compare.budgetMs`) plus 5 s. |
| `BAD_RESPONSE` | The answer did not match the expected schema (the app and the server are different versions). |

## Not errors

These situations are normal `200` answers of `POST /v1/baskets/compare`, described by fields of the response:

| Situation | Field |
|---|---|
| No stores within the radius | `meta.noStoresInRange: true` (with `meta.coverage` saying where the nearest store is) |
| The store list is still loading (first start with real prices) | `meta.storesLoading: true` |
| The time budget ran out before every store answered | `partial: true`, `pending: [store ids]` — the stores priced so far are ranked |
| No store carries the whole basket | `options: []`, `meta.fullBasket.blockers` lists the missing items |
| Items no store nearby carries | `meta.notFoundNearby` |
