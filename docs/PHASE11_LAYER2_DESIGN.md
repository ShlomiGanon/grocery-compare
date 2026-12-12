# Phase 11, Layer 2: mapping and indexing (design note)

Written 2026-12-06 on `design/11-layer2`. It builds on the approved Layer 1 note (`docs/PHASE11_LAYER1_DESIGN.md`). Layer 1 fills
`store_prices` and `chain_items` from the chains' files and decides a source per chain. Layer 2 turns that, plus PriceIL's
`price_cache` for every other store, into structures a comparison can read without a database round trip per store. Layer 3
(`docs/PHASE11_LAYER3_DESIGN.md`) is the request path over them.

Implementation (on `feature/11-layer2`, branched from `feature/11-layer1`, not merged before v1.1.0; 2026-12-08): sections 1–8 are
built and tested, with the choices in DECISIONS.md D-44. Not built: segment promotions (§3) and wiring the events into the running
API, both waiting for Layer 3's request path; the measurement on real files (`pnpm prices:eval-overlap`) needs a shadow run.

**Scope:**
1. The **product registry learns** from `chain_items`: barcodes, names, units and pack sizes. Hebrew names are normalized for search.
2. **Per-store price segments:** the inverted index barcode → (store, prices, validity, source), stored column-wise per store.
3. **Coverage bitsets** per area: which stores carry which products.
4. **Per-area distance data.**
5. **Incremental rebuild** of only the stores whose data changed.
6. A **memory estimate** per area, and the test plan.

**What stays as it is:** `price_cache`, the PriceIL fetcher and queue, the engine (`applyClubPricing`, `priceBasket`, `evaluateStore`),
and the Phase 10 promotion tables.

## 1. Product registry learning from the files

**Today** (`apps/api/src/catalog/registry.ts`): product ids are opaque and stable (`prd_…`). A source item is matched in this order:
1. alias `(chain, item code)`;
2. GTIN;
3. `matchKey` (category, normalized name, unit) for items without a barcode;
4. otherwise a new product is created.

PriceIL items come in with `chain_id = 'priceil'` aliases. The registry only knows what PriceIL has shown it. In the spike, 4 of
5,408 promoted Rami Levy barcodes were known.

**Learning job.** It runs after each Layer 1 pass, for each chain, in transactions of 1,000 items. It reads only `chain_items` rows
whose `last_seen` is newer than the chain's learning watermark:

