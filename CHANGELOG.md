# Changelog

What changed in each release, newest first. One release per phase of the improvement plan; the measurements behind each line are
in the README (Performance, Journeys, Accessibility) and the git history.

## 1.0.2 — 2026-12-06 (backlog cleanup)

- The taps script (`apps/e2e/scripts/taps.config.ts`) starts its own demo API on `DATABASE_PATH=:memory:` like the other
  demo-data scripts, and stops it after the run; `TAPS_API=<url>` uses a running API instead.
- The clubs screen describes each tickable club's chain in one sentence: its club deals are included, there are few, or there are
  currently none, instead of a blanket promise of club prices. The "few" and "none" states follow an optional `clubDeals` count in
  `GET /v1/clubs` (absent from the current sources, so a chain with club data reads as included); chains without club data keep
  "אין נתוני מועדון לרשת זו".

## 1.0.1 — 2026-12-06 (database guard)

- Demo mode never overwrites real data. The API refuses to start with `PRICE_PROVIDER=mock` on a database that holds real
  price-source data (stores outside the demo set, a real source's store-sync markers or cached prices) and says what to do:
  `DATABASE_PATH=:memory:` for demo runs, or `DEMO_ALLOW_REAL_DB=1` to replace the real data on purpose. During the v1.0.0
  measurements a demo API started by hand on the default path had replaced the 1968 real stores with the 55 demo stores; the
  database was restored from an earlier copy.
- A daily backup of `apps/api/data/grocery.db` into `apps/api/data/backups/` (newest 7 kept), on the API's own timer, and
  `pnpm db:backup` for one now.
- The measurement and browser-check scripts (`measure.mjs --demo`, `fps.mjs`, `axe.mjs`, `visual.mjs`, `targets.mjs`, `sr-tree.mjs`)
  start their own demo API on `DATABASE_PATH=:memory:` unless `--api` is given; `scripts/ci-local.sh` and CI boot the production API
  on `:memory:` too.

## 1.0.0 — 2026-12-06 (Phase 9: release)

- Faster page loads. The results and store pages no longer wait for the response validator: a saved result that is byte for byte
  the one checked when it arrived is shown at once (fingerprint saved with it); anything else is checked in full and dropped if it
  fails, as before. With the CPU busy, page loads p50: results 20–44 ms and store detail 24–80 ms faster; on an idle machine the
  store detail is 28 ms faster (p50 148 → 120 ms) and the results page is level.
- Results open with one React render instead of two, and the map loads after the list's entrance. The frame rate does not change
  measurably (three alternating rounds on a 4× slowed phone); windowing the list was tried and dropped. Numbers: README,
  Performance, v1.0.0.
- `GET /v1/health` reports the database round trip, store data, the price source's rate limit and queue, price-cache freshness and
  the last refresh plan (503 when the database does not answer). Every request is logged with its duration and, for an error, its
  code. Neither `/health` nor `/status` shows a secret, and a test checks it.
- Tests: an integration test for every endpoint, tied to docs/API.md and the OpenAPI document; club pricing end to end in the
  engine; the fetch-job queue; observability. `pnpm test` runs unit and integration tests only, `pnpm e2e` the browser tests.
- CI split into lint, typecheck, API tests, end-to-end with axe, production build and Docker jobs; `scripts/ci-local.sh` runs the
  same commands locally until the repository has a GitHub remote.
- Docs: ARCHITECTURE.md, API.md, this changelog; the backlog cleaned up; README re-read against the code.

## 0.8.0 — 2026-12-02 (Phase 8: accessibility)

- Every touch target takes a tap in 44 px on a 390 px phone, hit-tested on every screen and sheet state.
- Prices go through `Intl.NumberFormat('he-IL')` and are read as "שקלים"; results are lists with a heading per store in screen order;
  the map is hidden from the keyboard and screen reader behind a one-line summary.
- Sheets trap focus, close with Escape and give focus back; the auto-refresh is announced; focus stays put after onboarding; a skip
  link goes to the results; the segmented control works with the arrow keys.
- 200 % text and a 320 px screen do not scroll sideways (the navigation wraps).
- axe 0 violations on 22 scans, jsx-a11y (strict) in CI, and an accessibility test suite including a keyboard-only journey. The NVDA
  pass is left to a person (checklist in docs/ACCESSIBILITY.md).

## 0.7.0 — 2026-12-02 (Phase 7: onboarding and account)

- The home page is the comparison: a saved location compares with no tap; a new user gets one card with two equal ways to give a
  location and a sample basket, and the comparison starts as soon as a location exists. Taps to first results: new user 5 → 1,
  returning user 1 → 0.
- Location bar with the area name and a one-tap change; the last 3 places are kept.
- Preferences are saved on the account and follow it to other devices; logging in merges the device's anonymous data into the
  account instead of dropping it.
- Setting a location pre-warms that area's prices.

## 0.6.0 — 2026-12-02 (Phase 6: visual identity)

- Every screen restyled to the design brief in light and dark mode: large titles, grouped lists, segmented control, bottom sheets.
- Each chain shows its two brand colours (37 chains, every pair ≥ 4.5:1); no chain logos, since no chain grants permission
  (docs/BRAND_ASSETS.md).
- CSS motion with reduced-motion fallbacks; axe 0 violations on every page.

## 0.5.0 — 2026-12-01 (Phase 5: design brief)

- docs/DESIGN_BRIEF.md: spacing, type, colour tokens with contrast checks, components, motion and touch targets, from Apple's Human
  Interface Guidelines. Real-data timings of 0.3.0 and 0.4.0 re-measured with the price source healthy. No application changes.

## 0.4.0 — 2026-12-01 (Phase 4: ranking)

- Results can be ordered cheapest (default), nearest or balanced, in a deterministic order, with a comparison line per store.
- Stores missing items are listed after every full basket, marked, with a partial total.
- After the first comparison, a changed setting updates the results by itself (one request per burst; a newer one cancels an older
  one). Requests per action unchanged.

## 0.3.0 — 2026-12-01 (Phase 3: loyalty clubs on real data)

- The real price source has no club or promotion data for any of its 31 chains (docs/CLUBS_DATA.md), so no club discount is ever
  estimated. One rule decides club pricing in demo and real mode; the club selector shows only chains with club data and explains
  the rest.

## 0.2.0 — 2026-12-01 (Phase 2: price cache)

- Prices are cached per store and product and refreshed in the background by user value; a repeat comparison of a warm area takes
  15 ms with every store priced (was 15 s, partial).
- One prioritized queue for every price-source request (18 a minute, users first); results stream in as stores are priced.
- 14 kB less JavaScript per page.

## 0.1.1 — 2026-12-01 (Phase 1 fix)

- A comparison answers as soon as every store answered, failed once or is on the skip list; failing stores are retried in the
  background. A real repeat comparison went from 15 s to 12 ms.

## 0.1.0 — 2026-12-01 (Phase 1: safety net)

- Time limits: 8 s per price-source request and 15 s per comparison, with partial results instead of a 40–60 s wait.
- Stable error codes, shown in Hebrew; client timeouts; skeleton loaders; the measurement script; screenshots of the first version.

## Before the improvement plan

The real-data validation pass of 2026-11-17 (store placement, city codes, chain names, pack sizes; work stopped mid-step) is kept as
it was written: [docs/history/worklog-2026-11-17.md](docs/history/worklog-2026-11-17.md). Its state is historical; v0.0.0 below is
the first version in git.

## 0.0.0 — 2026-12-01 (Phase 0: baseline)

- The existing application imported into git, unchanged, with a README, an environment example and the system audit
  (docs/SYSTEM_DISCOVERY_REPORT.md).
