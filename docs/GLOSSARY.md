# Glossary

| Term | Meaning |
|---|---|
| **Basket** (סל) | the list of products and quantities a user wants to buy; compared as a whole at one store |
| **Full / partial basket** | a store that carries every item / only some; partial stores are listed after all full ones, marked "N מתוך M מוצרים לא זמינים" |
| **Area** | the circle around the user's location (radius from the preferences) in which stores are compared |
| **Cell** | a 1 km square used to key area snapshots (Phase 11 Layer 2) |
| **Chain** (רשת) / **branch** (סניף) | a supermarket company (37 in the database) / one of its stores |
| **PriceIL** | the external price API (`api.priceil.dev`) behind real mode: branches and regular shelf prices; 20 requests a minute on the free plan; no promotions or club prices |
| **Demo mode** | `PRICE_PROVIDER=mock`: made-up stores, prices, promotions and clubs; no network |
| **Real mode** | `PRICE_PROVIDER=priceil`: real branches and prices |
| **Price-transparency files** (שקיפות מחירים) | files every large chain must publish under the Promotion of Competition in the Food Sector Law, 5774-2014: `PriceFull` (all prices of a branch), `Price` (hourly changes), `PromoFull` / `Promo` (promotions), `Stores` |
| **Portal** | a chain's official site listing those files (Shufersal, Rami Levy via Cerberus, Carrefour, Victory) |
| **Adapter** (`ChainAdapter`) | the code that lists, downloads and parses one chain's files |
| **Promotion** (מבצע) | a public price reduction from PromoFull, applied within its dates |
| **Club price** (מחיר מועדון) | a promotion for members of the chain's loyalty club only; applied only when the user ticks that club |
| **Borrowed / chain fallback price** | a price PriceIL took from another branch of the same chain; capped by `PRICEIL_MAX_BORROWED_SHARE` and `…_PRICE_RATIO` |
| **Price cache** | stored per-store prices (`price_cache`), shown when older than `PRICE_CACHE_TTL_HOURS` and refreshed in the background |
| **Background refresh** | the job that keeps compared baskets' prices fresh within the PriceIL limit |
| **Compare budget** | `COMPARE_BUDGET_MS`: how long a comparison waits for prices before answering `partial: true` |
| **Store sync** | fetching the branch list from PriceIL and geocoding the addresses |
| **Ranking modes** | cheapest (default), nearest, balanced (price plus travel cost `COST_PER_KM` × distance) |
| **0-tap / 1-tap journey** | a returning user sees results with no tap / a new user gets results after one tap (location or address) |
| **Fitness check** | per-chain checks after every file run that decide whether its file prices are served: F1–F3 file checks (parse rate, …), S1 store age, C1–C6 chain checks (store mapping, basket overlap, price sanity, cross-chain ratio, promo coverage, agreement with PriceIL); hysteresis: fall back on one failure, return after 2 passes |
| **C6 / agreement check** | comparing file prices with PriceIL on 50 pairs per chain; run only on the owner's word |
| **`PRICE_FILES_MODE`** | per-chain switch for Phase 11 file prices (off / shadow / on); `on` is the owner's call |
| **Snapshot** | an in-memory, read-only copy of an area's stores and prices for the fast engine (Layer 3) |
| **`carriedBy` bitset** | per product, which stores of an area carry it (Layer 2) |
| **`FAST_ENGINE`** | off / shadow / on switch of the Layer 3 engine; shadow runs both engines and compares results |
| **Golden tests** | fixed cases proving the fast engine returns exactly what the current engine returns |
| **3-day run** | Phase 10's acceptance: the daily promotions job runs unattended on three consecutive days (2026-12-06 to 08) on machine A |
| **Machine A / B** | the original machine (3-day run only) / the new development machine ([STATUS.md](STATUS.md#machines)) |
| **Hygiene** | `scripts/hygiene.sh`: trailers, forbidden paths, secret scan, LF |
| **ci-local** | `scripts/ci-local.sh`: the CI jobs run locally |
| **Design note** | a reviewed document in `docs/` that comes before a large change's code |
