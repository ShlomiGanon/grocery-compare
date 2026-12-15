# Phase 11, Layer 3: fast engine (design note)

Written 2026-12-06 on `design/11-layer3`. It builds on Layer 1 (`docs/PHASE11_LAYER1_DESIGN.md`: ingestion, fitness, source per
chain) and Layer 2 (`docs/PHASE11_LAYER2_DESIGN.md`: registry learning, store segments, area snapshots). Layer 3 is the request path
that reads them. The engine itself (`evaluateStore`, `priceBasket`, `applyClubPricing`, `rank`) does not change: Layer 3 changes how
its inputs are gathered and in what order stores are evaluated.

Implementation (on `feature/11-layer3`, branched from `feature/11-layer2`, not merged before v1.1.0), in three stages with the
choices in DECISIONS.md D-45. **Stage A (2026-12-08), results match:** `FAST_ENGINE=off|on` and `FAST_ENGINE_DEADLINE_MS`; the fast
path answers from local data only (R3), kept pack sizes (`pack_sizes`), the fallback (R6, counted), `meta.engine` and
`meta.snapshotAgeMs`, and the golden corpus of section 5 (300 seeded cases, CI). **Stage B (2026-12-08, D-46):** area snapshots of
exact rows (section 4, read-through, invalidated by price-change events), `FAST_ENGINE_STORES`, the states-only search bound, the
streamed first store, preparation and warm-up, the speed rows (`engine:measure` in process instead of `measure.mjs`) and the CI
guard; R1 met warm (p95 49 ms) and at the limit cold (p95 97–108 ms), R2 not met (first store p95 56 ms). **Stage C (2026-12-08,
D-47):** `FAST_ENGINE=shadow` with `FAST_ENGINE_SHADOW_RATE`, `FAST_ENGINE_CHAINS`, `pnpm prices:pin`, the `snapshots` block of
`/v1/health` with the pause rule, and `fastEngine` in `/v1/status` (areas by an opaque id, not the key). Findings, with the test
environment: [PHASE11_LAYER3_FINDINGS.md](PHASE11_LAYER3_FINDINGS.md). **After stage C (D-48):** promotions held in the snapshot in
a fixed order shared with the classic path; R2 met (first store p95 22–25 ms); R1 met warm, cold p95 just over (101–102 ms).
Rollout steps 2 and 3 (section 9) are approved by the owner and wait for the merge and deploy.

## 1. Requirements R1–R8

| # | Requirement (plan, revision 4) | How it is met | Proven by |
|---|---|---|---|
| R1 | ≤ 100 ms p95 for 50 items × 300 stores | in-memory snapshot (warm) or one indexed slice read (cold), then the unchanged engine per store with a deterministic search bound (section 3) | `measure.mjs` rows (section 6), `compare-perf` test in CI with a 2× margin |
| R2 | first store ≤ 30 ms | stores evaluated in lower-bound order; the stream sends each store as soon as it is evaluated | stream row in `measure.mjs` |
| R3 | no network on the request path | the fast path reads only memory and SQLite; stores needing PriceIL are queued in the background at top priority and stream in as they land | test with the PriceIL client stubbed to throw; `meta.sourceCalls.networkRequests = 0` on every fast answer |
| R4 | in-memory area snapshots built in the background, LRU by area | snapshot lifecycle (section 4) | lifecycle tests, `/v1/health` snapshot block |
| R5 | golden tests: identical results to the current engine | the golden corpus (section 5) runs both paths and compares whole responses | CI |
| R6 | existing safety nets kept | budget, timeouts, partial results, error codes and stale-while-revalidate stay; any fast-path failure falls back to the classic path for that request | fallback tests |
| R7 | per-chain enable/disable | Layer 1's `chain_source` (source per chain, pins) plus `FAST_ENGINE_CHAINS` (which chains' stores the fast path serves) | tests per chain |
| R8 | `/v1/health` per chain: source, last file, fitness, snapshot age | a `prices` block per chain and a `snapshots` block (section 7) | health contract test |

## 2. The request path

Today, `CompareService` (`apps/api/src/compare/service.ts`):
1. finds candidate stores (`stores.near` → `areaStores`, at most `REFRESH_STORES_PER_AREA`);
2. reads `price_cache`;
3. fetches missing stores from PriceIL within `COMPARE_BUDGET_MS`;
4. reads promotions (Phase 10);
5. runs the engine per store;
6. ranks.

With `FAST_ENGINE=on`, steps 2–5 are replaced for the stores the fast path serves:

