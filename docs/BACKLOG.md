# Backlog

Out-of-scope items noted during the improvement phases. Each entry: date, origin, item.

| Date | Origin | Item |
| --- | --- | --- |
| 2026-12-01 | Phase 0 | Create GitHub remote and run hosted CI (decision: local-only for now) |
| 2026-12-01 | Phase 1 | `pnpm dev:web` does not read the root `.env`, so changing `NEXT_PUBLIC_API_URL` there (as README says to do when `PORT` changes) only takes effect through `run.bat`, which passes it to the web server. With plain `pnpm dev:web` the variable must be set in the shell or in `apps/web/.env.local`. Fix the README wording or load the root `.env` in the web app. |
| 2026-12-01 | Phase 1 | The Playwright config reuses any servers already running on ports 3000/4000 (outside CI), so running the suite next to a real-data instance tests that instance. Make the test ports configurable (e.g. `E2E_WEB_URL` / `E2E_API_URL`). |
| 2026-12-01 | Phase 1 | Local `.env` files created before Phase 1 keep `PRICEIL_TIMEOUT_MS=15000`; the new default is 8000. `run.bat` never rewrites an existing `.env`, so old installs keep the longer per-request timeout until edited by hand. |
| 2026-12-01 | Phase 1 | ~~Repeat comparisons of the same area stayed partial at the 15 s budget while a failing store was retried (5 × 8 s).~~ **Fixed in v0.1.1:** a comparison answers as soon as every store answered, failed once or is on the skip list; retries run in the background and yield to users' requests. |
| 2026-12-01 | v0.1.1 | ~~A cold comparison queued behind leftover requests of comparisons that had already answered.~~ **Fixed in v0.2.0:** leftovers drop to background priority and the queue serves users first. |
| 2026-12-01 | Phase 2 | A comparison in an area nobody compared before still reaches the 15 s ceiling with only a few stores priced on the free plan: a PriceIL breakdown takes 5-15 s and the API sends at most 2 at once (the server resets connections beyond that). Options: a paid PriceIL key (500/min, still latency-bound), a larger popular-baskets list with the main city centres, or pre-warming an area when a user sets their location (before they compare). |
| 2026-12-01 | Phase 2 | Warming is slow on the free plan: about 10 store batches a minute, i.e. roughly 4 minutes per 40-store area per batch of 10 products. The measured run needed about an hour for three areas plus the popular baskets. |
| 2026-12-01 | Phase 2 | ~~docs/TECHNICAL.md still describes the v0.1 PriceIL flow in detail (a pointer to the new flow was added on top). Rewrite that section around the price cache.~~ **Done in v0.3.0.** |
| 2026-12-01 | Phase 3 | ~~**Adopted for Phase 7:** pre-warm the area when a user sets or saves a location (queue its price fetches before the first comparison), so a first comparison in a new area finds stores in the cache.~~ **Done in v0.7.0:** `POST /v1/areas/prepare` queues the area at pre-warm priority (README, Phase 7 measurements). |
| 2026-12-01 | Phase 3 | PriceIL's `GET /products/:barcode/prices/:storeId` returns a real price update date (`priceUpdateDate`); the breakdown used today does not, so the app shows the time a price was fetched. Reading the real date would make the "stale price" badge meaningful again (costs one request per store × product). |
| 2026-12-01 | Plan rev. 3 | Phase 10: club/promotion prices from the chains’ published price-transparency files (PromoFull, ClubId); Phase 11: evaluate the files as the regular-price source. |
| 2026-12-01 | Phase 4 | ~~Re-run measure.mjs --real for v0.4.0 when PriceIL is healthy and replace the outage-time numbers (to be folded into Phase 5).~~ **Done in Phase 5:** re-measured with PriceIL healthy (v0.3.0 and v0.4.0, cold). |
| 2026-12-01 | Phase 4 | **For Phase 6:** stores with missing items (the partial group) get a grey / hollow map pin, so they can be shown on the map without looking like a recommendation (today the map shows full-basket stores only). |
| 2026-12-02 | Phase 6 | Chain logos: revisit with written permission or legal advice; sources and terms in docs/BRAND_ASSETS.md. |
| 2026-12-02 | Phase 6 | results-open / re-rank render cost on slow phones (~38–44 fps): consider list virtualization or deferring the map — Phase 9 candidate |
| 2026-12-02 | Phase 7 | p95 page-load regression on demo data, results (`/`) 180 → 264 ms and store detail 244 → 288 ms (v0.6.0 → v0.7.0, README Performance v0.7.0); medians within noise — Phase 9: investigate together with the render-cost item above |
