# Real-data validation pass — status and what is left

Session date: 2026-11-17. Work was stopped on request in the middle of step "borrowed-price cap" (see **Open / in progress**).

## State at the end of the first session (historical)

- `.env`: `PRICE_PROVIDER=priceil` (was `mock`). Switch back to `mock` for demo mode.
- API tests: **2 failing** (caused by the last, unfinished change — see below). Before that change: 276 passed, 0 failed.
- Typecheck: clean (`pnpm --filter @grocery/api typecheck`).
- The local dev API server started for this session was stopped. On the next start it re-syncs stores automatically
  (store-sync logic version bumped to `4`) and resumes background address geocoding (Nominatim, 1 req/s, ~700 addresses, ~13 min).

## Discrepancies found against the live PriceIL feed + real-world ground truth, and what was fixed

| # | Discrepancy (evidence) | Root cause | Fix (files) |
|---|---|---|---|
| 1 | 277 of 2002 real branches never shown (14%) | Stores whose city could not be resolved/geocoded were silently skipped | Items 2–5 below; now 131 skipped (124 have no city info at all, 7 unplaceable names) |
| 2 | Numeric `city` values ("7100", "469", "3570") only partly understood; code 229 mapped to גבעת סביון | They are official CBS locality codes; resolver only *learned* codes from store names (one guess wrong: 229 = גני תקווה) | Official CBS list shipped: `apps/api/src/providers/priceil/localities.json` (built by `apps/api/scripts/build-localities.mjs` from data.gov.il + Wikidata P3466 coordinates) |
| 3 | Typos/abbreviations: `ראשל"צ`→"ראשלצ", "כפרורדים", "גבעז זאב", "גדיידה מכר", "באקה גל-גרביה", "טירת הכרמל", "נצרת עילית" | Free-text city names compared literally | `cities.ts`: official-name matching (exact, squashed, aliases normalized like the input, unique hyphen segment, 1-letter same-length typo ≥7 letters, קיבוץ/מושב prefix); ambiguous names (רמות, חצור, גילה) deliberately NOT mapped |
| 4 | 254 stores with empty/"unknown" city dropped | Pipeline ignored the feed's `zipcode` field | Postcode→city learned from the feed itself (5/4/3/2-digit prefixes, strict agreement thresholds, old 5-digit codes accepted); postcode vetoes a city guessed from the store name (e.g. "חשמונאים 91" with a Tel Aviv postcode); an explicit city field is never overridden |
| 5 | Whole towns placed in the wrong city: אבן יהודה, מעלות, אריאל → Jerusalem; כרכור → Negev; ת"א → Haifa area; אפרת/עמנואל/אורנית/אלקנה 39–75 km off | City *names* geocoded as free text matched same-named streets; `countrycodes=il` + ", ישראל" hid West-Bank towns | Official centres from the CBS/Wikidata table (`StoreLocator.setKnownCities`, `provider.cityCentres()`); Nominatim `countrycodes=il,ps` (IL_BOUNDS check kept), no ", ישראל" suffix, city queries accept settlement-type results only (`geocoder.ts`, `store-locator.ts`, `address.ts`) |
| 6 | Address geocodes in other towns accepted (Yavne "האגוז 2" 10.7 km away, Ashkelon/Kfar Saba 17–19 km) | Fixed 20 km plausibility radius | Radius by locality size: 12 km for 24 largest cities, 6 km elsewhere (`maxKmFromCentre`); implausible cached geocodes are forgotten and retried instead of blacklisted |
| 7 | Online shops, dark stores, HQ/warehouses shown as nearby branches ("שופרסל ONLINE", "וולט מרקט", "מרלוג", "מרכז רשת", URL addresses) | `storeType` field ignored (2 = online only, 0 = office/logistics in the live data) | `isNonPhysicalStore` in `priceil-provider.ts` (34 records skipped) |
| 8 | Chain shown as "רשת 7290700100008" | No chain name in feed | Known name "חצי חינם" |
| 9 | Coca-Cola priced ₪54.65 / ₪82.80 | PriceIL group 14758 mixes pack sizes; group got ONE member's size (3.96 l = 12-pack) and name-matched 0.5 l bottles were "normalized" to it | `groupSize()` (size only when members agree / the name states it); startup backfill limited to single-barcode products; migration `005_real_data_repairs.sql` clears such sizes |
| 10 | Discount chains (Rami Levy, Osher Ad, Carrefour, Victory, Yochananof) never priced → never recommended | `/basket/compare` matches exact barcodes only, those chains are absent from it; breakdown budget filled by the chains compare lists | `chainDiverseOrder` (round-robin: every chain's best branch before any second branch), continue until every chain in range was tried (within `PRICEIL_MAX_TOTAL_CALLS`) — `compare/service.ts` |
| 11 | Same branch twice in results (96 duplicate records: all Carrefour, Shufersal "יוניברס", "BE אריאל") | Feed lists branches under two store ids; often only the OLDER record has prices | `onePerBranch` keyed by chain + branch name + city, prefers the copy compare prices |
| 12 | Cold compare took 60 s on the free tier | Product-detail lookups made only for display | Detail lookups only when they can change a price |
| 13 | Fixes would only apply after the 24 h sync interval | No versioning of placement logic | `STORE_SYNC_LOGIC_VERSION` (now `4`): older DB re-syncs on start and restarts the address pass as a one-time bulk job |
| 14 | DB-file test failed with EPERM hiding the real assertion | Test did not close the DB before deleting it on Windows | `repos/accounts.test.ts` closes in `finally` |

Verified NOT a defect: stale `lastUpdateDate` alone does not mean a branch is closed (35 such Mahsanei HaShuk branches still have live prices).
Victory City Tel Aviv branches (put up for sale Dec 2023 per ynet/Calcalist) have stale records AND no prices, so they never reach results.

Verified live after the fixes (comparison basket: לחם אחיד פרוס, קוקה קולה, חלב תנובה 3%):
Jerusalem centre (5 different chains in top 5, no out-of-town stores, sane prices), Even Yehuda, Modiin Illit, Ariel, Ma'alot,
Mitzpe Ramon (sparse: only Shufersal Deal) — all return local, correctly placed stores. Audit: 1827 placed stores checked against
official centres, none > 12 km off.

Regression tests: `apps/api/src/providers/priceil/real-data-edge-cases.test.ts` (23 tests, every case from a real record).
Tests updated for intended behaviour changes: `priceil.cities.test.ts`, `priceil.contract.test.ts`, `sync/store-sync.test.ts`.

## Done in the 2026-11-17 follow-up session

- **Borrowed-price cap finished**: the two mapping tests set `PRICEIL_MAX_BORROWED_SHARE: '1'`; dedicated cap tests (0 / 0.5 / 1) in
  `priceil.fullbasket.test.ts`. Live Ariel re-run (לחם אחיד פרוס, קוקה קולה, חלב תנובה 3%, 5 km): top 4 are Rami Levy Ariel, Super Sapir
  Ariel, Shufersal Deal Ariel, Revava, all with their own prices; the all-borrowed branches no longer appear.
- **Detail-lookup test** (change #12): `priceil.matching.test.ts` "product-detail lookups … only when they can change a price"
  (mutation-checked: fails when the `priceRelevant` filter is removed).
- **Docs**: `PRICEIL_MAX_BORROWED_SHARE` in `.env.example`; technical reference moved to `docs/TECHNICAL.md` with updated
  "Store locations", "Ranking" and "Other data quality notes"; `README.md` is now a getting-started guide for new users; `.gitignore` rewritten.
- Tests: 282 passed, 0 failed, 5 skipped (live / Redis); typecheck clean.
- Background address pass is finished: `/v1/status` = 1837 stores (1265 address, 572 city level).

## Done in the third pass (2026-11-17, "do all the open items")

| Item | Result |
|---|---|
| Position audit | Found a regression: 69 stores > 6 km from their official centre (Eilat 279 km, Kiryat Shmona 152 km, Dimona 112 km, ...). Causes: (a) the address pass resumed on a start WITHOUT a sync had no official centres, so no plausibility check (`store-sync.ts` now loads them itself and demotes implausible positions first); (b) number-first addresses ("1 הנשיא") were sent as "1, דימונה" (`numberLast` in `geocode/address.ts`, also in the cache key). After the fixes: 0 real outliers (the 3 flagged "רמות" stores are correctly in Ramot, Jerusalem). |
| 7 cities geocoded by name | תל ציון, רמות, גבעת טל, מיתרים correct. צמח was 105 km off, גורדון in Herzliya instead of Tel Aviv, the Emek Hefer park store in Gan Yoshiya: fixed by `KNOWN_PLACES` (verified centres) and by letting a non-official city field yield to an official city named in the store name/address. Also fixed: "אלנקווה" -> אלקנה, "צומת בילו" -> רחובות. |
| Stores with no city | 124 -> 81. Official street list (`streets.json`, `scripts/build-streets.mjs`, data.gov.il) + a second signal (postcode region or the chain's own towns); ~40 stores placed, each pick reviewed. |
| Unnamed chain 7290455000004 | ח. כהן סוכנות מזון ומשקאות (StoreNext EDI branch directory); 4 branch addresses added (`KNOWN_STORE_ADDRESSES`), the click-and-collect record is skipped. |
| Web UI with real data | Checked in Chrome (Netivot, 3 real products): works. Found and fixed: the previous result (even a demo-mode one) stayed visible under a running comparison; the city was shown twice ("…, נתיבות, נתיבות"); a borrowed case price (Victory "Coca-Cola 1 l" ₪38.80 vs ₪4.66-7.50 elsewhere) -> new `PRICEIL_MAX_BORROWED_PRICE_RATIO` (default 3). |

Placed stores: 1837 -> 1882 (1263 address level, 619 city level), 86 skipped. `STORE_SYNC_LOGIC_VERSION` is now `7`.
New tests: `priceil.streets.test.ts`, restart cases in `store-sync.test.ts`, number-first addresses, non-official city fields and ח. כהן in
`real-data-edge-cases.test.ts`, the price-ratio guard in `priceil.fullbasket.test.ts` (each mutation-checked).

## Done in the fourth pass (2026-11-17, user decisions on the open items)

| Item | Result |
|---|---|
| E2E | All 31 browser tests pass (flow 7, results-shapes 11, states 9, unlocated-settings 3 new, priceil-live 1 on real data). Run against a production web build, one file at a time, 1 worker: the machine had 1.2 GB free and the dev-server run crashed (`0xC0000142`). README has the recipe. |
| Stores with no location | Kept with NULL coordinates + precision `unknown` (migration 006, CHECK constraints), 86 of 1968. Never in radius search/map. Opt-in per comparison (`preferences.includeUnlocated`, Location page checkbox): only chains with a branch in range, at most `MAX_UNLOCATED_STORES` (3) priced, picked by the nationwide compare rows; separate `unlocatedOptions` list ranked by price only. Decisions by the user: same-chain rule, separate section, city-level stores keep their city centre. |
| Borrowed-price ratio | Per-user preference (`preferences.borrowedPriceRatio`, Location page slider). Default and allowed range only from env (`PRICEIL_MAX_BORROWED_PRICE_RATIO` 3, `PRICEIL_MIN_BORROWED_PRICE_RATIO` 1.5, `PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT` 10) via `GET /v1/settings`; server returns 400 outside the range; startup fails on an inconsistent config. |
| .env | Rebuilt from .env.example with real prices; old file in `.env.backup-2026-11-17` (git-ignored). Removed `PRICEIL_RPS`; `PRICEIL_TIMEOUT_MS` 8000 -> 15000, `PRICEIL_MAX_RETRIES` 3 -> 4 (documented values). |
| Position audit | `pnpm --filter @grocery/api audit:positions` (src/audit/positions.ts, tested). Labels judged as groups (median position + official name + known places + official street list). Real DB: 0 outliers, Ramot -> Jerusalem via context, 2 unverifiable (מיתרים, תל ציון). |

API tests 320 passed, 0 failed; typecheck clean (4 packages); `STORE_SYNC_LOGIC_VERSION` is `8`.

## Still open

1. 86 stores still have no location; the next source would be each chain's branch finder (deliberately not done, per decision).
2. "תנובה חלב 3%" (top search result) has no size, so prices of different pack sizes cannot be normalized.
3. מיתרים and תל ציון cannot be audited (no official centre); a verified entry in `KNOWN_PLACES` would fix that.

## Scratch data (not part of the repo)

Raw feed snapshots and helper scripts used for the analysis were kept in a local temporary folder (not part of the repo), e.g. `cmp.mjs`
(runs a comparison against the local API: `node cmp.mjs <lat> <lng> <radiusKm> <query>...`). They may be cleared by the OS.