```
compare(req)
 ├─ area = areaKey(req.location, req.radiusKm)                       // Layer 2: 0.01° cell + radius
 ├─ snap = snapshots.get(area)                                       // LRU hit → warm
 │    └─ miss → slice = readSlice(areaStores, basketProducts)        // cold: one indexed read, no snapshot needed
 │              snapshots.buildInBackground(area)                    //       next request in this cell is warm
 ├─ lines = resolve(basket)                                          // product ids → registry indexes (merged ids followed)
 ├─ cover = AND/popcount of carriedBy rows for the basket            // missing-item count per store, in one pass
 ├─ order stores by lower bound:                                     //   full baskets first (decision 2 of the plan), then
 │     Σ qty × min(regular, best simple promo/club the user may use) + travel cost for the ranking mode
 ├─ for each store in that order:
 │     quotes = segment lookups (binary search per line)             // PriceQuote[] exactly as the classic path builds them
 │     result = evaluateStore(quotes, segment.promotions, clubs, now)   // unchanged engine
 │     stream.send(result)                                           // R2: first store as soon as it is evaluated
 ├─ stores without usable data (PriceIL store not cached, files store past S1, chain on fallback without cache)
 │     → queue a PriceIL fetch at top priority (background), mark the answer partial as today; the stream delivers them later
 └─ rank(results, mode)                                              // unchanged
```

- **The cold slice read.** It reads only the basket's products at the area's stores:
  - `store_prices WHERE store_id IN (area) AND barcode IN (basket barcodes)`, through the `(store_id, barcode)` primary key;
  - plus today's `price_cache` read and the stores' promotions.

  At 50 products × 300 stores that is at most 15,000 index lookups: an estimated 10–30 ms on this machine, to be measured. The slice
  is turned into the same `StoreSegment` shape (Layer 2, section 3), restricted to the basket. The engine never knows which source fed
  it, which is what makes the golden test meaningful.
- **Same inputs, same outputs.** For each store, the fast path builds exactly the `PriceQuote[]` and `Promotion[]` the classic path
  would build: weighted prices per kg, match kinds, `priceUpdatedAt`, and promotions filtered by date and the 36 h file age. All of it
  goes into the unchanged engine. The lower-bound order only changes **when** a store is evaluated, not its result. The final `rank()`
  is the same function with the same comparator.
- **No pruning in the first version.** All candidate stores are evaluated. The lower bound only orders the stream. If the
  measurements miss R1, the next step is to stop evaluating once the lower bound exceeds the last shown store's exact total. That is
  safe because the lower bound never overestimates. It needs its own golden cases before it is turned on.

## 3. The promotion optimiser and R1

`priceBasket` searches promotion combinations with two bounds: `maxStates` (explored states) and `maxMillis` (wall clock), shared
across the store (`apps/api/src/engine/promo.ts`). Hitting the wall-clock bound makes a result depend on machine load. That is wrong
for a golden test, and unpredictable for R1.

- **The fast path passes only `maxStates`.** The classic path does the same when the golden tests run. A state bound gives the same
  answer on every machine.
- **The state bound is set** so that the realistic case (`promo-perf.test.ts`: 50 lines, 40 category-local promotions) stays proven
  optimal. The worst case (60 overlapping promotions on every line) returns the greedy-completed answer with `optimal: false`, as
  today.
- **Expected cost.** Real stores have few applicable promotions per basket: Phase 10 day 1 had 0–6 promoted lines in a 25-item basket.
  So most stores finish in well under 0.1 ms, and the measurement in section 6 checks it.
- **Memo.** A per-snapshot cache keyed by (store segment version, basket lines, clubs, day) returns the previous `evaluateStore`
  result. Repeat comparisons (the same basket, or a ranking-mode switch) then skip the engine entirely. It is bounded by the snapshot's
  memory share, and a segment swap clears it.

## 4. Snapshot lifecycle

