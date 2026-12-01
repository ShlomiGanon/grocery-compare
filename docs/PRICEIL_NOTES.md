# PriceIL API — measured behaviour and the price-cache design

Spike run on 2026-12-01 (14:15–14:20 UTC) against `https://api.priceil.dev` on the **free plan** (no API key), from a local
Windows machine. 14 requests in total, one every 4 s, stopped at the first 429 (none came). Script and raw responses were kept
outside the repository. Small samples: treat the numbers as orders of magnitude, not benchmarks.

Inputs: 121 PriceIL product groups taken from the local product registry (every group a user has searched for so far) and 10
Tel Aviv stores of 10 different chains.

## Results

### (a) How many products one `POST /basket/total` call accepts

There is no documented or observed hard limit, but **latency grows with the number of items** and large calls time out:

| Items per call | Result | Server time |
|---|---|---|
| 10 | 201 | 5.5 s |
| 30 | 201 × 6, HTTP 500 × 1, no answer within 30 s × 4 | 14.7–29.2 s (the 6 that answered) |
| 60 | no answer within 30 s | > 30 s |
| 121 | no answer within 30 s | > 30 s |

Practical limit: **about 10 items per call.** Above that, a call takes 15–30 s and often never answers.

**Consequence for the current code:** `PRICEIL_TIMEOUT_MS` is 8 s since v0.1.0. That is enough for the 3-item baskets used by
`measure.mjs`, but a 10-item basket is at the edge and a 30-item basket always times out. This explains why only 10–11 store
breakdowns succeeded per measurement run in v0.1.x. Background fetching must use small batches and a longer timeout.

### (b) Per-item prices or only a total?

**Per-item prices.** Every response has `items[]` with `{ name, itemCode, price, fallback }`, plus `total`, `found` and `missing`
(the requested `group:<id>` / barcodes the store does not carry). `fallback` is `null` (the store's own price for that barcode),
`"name"` (matched by name, another barcode) or `"chain"` (price borrowed from another branch of the chain).

- **Prices do not depend on the rest of the basket.** At store 1794 the 6 items priced in a 10-item call had exactly the same price and
  `fallback` in a 30-item call that contained them, and the 4 groups missing in the first call were missing in the second.
- **Items come back unordered and without their group id.** A response item says which barcode the store sold, not which requested
  group it answers. Exact-barcode items map through the product registry; name-matched items (another barcode) are paired by name or by
  elimination, as `CompareService.foundItems` already does. Smaller calls make elimination more reliable.
- Items a store does not carry come back as `{ itemCode: "", price: null }` and are listed in `missing`: a **negative** answer that is
  worth caching too ("this store does not carry this product").
- In the 30-item calls that answered, 12–17 of 30 groups were carried per store; of the priced lines 17–22 were exact, 4–10 matched by
  name, 0–7 borrowed.

### (c) Cost of pricing a 30-item basket at 10 stores

- Requests: **one per store per batch.** 30 items at 10 stores = 10 requests in theory. In practice, given (a), that becomes 3 batches of
  10 per store = **30 requests**, or 10 requests that mostly time out.
- Time: the 9 sequential 30-item calls took **226 s** (paced 4 s apart; 4 of 9 hit the 30 s limit, 1 returned 500). With 10-item batches,
  2 in flight and the 18-per-minute cap, the best case is about 18 batches/minute = **about 180 store × product prices per minute**.
- Quota: the server reports a **fixed 60 s window** in `x-ratelimit-limit-free: 20`, `x-ratelimit-remaining-free` and
  `x-ratelimit-reset-free` (seconds to the reset). The first call already saw `remaining: 7`. The quota is per caller IP and was
  shared with another process on this machine. The client's existing `syncWithServer` must stay.

### (d) Is `POST /basket/compare` worth keeping?

- Cost: 1 request, **0.95 s**, but a **672 KB** response with **1,254 rows** (every store nationwide that carries at least one requested item
  by exact barcode). It listed 9 of our 10 stores.
- It returns **totals and missing lists only, no per-item prices**, so it cannot fill an item-level cache.
- It counts exact barcodes only: no store carried all 30 groups by that measure (max 16 found), while the breakdowns also price name
  matches. As a filter it would wrongly exclude stores (known since Nov 2026: whole chains are absent from it).
- **Decision:** keep it only as a cheap **ordering hint** on the cold path (which uncached stores to price first). It never excludes a
  store and is not stored in the price cache.

## Is "< 1 s warm compare with full coverage" reachable on the free plan?

**Yes, for a basket and area whose prices are in the cache**, because a warm comparison is then a local SQLite read with no provider
call. It depends on how fast the cache can be filled and kept fresh:

| Scope | Store × product prices | Time to fill at ~180/min (best case) |
|---|---|---|
| One 10-item basket, the ~20 stores a comparison ranks (chain-diverse order, as today) | 200 | ~1–2 min |
| One 10-item basket, every store within 5 km in central Tel Aviv (~100–150) | 1,000–1,500 | ~6–9 min |
| All 121 known products at the 190 Tel Aviv stores | ~23,000 | ~2 h |
| All 121 known products at all ~1,900 stores | ~230,000 | ~21 h (more than a 6 h TTL allows) |

So the cache can keep **what users actually compare** (their baskets, in the areas and radii they use) warm within a 6 h TTL, but not
the whole country. A first-time basket in a new area is a cold path: the first stores arrive within the 15 s budget, the rest stream in
over the following minutes. "Full coverage" means every store the ranking needs: the chain-diverse candidate list the current compare
already uses, extended in the background to every store in the radius.

## Chosen design (Phase 2)

- **Cache granularity: item level.** Key `(store_id, product_id)`; columns `price` (NULL = the store does not carry it),
  `match_kind` (`exact` / `name` / `borrowed` / `missing`), the matched item's barcode and name, `fetched_at`. Indexes on the key and on
  `fetched_at`. Unmapped response items (no pairing possible) are not cached.
- **Fetch unit:** one `/basket/total` per store with **at most 10 products** (`PRICEIL_BATCH_SIZE`). Background fetches use a longer
  per-request timeout (`PRICEIL_BACKGROUND_TIMEOUT_MS`, 30 s); requests made while a user waits keep the short one.
- **Queue:** one prioritized queue in the client: the request of the comparison a user is waiting for first, background refresh last.
  Requests of comparisons that already answered drop to background priority. Hard cap 18 per rolling minute (configurable), at most 2 in
  flight, synced with the server's own window headers.
- **`/basket/compare`:** cold path only, as an ordering hint (one cached call per basket).
