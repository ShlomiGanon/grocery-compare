# Runbook

Operating the app: starting it, the daily jobs, health checks, the scripts and what to do when something breaks. Setup of a new
machine: [SETUP.md](SETUP.md). Every setting: README, "Environment variables", and `.env.example`.

## Starting and stopping

| Mode | How | Notes |
|---|---|---|
| Demo | `run.bat` (or `pnpm dev:api` + `pnpm dev:web`) | `PRICE_PROVIDER=mock`, made-up data, no network. API 4000, web 3000 |
| Throw-away demo API | `DATABASE_PATH=:memory: PRICE_PROVIDER=mock pnpm --filter @grocery/api start:dev` | what the e2e tests and measurement scripts use; never touches a file |
| Real prices | `PRICE_PROVIDER=priceil` with its own `DATABASE_PATH` (below) | PriceIL regular prices; chain promotions from the transparency files (v1.1.0) |
| Production bundle | `pnpm build`, then `node apps/api/dist/main.js` | Docker: `docker compose up` (README, "Running locally") |

`stop.bat` stops what `run.bat` started. `scripts/stop-ports.ps1` frees given ports.

**Port 4010 on machine A** runs the real API of the Phase 10 3-day run. Nothing else touches it: no tests, no scripts, no restarts;
only read-only `GET /v1/health` and `GET /v1/status`. `scripts/ci-local.sh` runs its smoke test on `CI_SMOKE_PORT` (default 4099)
and stops only its own process.

## First start with real prices

On a machine that never had real data (machine B):

1. In `.env`: `PRICE_PROVIDER=priceil`, `DATABASE_PATH=./data/real.db` (a separate file: demo mode replaces a database's stores,
   and the guard keeps demo mode off a real database), optionally `PRICEIL_API_KEY` and `GOOGLE_GEOCODING_KEY`.
2. `pnpm db:setup` (migrations only, no demo seed), then start the API.
3. Watch `GET /v1/status`: the store sync (about 2,000 branches) and geocoding progress. With public Nominatim, geocoding runs at
   about 1 request a second; on the free PriceIL plan (20 requests a minute) prices warm area by area. Expect hours.
4. The chains' promotions arrive on the first daily run after 06:30 Israel time (v1.1.0 and later).

To go back to demo mode, set `PRICE_PROVIDER=mock` and a different `DATABASE_PATH` (or `:memory:`).

## Daily jobs (all on the API's own timers)

| Job | When | Setting | What |
|---|---|---|---|
| Store sync | every `STORE_SYNC_INTERVAL_HOURS` (24) | `STORE_SYNC_ENABLED` | branches from PriceIL; off = serve the stored branches |
| Background refresh | every `REFRESH_PLAN_MINUTES` (10) | `REFRESH_ENABLED` | keeps compared baskets' prices fresh in their areas, within the PriceIL limit |
| Promotions (v1.1.0) | once a day after `TRANSPARENCY_RUN_AT` (06:30 Israel time); a failed chain retried after an hour | `TRANSPARENCY_ENABLED`, `TRANSPARENCY_CHAINS` | PromoFull files of Shufersal, Rami Levy, Carrefour, Victory for the branches in compared areas |
| Database backup | every `DB_BACKUP_INTERVAL_HOURS` (24), last `DB_BACKUP_KEEP` (7) kept | `DB_BACKUP_ENABLED` | copy of the database file into `<database folder>/backups` |

## Health and status

- `GET /v1/health`: `status` (`ok` / `degraded` / `error` with 503), database round trip, store count, the PriceIL limiter (free
  requests, blocked seconds, queue, in flight), fetch-job queue, price-cache freshness, the last refresh plan; since v1.1.0 a
  `promotions` block: `maxAgeHours`, `lastRunDay` (Israel date of the last run in which every chain succeeded) and per chain
  `lastRun` (`ok`, branches, stored, unchanged, failed, promotions kept, skipped per reason), `stores`, `failedStores`,
  `newestFileAt` / `oldestFileAt`, `current`.
- `GET /v1/status`: store sync and geocoding progress, and the same `promotions` block.
- Neither shows a secret; a test checks it. Logs: one line per request with duration and error code; `run.bat` also writes
  `logs/api.log` (never committed).

## The Phase 10 3-day run (machine A)