| Stage | Trigger | What happens |
|---|---|---|
| **Build** | a cold compare in a cell; `POST /v1/areas/prepare` (location set); startup warm-up of the 10 most compared cells in `compare_log` (last 7 days) | background task: segments for the area's stores (shared segments reused), universe, `carriedBy`, `centreKm` (Layer 2, section 4). One build at a time; the queue is ordered by recent demand |
| **Serve** | every compare in the cell | reference taken at the start of the request; never mutated under it |
| **Update** | Layer 2 events (`store-prices-changed`, promotions replaced, `price_cache` written, chain source changed) | segment rebuilt in the background, pointer swapped in every warm snapshot containing the store, its `carriedBy` column patched |
| **Expire** | not used for `SNAPSHOT_IDLE_MINUTES` (default 120) | dropped; its segments freed when no other snapshot references them |
| **Evict** | total size over `SNAPSHOT_MEMORY_MB` (default 256) | least recently used areas first |
| **Pause** | heap above 80 % of the cap (Layer 2 memory-pressure guard) | no new builds; cold compares keep using the slice read; nothing is turned off |
| **Invalidate** | `chain_source` changes, registry merge, schema/engine version change | affected segments marked; rebuilt lazily on next use or in the background |

Every snapshot carries `builtAt`, its segments' versions and its size, and `/v1/health` reports them.

## 5. Golden tests (R5)

**Goal:** for the same inputs, the fast path returns the same comparison as the classic path. The whole response is compared after
removing timing-only fields: `meta.durationMs`, source-call counters, `engine`, snapshot age.

**Corpus** (checked in, seeded, about 300 cases, generated once by a script and reviewed):
- **Data:** the demo provider's data; a synthetic real-like area (300 stores across the four file chains and PriceIL stores, 8,000
  products, promotions drawn from Phase 10's rule mix: bundle, percent, unit price, minimum purchase, club-only); and the parser
  fixtures of Layer 1.
- **Requests:**
  - baskets of 1, 3, 25 and 50 lines, with weighted lines, quantities above 1, items absent from some stores and items no store
    carries;
  - every ranking mode;
  - clubs on and off;
  - radii of 1, 3, 5 and 10 km;
  - `now` inside, before and after promotion windows, and past the 36 h file age;
  - a chain on fallback;
  - a stale PriceIL store;
  - an unlocated store requested explicitly.
- **Run:** each case runs both paths in one process against the same in-memory database (`:memory:`). The test fails on the first
  difference, printing the case and the first differing path. The state bound is the same in both paths (section 3).
- **In production:** `FAST_ENGINE=shadow` runs both paths on a sample of real requests (default 10 %, `FAST_ENGINE_SHADOW_RATE`),
  returns the classic answer, and logs any difference with the case's inputs. The shadow difference count is in `/v1/status`. Any
  difference blocks moving to `on`.

## 6. Measurements: new `measure.mjs` rows

`measure.mjs --demo` gains `--synthetic-area 300`. It seeds the demo API (`:memory:`) with the synthetic 300-store area from the
golden corpus: no PriceIL, no real database. The new rows are added to the README's Performance table:

| Row | Target |
|---|---|
| Compare 50 items × 300 stores (API, warm snapshot) p50 / p95 | p95 ≤ 100 ms (R1) |
| Compare 50 items × 300 stores (API, cold area: slice read) p50 / p95 | p95 ≤ 100 ms (R1) |
| First store on screen (stream, 50 items × 300 stores) | ≤ 30 ms (R2) |
| Compare 3 items (API, existing row, fast path) | no regression vs. classic |
| Snapshot build per area (background) | reported (estimate 0.3–1 s) |
| Snapshot memory per area | reported against Layer 2's estimate (~13 MB typical, ~50 MB worst) |
| Segment rebuild per store | reported (estimate < 20 ms) |
| Network requests on fast answers | 0 (R3) |

They are measured with the machine otherwise idle, as the only heavy process. Before/after numbers go in the Phase log line, as the
plan requires for speed phases.

## 7. Health and status (R8)

`/v1/health` gains:

```jsonc
"prices": {
  "mode": "off|shadow|on",                       // PRICE_FILES_MODE
  "chains": [{
    "chain": "victory", "source": "files|priceil", "since": "…", "reason": null,
    "lastFull": { "publishedAt": "…", "applied": 8, "unchanged": 0, "rejected": 0, "failed": 0 },
    "lastDelta": { "publishedAt": "…" },
    "fitness": { "passed": true, "failing": [], "checkedAt": "…" },
    "agreement": { "passedAt": null }            // C6, run only on the owner's word
  }]
},
"snapshots": {
  "engine": "off|shadow|on",                     // FAST_ENGINE
  "areas": 7, "memoryMb": 61.2, "capMb": 256, "paused": false,
  "oldestAgeSeconds": 5400, "hitRate": 0.93, "shadowDifferences": 0
}
```

- **Health status:** health turns `degraded` when a chain meant to be on files is on fallback, or when snapshot builds are paused for
  more than 10 minutes. It never turns `degraded` just because snapshots are cold.