| `chain_items` row | Registry action |
|---|---|
| barcode passes `normalizeGtin` (8–14 digits, leading zeros dropped) and `internal_code = 0` | `match()` with `gtin`, so it lands on the existing product if any chain or PriceIL already knows the barcode. Then alias `(<chain GTIN id>, <barcode>)` |
| `internal_code = 1` (the chain's own code: weighted produce, bakery, deli) | `match()` with `strictIdentity` and alias `(<chain GTIN id>, i:<code>)`. **Not merged across chains** (default, see below) |
| barcode shorter than 8 digits but not internal | treated like an internal code |

Fields the registry takes from a chain item:
- **Name:** the first chain to introduce a product names it. A later chain never renames it: ids and names stay stable for saved
  baskets. Each chain's own name goes into `product_aliases.chain_name`, and into search (section 2).
- **Pack size:** parsed from `quantity` + `unit_of_measure` with the existing `normalizeUnit` (g→kg, ml→l). It is set only where the
  product has none, as `setSizeIfMissing` already does.
- **Brand** from `manufacturer`, only where missing.
- **Category:** the files carry none. New products get `category = 'כללי'` until a category source exists. PriceIL's category wins
  where PriceIL knows the product.
- **Weighted:** from `is_weighted`. A product that one chain sells weighted and another per pack keeps its first flag. Each store's
  segment carries its own `isWeighted`, and the engine uses the store's flag for the line.

**Default (reversible): internal codes are not merged across chains.** Shufersal's "עגבניות" and Victory's "עגבניות" have no shared
barcode. Merging them by name would put a loose-tomatoes price next to a packed-cherry-tomatoes price. So in Layer 2 each chain's
internal-code item is its own product. A user who adds "עגבניות" gets the chain they picked from, as today with PriceIL groups. A
cross-chain produce map (curated, a few hundred lines) is a later item in the BACKLOG; the registry's `merge(from, into)` supports it
without changing any id.

**Volume.** 4 chains × 15,000–25,000 items, with much barcode overlap between chains. Expect **40,000–70,000 products** after the
first full learn (to be measured), against a few thousand today. The first learn runs once in the background after the first Layer 1
pass. Later learns only touch new barcodes, a few hundred a day.

**New table (Drizzle):**

```ts
/** Per chain: chain_items rows up to this last_seen have been learned into the registry. */
export const registryLearnState = sqliteTable('registry_learn_state', {
  chainId: text('chain_id').primaryKey(),
  learnedThrough: text('learned_through').notNull(),
  products: integer('products').notNull().default(0),       // products this chain introduced
  aliases: integer('aliases').notNull().default(0),
  updatedAt: text('updated_at').notNull(),
});
```

**The file-store map moves into the database** (it was a Layer 2 item in the Layer 1 note):
`data/transparency-stores.json` → a `file_store_map` table, `(chain_id, file_store_id, store_id, source: 'auto' | 'manual', matched_at)`,
with the JSON kept as the seed and as the manual-override file. Readers go through one repository, so ingestion and indexing see the
same map.

## 2. Hebrew name normalization for search

Search today uses `cleanSearch()`, applied both to `products.search_text` and to the query:
- NFC;
- niqqud stripped;
- final letters folded (ך→כ …);
- quotes and gershayim removed;
- lower-cased.

The FTS5 trigram index takes terms of 3+ characters, and `LIKE` covers shorter ones. That stays. Chain names are noisier, so Layer 2
adds a **`normalizeProductName()`** step before `cleanSearch` when building `search_text`, and applies the same step to queries:

| Rule | Example | Result |
|---|---|---|
| Split digits from letters | `1ליטר`, `500גרם`, `גבינה5%` | `1 ליטר`, `500 גרם`, `גבינה 5 %` |
| Unit spellings to one form | `גר`, `גר'`, `ג'`, `גרם` → `גרם`; `מ"ל`, `מל` → `מל`; `ק"ג`, `קג`, `קילו` → `קג`; `ל'`, `ליט` → `ליטר` | one token per unit |
| Abbreviations with gershayim | `ק"ג` → `קג`, `יח'` → `יחידות`, `מארז` and `מארז של` → `מארז` | `cleanSearch` already drops the quotes; the table maps the stem |
| Pack counts | `6*1.5`, `6X1.5`, `6 × 1.5` | `6 x 1.5` |
| Punctuation and duplicate spaces | `-`, `/`, `,`, `.` between words | one space |
| Brand prefixes kept | `תנובה`, `שטראוס` | unchanged (people search by brand) |

Not done, and why:
- **No stemming.** Hebrew prefixes (ה, ו, ב, ל, מ, ש) would need a morphological analyzer, and trigram substring matching already
  finds `חלב` in `והחלב`.
- **No transliteration.** Out of scope.

**Searching each chain's own name.** `search_text` becomes the normalized registry name plus every distinct normalized
`chain_name` of the product's aliases, de-duplicated and capped at 500 characters. Someone searching "קוטג' 5%" then finds the product
even when one chain spells it "גבינת קוטג' 5% 250 גרם". The FTS triggers already keep `products_fts` in step on update.

**Ranking.** Today results are ordered by name length, then name. Layer 2 puts first the products **carried in the user's area**: the
product's count in the area's coverage (section 4), when an area snapshot is warm. That keeps 60,000 products from burying everyday
items behind exotic ones. It falls back to today's order when no snapshot exists.

## 3. Per-store price segments (the inverted index)

Two options for the index were considered:
- a global map barcode → list of (store, price, …);
- per-store sorted arrays.

**Per-store segments win.** A store's data changes as a unit: one file, or one PriceIL refresh. With one segment per store, a change
means replacing one object; with a global map it means scattered edits. The "barcode → stores" direction is derived per area
(section 4).

```ts
/** Immutable; replaced as a whole when the store's data changes. Shared by every area snapshot containing the store. */
interface StoreSegment {
  storeId: string;
  chainId: string;
  source: 'files' | 'priceil';
  /** version: Layer 1 file ids and promo hash for files stores, max(fetched_at) of price_cache rows for PriceIL stores */
  version: string;
  /** data valid until (files: newest file's published_at + 36 h; PriceIL: oldest row's fetched_at + PRICE_CACHE_TTL_HOURS) */
  validUntil: number;                 // epoch ms
  /** registry product index (section 4), ascending: binary-searchable */
  products: Int32Array;
  /** regular price per unit, or per kg when weighted (the engine's unit; files store per 100 g, ×10 on load) */
  price: Float32Array;
  /** bit 0 weighted, bit 1 has simple promo, bit 2 has simple club price, bits 4-5 PriceIL match kind (exact/name/borrowed) */
  flags: Uint8Array;
  /** epoch seconds of the price's last change (files: PriceUpdateTime; PriceIL: fetched_at) */
  updatedAt: Uint32Array;
  /** engine-ready promotions for this store (Phase 10 rows, already in engine form), validity checked per request */
  promotions: readonly Promotion[];
}
```

- **Barcode → product.** The segment is keyed by the registry's internal product index, not by barcode. A basket is product ids.
  Barcodes resolve through the registry's GTIN and aliases once, when the segment is built.
- **Missing vs. not carried.** For a files store, a product absent from the segment is **not sold there** (Layer 1 decision 1). For a
  PriceIL store, `match_kind = 'missing'` rows are present with `NaN` price, and products never asked about are absent. The engine
  treats absent as "unknown, ask PriceIL" in the existing path.
- **Prices of products PriceIL knows only by group** (no barcode) stay in `price_cache` under the PriceIL alias and are loaded into
  the PriceIL store's segment as today. A files store prices them only if the registry has learned a barcode for that product.

## 4. Area snapshots: product universe, coverage bitsets, distances

An **area** is a cell of the bounded-area set Phase 2 already uses: the stores the comparison considers around a point, at most
`REFRESH_STORES_PER_AREA` today (40), and up to 300 for Layer 3. Area keys come from rounding the user's point to a 1 km grid
(`lat`, `lng` to 0.01°), plus the radius. Requests in the same cell share a snapshot.

```ts
interface AreaSnapshot {
  key: string;                        // e.g. "32.08,34.78,r5"
  builtAt: number;
  stores: StoreSegment[];             // candidate stores of the area, nearest-first order as areaStores() gives today
  /** distance in km from the cell centre to each store (index-aligned with `stores`), for ordering and pruning */
  centreKm: Float32Array;
  /** the area's product universe: registry product index → dense area index */
  universe: Map<number, number>;
  /** per area product: a bitset over the area's stores (ceil(stores/32) words): which stores carry it */
  carriedBy: Uint32Array;             // universe.size × words, row-major
  /** per area product: number of stores carrying it (popcount of its row); used for search ranking */
  carriedCount: Uint16Array;
  /** segment versions this snapshot was built from, to detect staleness per store */
  versions: Map<string, string>;
}
```

- **Coverage.** For a basket of up to 50 products, the stores carrying the whole basket are the AND of 50 rows (300 stores → 10
  words per row, so 500 word operations). Missing-item counts per store come from the popcount of the complement. That replaces
  today's per-store loops for the "N of M items unavailable" rule, and it lets Layer 3 rank full-basket stores first without pricing
  every store.
- **Distances.** The precise user→store distance is still computed per request: haversine over at most 300 stores is a few
  microseconds. The snapshot keeps the cell-centre distance vector, so candidate ordering and the travel-cost bound in Layer 3 need no
  sort per request.
  - The plan's "per-area distance matrix" is this vector, not a store × store matrix. No current journey routes between stores.
    A split-basket trip planner would need the full matrix: 300 × 300 Float32 = 360 kB per area, cheap to add then. That's in the
    BACKLOG.
  - `TravelDistanceProvider` (the pluggable road-distance hook in `repos/stores.ts`) stays as it is. A snapshot stores straight-line
    distances, and Layer 3 applies the same `CIRCUITY_FACTOR` as today.
- **Validity per request.** A segment past `validUntil` is not used as fresh. The store falls back to its current path: PriceIL
  stale-while-revalidate, or "store from PriceIL" for a files store (Layer 1, S1). Promotions are checked against `now` per request,
  as the engine does today.

## 5. Incremental rebuild

Segments are built in the background, never on the request path (Layer 3 handles a cold snapshot).

| Event | Source | Work |
|---|---|---|
| Layer 1 applied a full file or delta for a store | ingestion transaction commit → in-process event `store-prices-changed(storeId)` | rebuild that store's segment (one indexed read of `store_prices` for the store, ~7,700 rows) |
| Phase 10 replaced a store's promotions | promotion transaction commit → same event | rebuild the segment's `promotions` and flags only |
| PriceIL fetcher wrote `price_cache` rows | `PriceCacheRepository.write` → event per store | rebuild that store's segment from its `price_cache` rows |
| Registry learned or merged products | learning job → `registry-changed` | product indexes are append-only: merges add a redirect, so segments stay valid. A merge marks affected segments for a lazy rebuild |
| A chain changes source (Layer 1 `chain_source`) | fitness pass → `chain-source-changed(chainId)` | rebuild that chain's segments in the warm areas from the other source |

**After a segment is replaced:**
- Every warm snapshot that contains the store swaps the pointer.
- It patches that store's column in `carriedBy`: clear the store's bit in every row, then set it for the segment's products. That
  costs the universe size plus about 7,700 bit operations.
- New products are appended to the universe. Rows are never reordered, so other stores' bits stay valid.

A snapshot whose universe has grown by more than 20 % since `builtAt` is rebuilt whole, in the background, to keep it compact.

**Concurrency.** Node is single-threaded, so a swap is atomic. A request holds a reference to the snapshot it started with: an
in-flight comparison never sees half an update.

## 6. Memory estimate per area

Measured sizes come at implementation time. These are estimates from the spike (files stores ~7,700 products on average) and
today's cache (PriceIL stores hold only products users asked for, a few hundred each).

| Part | Size | 3 km Tel Aviv today (60 files + up to 240 PriceIL stores) | Worst case (300 files stores) |
|---|---|---|---|
| Segment per files store | 7,700 × (4 + 4 + 1 + 4 B) ≈ 100 kB + promotions (~50 kB) | 60 × 150 kB = 9 MB | 300 × 150 kB = 45 MB |
| Segment per PriceIL store | ~300 × 13 B + promotions ≈ 5 kB | 240 × 5 kB = 1.2 MB | — |
| Universe map | ~30,000 products × ~40 B | 1.2 MB | 2.4 MB (60,000) |
| `carriedBy` bitsets | universe × ceil(stores/32) × 4 B | 30,000 × 10 × 4 = 1.2 MB | 60,000 × 10 × 4 = 2.4 MB |
| `centreKm`, versions, misc | < 0.1 MB | — | — |
| **Per area** | | **~13 MB** | **~50 MB** |
| **Measured** (2026-12-08, synthetic, `pnpm --filter @grocery/api index:memory`) | segments without promotions | — | **33.2 MB**: segments 28.9 MB, snapshot 4.2 MB (60,000 products); build 211 ms; coverage of a 50-item basket 5.7 µs |

- **Segments are shared** between overlapping areas, so neighbouring cells in a city cost much less than the sum.
- **Budget:** `SNAPSHOT_MEMORY_MB` (default **256**) caps the total. Layer 3's LRU evicts whole areas, and a segment is dropped when no
  snapshot references it.
- **Memory-pressure guard:** when the process's heap is above 80 % of the cap, no new snapshot is built. Requests use today's path
  (database reads) until memory frees. That is a soft fallback, not an error.
- **Registry:** 40,000–70,000 products add about 15–30 MB on disk for `products` and its FTS5 trigram index (estimate). Nothing in
  memory beyond the universe maps.

## 7. Eval-basket regression check

The spike measured 82–98 % of the 9 eval baskets' barcodes (`data/eval-baskets.json`, 122 distinct) on each sample branch's shelf.
Layer 2 turns that into a check at two levels:

1. **Unit (CI):** a fixture registry built from the parser fixtures and a small `chain_items` sample. Every eval barcode present in the
   fixtures resolves to one product. Searching each eval item's Hebrew name returns that product in the top 5.
2. **Measurement (`pnpm prices:eval-overlap`, files from the official portals, no PriceIL):**
   - for each chain's median target store, the share of eval barcodes in its segment;
   - the share of eval items whose name search finds the right product in the top 5.

   It prints a table and fails below **75 %** shelf overlap (the C3 threshold) or **90 %** search recall. It runs in the Layer 2
   acceptance and after any change to normalization or learning.

## 8. Test plan

No network. Fixtures are anonymised snippets, as in Layers 1 and Phase 10.

- **Normalization:** a table-driven test for every rule in section 2, with real names from the fixtures. `normalizeProductName` is
  idempotent. Query and index normalization agree: `search(name) ∋ product` for every fixture item.
- **Registry learning:**
  - a barcode known from PriceIL lands on the existing product, with no new id;
  - the same barcode from two chains gives one product and two aliases;
  - internal codes stay per chain;
  - pack size and brand fill only gaps;
  - names never change after creation;
  - re-learning the same rows is a no-op;
  - the watermark advances only on commit;
  - a merge redirect keeps saved baskets resolving.
- **Segments:**
  - a files segment equals `store_prices` for the store (prices ×10 for weighted, flags);
  - a PriceIL segment equals `price_cache` (match kinds, missing rows as NaN);
  - `validUntil` follows S1 and the cache TTL.
- **Snapshots:**
  - `carriedBy` equals a naive set computation on random data (property test, seeded);
  - an incremental store replace gives exactly the bits of a full rebuild (property test over random replace sequences);
  - the universe only grows;
  - an in-flight reader keeps its snapshot across a swap.
- **Events:** each row of the section 5 table triggers the right rebuild, and only that one.
- **Memory:** a synthetic 300-store area is built in a child process, reporting `process.memoryUsage()` against the section 6
  estimate. It runs alone, as the only heavy process.
- **Search ranking:** area-carried products rank first when a snapshot is warm; today's order otherwise.

## 9. Rollout

Everything here is behind Layer 1's `PRICE_FILES_MODE` and Layer 3's flag:
- **Registry learning** runs in `shadow` and `on`. It only adds products and aliases, which is harmless for PriceIL comparisons.
  In `off` it does not run.
- **Segments and snapshots** are built only when Layer 3's `FAST_ENGINE` is not `off`.
- **The new search ranking** applies only with a warm snapshot.

## 10. Defaults taken (reversible, stated for the owner)

1. **Internal codes:** not merged across chains (section 1). A curated produce map goes in the BACKLOG.
2. **Files-only products:** `category = 'כללי'` until a category source exists.
3. **Area cell:** 1 km (0.01°) and the request radius.
4. **Snapshot memory cap:** 256 MB (`SNAPSHOT_MEMORY_MB`). New builds pause above 80 %.
5. **No store × store distance matrix** until a feature needs it (BACKLOG).
