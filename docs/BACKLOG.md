# Backlog

Out-of-scope items noted during the improvement phases. Each entry: date, origin, item.

| Date | Origin | Item |
| --- | --- | --- |
| 2026-12-01 | Phase 0 | Create GitHub remote and run hosted CI (decision: local-only for now) |
| 2026-12-01 | Phase 1 | `pnpm dev:web` does not read the root `.env`, so changing `NEXT_PUBLIC_API_URL` there (as README says to do when `PORT` changes) only takes effect through `run.bat`, which passes it to the web server. With plain `pnpm dev:web` the variable must be set in the shell or in `apps/web/.env.local`. Fix the README wording or load the root `.env` in the web app. |
| 2026-12-01 | Phase 1 | The Playwright config reuses any servers already running on ports 3000/4000 (outside CI), so running the suite next to a real-data instance tests that instance. Make the test ports configurable (e.g. `E2E_WEB_URL` / `E2E_API_URL`). |
| 2026-12-01 | Phase 1 | Local `.env` files created before Phase 1 keep `PRICEIL_TIMEOUT_MS=15000`; the new default is 8000. `run.bat` never rewrites an existing `.env`, so old installs keep the longer per-request timeout until edited by hand. |
| 2026-12-01 | Phase 1 | ~~Repeat comparisons of the same area stayed partial at the 15 s budget while a failing store was retried (5 × 8 s).~~ **Fixed in v0.1.1:** a comparison answers as soon as every store answered, failed once or is on the skip list; retries run in the background and yield to users' requests. |
| 2026-12-01 | v0.1.1 | Input for Phase 2: a **cold** comparison still queues in the client's FIFO rate limiter (20 requests/minute) behind first attempts left over from earlier comparisons that already answered at their budget, so on the free plan a cold comparison usually ends at the 15 s ceiling with few stores priced. A priority queue (the current user's request first) and background price refresh (the Phase 2 cache) remove this. |