The real API on :4010 (`PRICE_PROVIDER=priceil`, `REFRESH_ENABLED=false`, `STORE_SYNC_ENABLED=false`) runs the daily promotions job
unattended on three consecutive days. Acceptance: three consecutive days with no manual intervention, and `/v1/status` reports
the last successful file per chain. Run 1 (from 2026-12-06) stopped after day 1, when the agent session that had started the API
ended; run 2 covers **2026-12-08, 09 and 10** ([STATUS.md](STATUS.md#the-phase-10-3-day-run-machine-a), D-38). Machine A runs
nothing else while the run is on (D-37).

### Starting the run API

Only with the owner's go (D-38); back up the database first (`apps/api/data/backups/`). Start it **detached from any agent or
terminal session**, or it stops when that session ends. In PowerShell, from the Phase 10 checkout:

```powershell
$api = "<checkout>\apps\api"
$log = "$env:TEMP\claude\p10\api-3day.log"
$cmd = "cmd.exe /c `"cd /d `"$api`" && set PORT=4010&& set REFRESH_ENABLED=false&& set STORE_SYNC_ENABLED=false&& set PRICE_PROVIDER=priceil&& pnpm start:dev > `"$log`" 2>&1`""
Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; CurrentDirectory = $api }
```

The process is created by WMI, so no session owns it. Stop it with `scripts/stop-ports.ps1 4010`. On start the API runs the day's
job at once when it is past 06:30 and the day has had no run; after that it checks every 10 minutes, which also covers the machine
waking from sleep. A day on which the machine stays asleep is a missed day.

### Day-N check

On the owner's first message after 06:30 Israel time on the day:

1. `curl -s http://127.0.0.1:4010/v1/health` (read-only). The API answers, `status` is not `error`.
2. `promotions.lastRunDay` is today's Israel date; every entry of the `promotions.chains` array has `lastRun.ok: true` and
   `current: true`; `lastRun.stored + lastRun.unchanged` covers `lastRun.stores` (a failed branch is noted, not a failure of the
   day). `lastRun` is `null` only when the API restarted since the last run.
3. `curl -s http://127.0.0.1:4010/v1/status`: the same block; PriceIL's limiter was not used by the run.
4. Record the day's row in `docs/TRANSPARENCY_NOTES.md` (Phase 10 branch) and the day's impact rows (`pnpm transparency:impact`,
   which reads the chains' portals only, never the :4010 database).

If the run has not happened yet (before 06:30 or still running), wait and check again; never restart the API to force a run.

## Scripts

| Command | What | Memory |
|---|---|---|
| `bash scripts/ci-local.sh [jobs]` | lint, typecheck, test, e2e, build as in CI (about 17 min for all) | 2–2.5 GB peak with e2e |
| `bash scripts/hygiene.sh [refs]` / `--files FILE...` | trailers, forbidden paths, gitleaks over history, LF ([CONTRIBUTING.md](CONTRIBUTING.md#sensitive-data)) | small |
| `bash scripts/install-hooks.sh` | turns on the tracked git hooks | — |
| `scripts\setup-windows.bat [--auto] [--dry-run]` | the dependency test list: check, act only on a failed check, verify, for 14 items ([SETUP.md](SETUP.md)) | `pnpm install` about 1 GB; optional build about 2 GB |
| `pnpm db:setup` / `pnpm db:backup` | create and migrate (and seed in demo mode) / back up the database now | small |
| `pnpm measure` | time to first result on a throw-away demo API (`--real` against a running real API) | 1–1.5 GB |
| `pnpm --filter @grocery/api openapi` | regenerate `docs/openapi.json` | small |
| `pnpm --filter @grocery/api store-override`, `audit:positions` | fix or audit store positions | small |
| `pnpm --filter @grocery/api transparency:stores`, `transparency:impact` (v1.1.0) | build the chain-store map; measure promotion impact from the chains' files | small, network to the portals |
| `pnpm --filter @grocery/api prices:eval-overlap` (Phase 11 Layer 2, `feature/11-layer2`) | eval-basket shelf overlap and search recall over a shadow-run database at `DATABASE_PATH`; read-only, exits 1 below 75 % / 90 % | small |
| `pnpm --filter @grocery/api index:memory` (Phase 11 Layer 2) | memory of a synthetic 300-store area snapshot; run alone | about 300 MB |
| `pnpm --filter @grocery/api engine:measure [-- --stores 300 --runs 40 --row N]` (Phase 11 Layer 3, `feature/11-layer3`) | the fast path's speed rows (warm, cold, classic, stream) on a synthetic area in process; no network, `:memory:`; run alone | not measured (the 300-store snapshot itself is 4.5 MB) |
| `pnpm --filter @grocery/api prices:pin -- --chain <key> --source priceil\|auto [--dry-run]` (Phase 11 Layer 3, `feature/11-layer3`) | pin a chain to PriceIL (the checks no longer move it) or hand it back to the checks; the running API uses it from its next comparison; writes `chain_source` at `DATABASE_PATH`: **the owner's call on the real database** | small |
| `pnpm --filter @grocery/api prices:agreement -- --chain <key> [--pairs 50] [--dry-run]` (Phase 11, `feature/11-layer1`) | the agreement check C6 against `DATABASE_PATH`: `--dry-run` lists the pairs and the request count only; without it, **owner only** (PriceIL calls, writes the C6 result) | small, about 5 PriceIL requests |

## Restoring the database

1. Stop the API.
2. Copy the chosen file from `<database folder>/backups/` over the database file, and delete any `-wal` / `-shm` files next to it.
3. Start the API; pending migrations run after an automatic backup.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `run.bat`: port in use | another run is up: `stop.bat`, or change `PORT` / `WEB_PORT` in `.env` |
| Demo API refuses to start: real data in the database | the guard: point `DATABASE_PATH` at another file or `:memory:` |
| Results say partial, stores pending | PriceIL budget ran out (`COMPARE_BUDGET_MS`); the cache keeps filling, the page refreshes itself |
| `/v1/health` `degraded`, `blockedSeconds` > 0 | PriceIL answered 429; wait out the window, nothing to do |
| A chain shows "מבצעים לא עדכניים" | its last good file is older than `TRANSPARENCY_MAX_AGE_HOURS`; check `promotions.chains.<chain>.lastRun` |
| e2e killed or very slow | not enough free memory: close other heavy processes, run e2e alone |
| A test of the compare budget fails once | load flake; rerun it alone before suspecting the code |
| Pre-commit hook blocks a commit | it names the file or the rule; remove the secret or the file. A false positive gets an allowlist entry with a reason in `.gitleaks.toml` |

## Windows notes

- Run the `.sh` scripts and hooks with Git Bash; `.bat` files from `cmd` or by double-click.
- The project folder may contain non-ASCII characters (Hebrew); quote paths in scripts.
- `.bat` and `.cmd` files are checked out with CRLF (cmd misreads labels in LF files); everything else is LF.
- A PowerShell redirect writes UTF-16 by default: use `Out-File -Encoding utf8` for files other tools read.