- **`/v1/status`** lists the same per area: key, stores, age, size, last use.
- **Compare responses:** gain `meta.engine` (`fast` | `classic`) and `meta.snapshotAgeMs`. This is an additive, minor schema change.

## 8. Safety nets kept (R6)

- `COMPARE_BUDGET_MS`, the per-request timeouts, partial answers ("N מתוך M"), Hebrew error codes and stale-while-revalidate are
  unchanged.
- **Fast-path deadline.** The fast path has its own deadline (`FAST_ENGINE_DEADLINE_MS`, default 250 ms). If it is passed, or the
  snapshot or slice read throws, that request is answered by the classic path and the event is counted. A fast answer is never worse
  than a classic one.
- **Per chain (R7).** `FAST_ENGINE_CHAINS` (default: every chain) limits which chains' stores the fast path serves. Stores of other
  chains in the same request go through the classic path, and the results are merged before ranking. With Layer 1's pins, any chain
  can be taken back to PriceIL and the classic path without a restart. The pins are changed through `pnpm prices:pin -- --chain <key>
  --source auto|priceil`. Pinning a chain **to files** is not offered: that goes through C6 and the owner.

## 9. Rollout

| Flag | Values | Default |
|---|---|---|
| `FAST_ENGINE` | `off` (classic only) · `shadow` (both, classic answers, differences logged) · `on` (fast answers, classic fallback) | `off` |
| `FAST_ENGINE_CHAINS` | chain keys or `all` | `all` |
| `FAST_ENGINE_SHADOW_RATE` | 0–1 | `0.1` |
| `FAST_ENGINE_DEADLINE_MS` | ms | `250` |
| `SNAPSHOT_MEMORY_MB` / `SNAPSHOT_IDLE_MINUTES` | MB / min | `256` / `120` |

Stages:
1. **Merge with `off`:** behaviour identical to before. The golden tests and `compare-perf` run in CI.
2. **`shadow` on the real API** for 7 days with zero differences. Measurements on the demo API with the synthetic area.
3. **`on`.** It is independent of `PRICE_FILES_MODE`: the fast path serves PriceIL-cached stores too, so it can go on before any chain
   switches to files.
4. **Retire.** The classic path stays as the fallback. Removing it is not planned.

Turning `FAST_ENGINE=on` on the real API is a configuration change, not a merge. It follows the same rule as `PRICE_FILES_MODE=on`
and waits for the owner.

## 10. Test plan

- **Golden corpus** (section 5): CI, every merge.
- **Path tests:**
  - a warm snapshot and a cold slice give identical answers;
  - lower-bound order: full baskets first, and the bound never exceeds the exact total (property test);
  - streaming: the first message arrives after one store evaluation;
  - with the PriceIL client stubbed to throw, fast answers make zero network calls and missing stores are queued at top priority.
- **Lifecycle:** build, serve, update swap (an in-flight request keeps its snapshot), expiry, eviction order, pause above 80 %, and
  invalidation on a chain source change.
- **Fallbacks:** the deadline passes, the snapshot throws, the slice throws → the classic answer, counted. Per-chain
  `FAST_ENGINE_CHAINS` splits a request correctly.
- **Memo:** a hit returns the same object; a segment swap clears it; a different day or club set misses.
- **`compare-perf` (CI):** 50 × 300 synthetic area, warm and cold, p95 under 200 ms (2× the R1 target, for CI machines). The real
  target is checked with `measure.mjs`.
- **Health:** a contract test for the `prices` and `snapshots` blocks and the degraded rules.
- **End-to-end:** the existing journeys pass with `FAST_ENGINE=on` on the demo API (`:memory:`). No UI change, beyond the price-source
  line from Layer 1 (decision 6).

## 11. Defaults taken (reversible, stated for the owner)

1. **No pruning** in the first version. Every candidate store is evaluated, and the lower bound only orders the stream.
2. **A state-count bound only** for the optimiser on both paths (deterministic). The wall-clock bound stays as a last-resort guard
   outside the golden runs.
3. **Shadow sample** 10 %, **deadline** 250 ms, **cap** 256 MB, **idle expiry** 120 min, **warm-up** of the 10 most compared cells.
4. **Up to 300 stores per area** for the fast path. The classic path keeps `REFRESH_STORES_PER_AREA` (40) for PriceIL fetches, so
   PriceIL load does not grow.
5. **No pin-to-files command.** A chain reaches files only through C6 and the owner.
