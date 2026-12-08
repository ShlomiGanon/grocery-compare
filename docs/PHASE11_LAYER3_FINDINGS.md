# Phase 11, Layer 3: findings log (fast engine)

The record of what was found while building Layer 3 on `feature/11-layer3`: the environment the tests and measurements ran in, what
was measured, issues and edge cases met, and what is still open. The choices themselves are in DECISIONS.md (D-45 stage A, D-46
stage B, D-47 stage C); the design is in [PHASE11_LAYER3_DESIGN.md](PHASE11_LAYER3_DESIGN.md). Newest stage last. Nothing here comes
from real data: every run used `:memory:` databases and a fake PriceIL inside the test process.

## 1. Environment

### Machine (development machine "B", not machine A)

| Item | Value |
|---|---|
| Computer | HP Elite Tower 600 G9 desktop (no battery; power plan "High performance") |
| CPU | Intel Core i5-12500 (12th gen): 6 cores, 12 logical processors, base 3.0 GHz |
| Memory | 15.7 GB; 7.1 GB free when the environment was recorded |
| Disk | NVMe SSD (SK hynix BC901, 512 GB) |
| OS | Windows 11 Enterprise 10.0.26200 (64-bit) |
| Antivirus real-time scanning | off (Windows Defender reported real-time protection disabled) |
| CPU load when recorded | about 19 % (other desktop programs open); measurements were taken as the only heavy process |

### Software

| Item | Version |
|---|---|
| Node.js | 26.14.0 (user install under `%LOCALAPPDATA%\nodejs`) |
| pnpm | 12.18.0 |
| better-sqlite3 / SQLite | 12.11.1 / 3.53.2 |
| Fastify | 5.12.8 |
| vitest | 2.1.9 |
| tsx | 4.23.15 |
| Shell | Git Bash and PowerShell 7 (Claude Code agent session) |

### Network

- Wired Ethernet, 1 Gbps link (Intel Ethernet adapter); the internet connection was up but **not used** by any test or measurement.
- PriceIL: never called. The tests and `engine:measure` use the fake PriceIL (`fakePriceIl`, a `fetchImpl` answered in process);
  the geocoder points at `http://127.0.0.1:1` (refused at once). The chains' portals: never called.
- The only socket opened is in the stream row of `engine:measure`: it starts the API on `127.0.0.1`, port 0 (an ephemeral port the
  OS chooses), and reads the stream over the loopback interface. The tests use `app.inject` (no socket); nothing listens on a fixed
  port.
