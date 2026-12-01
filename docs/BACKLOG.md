# Backlog

Out-of-scope items noted during the improvement phases. Each entry: date, origin, item.

| Date | Origin | Item |
| --- | --- | --- |
| 2026-12-01 | Phase 0 | Create GitHub remote and run hosted CI (decision: local-only for now) |
| 2026-12-01 | Phase 1 | `pnpm dev:web` does not read the root `.env`, so changing `NEXT_PUBLIC_API_URL` there (as README says to do when `PORT` changes) only takes effect through `run.bat`, which passes it to the web server. With plain `pnpm dev:web` the variable must be set in the shell or in `apps/web/.env.local`. Fix the README wording or load the root `.env` in the web app. |
| 2026-12-01 | Phase 1 | The Playwright config reuses any servers already running on ports 3000/4000 (outside CI), so running the suite next to a real-data instance tests that instance. Make the test ports configurable (e.g. `E2E_WEB_URL` / `E2E_API_URL`). |
| 2026-12-01 | Phase 1 | Local `.env` files created before Phase 1 keep `PRICEIL_TIMEOUT_MS=15000`; the new default is 8000. `run.bat` never rewrites an existing `.env`, so old installs keep the longer per-request timeout until edited by hand. |