- Machine A and the real API on `:4010` were not touched; no real database was opened (`DATABASE_PATH=:memory:` throughout).
- No proxy, VPN or rate limit applies to the loopback traffic; the in-process fake PriceIL is given a limit of 1,000,000 requests a
  minute (the real client's keyless limit is 18).

### How runs were made

- One heavy process at a time (the repository's rule): the measurement script, the golden corpus and local CI were never run in
  parallel.
- Measurements: `pnpm --filter @grocery/api engine:measure` (in process, synthetic 300-store area, 3 warm-up runs then n timed runs).
  Timings are wall-clock (`performance.now()`) around `app.inject` (POST) or a real `fetch` over loopback (stream).
- Tests: `pnpm exec vitest run <file>` in `apps/api`, and `bash scripts/ci-local.sh lint typecheck test` from the repository root.

## 2. Stage A (2026-12-08): the fast path matches the classic path

- The golden corpus: 300 seeded cases (basket sizes 1, 3, 25, 50; three ranking modes; clubs on and off; radii 1, 3, 5, 10 km; four
  times). Classic and fast answers are identical except for `meta.sourceCalls`, `meta.engine`, `meta.snapshotAgeMs` and
  `meta.durationMs`. Passed.
- **Issue:** the corpus run hung for over 10 minutes. Cause: the PriceIL client's keyless limiter (18 a minute) with the tests'
  no-op sleep spun in a loop. Fix: the synthetic area passes a high `rateLimit`.
- **Issue:** "driver has already been destroyed" (500): the shared test setup closed the database after each test. Fix: one area per
  test, closed by the test.
- **Issue:** 429 RATE_LIMITED from the API's own limiter on hundreds of requests. Fix: `RATE_LIMIT_MAX` and
  `COMPARE_RATE_LIMIT_MAX` raised in the test environment.
- **Correction:** the corpus has exactly 300 cases (not 302 as first written); D-45 and the test were corrected.

## 3. Stage B (2026-12-08): snapshots and speed

### Measured (50 items × 300 stores unless stated; p50 / p95 ms)

| Row | Result | Target |
|---|---|---|
| Fast, warm snapshot | 41.9 / 49.4 (n = 40) | R1 p95 ≤ 100: met |
| Fast, cold (slice read) | 73.8 / 108.1, 77.4 / 96.5, 76.2 / 101.4 (three runs, n = 40, 60, 60) | R1: at the limit |
| Classic, 40 stores | 19 / 22.1 | — |
| Fast, 3 items, warm | 9.5 / 11.8 | — |
| Classic, 3 items | 5 / 7.4 | — |
| Stream, first store | 41.8 / 56.4 | R2 ≤ 30: not met |
| Stream, whole answer | 45.9 / 63.8 | — |
| Snapshot memory | 4.5 MB (300 stores × 60 products, about 21,500 rows) | reported |
| Building the synthetic area | about 2.4 s | — |

Progression of the fast p50 / p95 (50 × 300) while profiling (`node --cpu-prof`): 124 / 137 at the end of stage A → 99 / 125
(median of borrowed prices once per product) → 85 / 112 (per-line detail only for the stores shown) → 51 / 60 (warm snapshot) →
41 / 50 (one-query `canonicalize`, map-based line building). A cold SQLite read of about 15,000 rows took 17–21 ms (primary-key
index used).

**Where the warm time goes** (profile, one 50 × 300 request): promotions read through Kysely (`forStores`, `codesFor`) about 7.5 ms;
building the cache lines (`fromCache`) about 7.9 ms; pricing 300 stores and the promotion search make up most of the rest.

### Issues and edge cases

- **Memory cap evicted the area in use.** With the cap exceeded, expiry ran before the area being used was marked, so it dropped
  itself and its stores. Fix: the area in use is never evicted; others go least recently used first (unit test).
- **The streamed first store arrived with the whole answer.** `respond` is synchronous and `setImmediate` resumed before the socket
  was written. Fix: a first pass that prices and sends one store, then `setTimeout(0)` (one full event-loop turn), then the rest.
- **A price file applied to the store whose file was past the 36 h age** brings it back to its file prices, so it can leave the list
  for that basket. Correct behaviour; the file-update test uses another store.
- **The cold p95 varies by about ±6 ms between runs** on this machine (96.5 to 108.1), so R1 cold is not reliably met.
- **`FAST_ENGINE_STORES` = 300 changes the store set**: the fast path can list a store past the classic path's nearest 40. The golden
  corpus sets 40 so both paths see the same stores.
- **Layer 2's float32 segments were not used**: they lose precision (float32 prices, times in seconds, no item codes), so the
  golden equality would fail. The snapshot holds the exact rows.
- **Promotions are not held in the snapshot**: the classic path reads them in an unspecified SQL row order, which could change the
  optimiser's tie-breaks.

### Tests run (all passed)

Snapshot unit tests (7), stage B integration tests (7, including a property test over 400 seeded store sets), the golden corpus
(300 cases, fast path cold and warm), the CI speed guard (2), local CI lint / typecheck / test (720 API tests passed, 10 skipped),
`hygiene.sh feature/11-layer3`, OpenAPI regenerated (no change).

### Not run

Anything on real data or PriceIL; the memory use of the measurement process itself; the end-to-end journeys with `FAST_ENGINE=on`.

## 4. Stage C (2026-12-08): shadow, per-chain control, health and status

Same machine and network as section 1; no PriceIL, no portal, no real database. Choices in DECISIONS.md D-47.

### What was built

- `FAST_ENGINE=shadow` and `FAST_ENGINE_SHADOW_RATE`: the classic answer is sent; for a sample the fast path runs afterwards (one
  at a time, the classic store set, every chain, no side effect) and the verdict is counted; a difference is logged without values.
- `FAST_ENGINE_CHAINS`: the named chains from local data, the other chains' stores the classic way, ranked together.
- `pnpm prices:pin -- --chain <key> --source priceil|auto` (design section 8).
- `/v1/health` → `snapshots` (degraded after 10 minutes paused); `/v1/status` → `fastEngine` with the areas by an opaque id.
- The snapshots' pause: nothing new kept while the V8 heap is above 80 % of its limit.
- Snapshots and warm-up also run with `shadow`.

### Issues and edge cases

- **The first fast answer in an area can differ from the classic one** when name-matched items need a pack size nobody has
  looked up yet: the classic path asks PriceIL and keeps the answer; the fast path never asks while answering and looks it up in the
  background (D-45). The pause test first compared a fast answer given before any classic run, and the pin test a fast answer given
  right after the pin brought PriceIL name matches into the chain; both differed on the first store. Both pass once the classic
  path has run first (in the pin case, the next fast answer has the sizes). Under `shadow` the classic run comes first, so it does
  not see this; under `on` it is a first-comparison effect worth watching in the shadow week.
- **`FAST_ENGINE_CHAINS` and the classic path's stopping rule:** a non-served chain's unknown store is fetched only when the
  classic rules would fetch it (for example, its chain has no complete store yet); otherwise it is queued for the refresh, as on the
  classic path. The test removes a product from every store of one chain to force a fetch.
- **The shadow run sees the same database a few milliseconds later.** A refresh landing in between could make a false difference;
  such runs are skipped (any snapshot invalidation between the two runs counts as "prices changed").
- **The classic path's promotion search has a time bound on top of the state bound** in production settings; the fast path has the
  state bound only (design section 3). A store where the classic search stops on time can differ; the difference log says whether
  either answer hit a bound (`optimal`).
- **Privacy of `/v1/status`:** the design lists the area key, which is a 0.01° cell of a user's location on a public endpoint. The
  status shows a hash instead; the shadow log shows the cell (logs are not public). Open for the owner (D-47).
- `prices:pin` was run only for its usage message: running it writes the database at `DATABASE_PATH`, and the only database it is
  meant for is the real one (the owner's).

### Measured after stage C (`engine:measure`, 50 × 300, p50 / p95 ms, n = 40)

| Row | After stage B | After stage C |
|---|---|---|
| Fast, warm snapshot | 41.9 / 49.4 | 42.7 / 52.8 |
| Fast, cold (slice read) | 73.8–77.4 / 96.5–108.1 | 75.1 / 96.1 |
| Classic, 50 items | 19 / 22.1 | 18.1 / 22.4 |
| Stream, first store | 41.8 / 56.4 | 40.7 / 59.1 |

Unchanged within the run-to-run noise noted in section 3.

### Tests run (all passed)

- Stage C tests, `apps/api/src/test/fast-engine-stage-c.test.ts` (11):
  - shadow: agreement and no side effects, against the same requests without shadow;
  - a difference counted and logged without values, Hebrew or the location;
  - rate 0, and the injected draw;
  - the chain list parser;
  - per-chain gathering, and a chain subset equal to the classic answer over 24 seeded cases;
  - the pin taking effect at the next comparison;
  - health and status off and on, and the pause rule with degraded after 10 minutes.
- Snapshot unit tests (9; 2 new: pause, the area list), the pin rule (fitness tests, 26).
- Local CI lint / typecheck / test: 734 API tests passed, 10 skipped (75 files). OpenAPI regenerated (the health and status schemas
  changed). `hygiene.sh feature/11-layer3` (see STATUS for the run with the commits).

### Not run or pending

- Rollout step 2: `FAST_ENGINE=shadow` on the real API for 7 days with zero differences (the owner's).
- Rollout step 3: `FAST_ENGINE=on` on the real API (the owner's).
- `prices:pin` on the real database.
- The end-to-end journeys with `FAST_ENGINE=on` on the demo API (design section 10): not run. The demo API uses the mock provider,
  and the fast path needs a basket source.
- R2 (first store ≤ 30 ms) is still not met. Proposed: hold promotions in the snapshot. Waiting on the owner's answer.
- The open stage B question: `FAST_ENGINE_STORES` at 300 or 40.

## 5. After stage C (2026-12-08): promotions in the snapshot, R2

The owner's answers and the choices are in DECISIONS.md D-48. Same machine and network as section 1, no network used.

### What changed

- `PromotionRepository.forStores` (classic path) gained a fixed `ORDER BY store, promotion key, barcode`.
- The snapshots hold promotions per store and barcode, dates filtered in memory. Promotion file replacements and failures
  invalidate the store. Preparation and warm-up load them.
- The first streamed store is a partial one when no store carries the whole basket.
- The fast path waits for the first event's write (at most 20 ms) before pricing the rest.
- `branchKey`, `cleanName` and `parseSize` are memoized, and `toEnginePromos` looks products up by barcode. Results are unchanged.
- `engine:measure`: the stream client runs in a worker thread.

### Issues found

- **The stream measurement was wrong in stages B and C.** The client ran on the API's event loop, so it could read the first
  event only once the server had finished the whole answer. Timed separately, the server wrote the first event about 20 ms after the
  request (p50) while the in-process client saw it at about 36 ms.
- **About a third of 50-item baskets sent no early store.** No store carried the whole basket, and the first pass sent only
  full-basket stores. The client then got the first store with the whole answer, which made the times bimodal (about 19 ms or
  45 ms). Fixed: the leading partial store is sent.
- **The classic promotion order was unspecified** (no `ORDER BY`), so a plan change in SQLite could have changed the optimiser's
  tie-breaks on either path. Now fixed on both.
- **GC was checked and is not the cause of the tail:** scavenges about 1.2 ms at the median (5.3 ms at most), full collections
  under 10 ms (`--trace-gc`, 100 stream requests).
- **A raw NUL byte** went into `service.ts` through a script edit (the `branchKey` separator); `grep` then called the file binary.
  It was replaced with `\u0000` escapes before any commit, and no other file has one.

### Measured (`engine:measure`, 50 × 300, p50 / p95 ms, n = 40, three runs)

| Row | Run 1 | Run 2 | Run 3 | Target |
|---|---|---|---|---|
| Fast, warm snapshot | 33.8 / 43.9 | 34.6 / 44.3 | 33.5 / 43.6 | R1 p95 ≤ 100: met |
| Fast, cold (slice read) | 71.4 / 100.6 | 71.9 / 102.3 | 71.9 / 102.1 | R1: just over |
| Classic, 50 items | 17.2 / 19.5 | 17.3 / 20 | 17.1 / 20.2 | — |
| Fast, 3 items, warm | 7.3 / 8.7 | 7.5 / 10.1 | 7.7 / 10.1 | — |
| Classic, 3 items | 4.6 / 6.9 | 4.3 / 6.2 | 4.3 / 6.7 | — |
| Stream, first store | 18.5 / 23 | 18.8 / 24.5 | 20.2 / 22.4 | R2 ≤ 30: met |
| Stream, whole answer | 41.8 / 50 | 43.8 / 51.6 | 42.5 / 49.1 | — |

Snapshot memory: 5.9 MB for 300 stores × 60 products, with promotions (4.5 MB without).

### Tests run (all passed)

- Snapshot unit tests (10; new: promotions order, dates, file age and no second read).
- Snapshot integration tests (9; new: a promotion file update seen by the next comparison and equal to the classic answer; the
  partial first store).
- The golden corpus (300 cases, warm and cold, now with promotions from memory).
- The stage C tests (11) and the speed guard (2).
- Local CI lint / typecheck / test: 737 API tests passed, 10 skipped.

### Not run or pending

- Cold p95 is 0.6–2.3 ms over R1's 100 ms on this machine. The cold read is three slice queries (prices, files, promotions). A
  slower machine will be further over; this is for the owner to accept, or to make it a later step.
- Everything in section 4 that is the owner's: the shadow week and `on` (approved, after the merge and deploy), and `prices:pin` on
  the real database.

