# Status — read this first

Last updated: 2026-12-08, after merging `docs/phase10-run2` (the 3-day run restarted; machine A dedicated to it); on
`feature/12-mobile-expo`: the branch rebased onto `main`, with the results map, swipe to delete and chain colours, then the map
behind a map provider with OpenStreetMap as the default and Google Maps when keyed (D-49); the owner's checks of the website and
the mobile app completed (passed), with follow-ups in [WEB_IMPROVEMENTS.md](WEB_IMPROVEMENTS.md) and
[MOBILE_IMPROVEMENTS.md](MOBILE_IMPROVEMENTS.md).

This file is the hand-over point between machines and sessions. Agents: start at [../AGENTS.md](../AGENTS.md). Every merge into `main` updates it in the same branch (the
hygiene check warns when a branch does not touch it). Decisions and their reasons: [DECISIONS.md](DECISIONS.md). The full plan:
[WORK_PLAN.md](WORK_PLAN.md). How to work in the repository: [CONTRIBUTING.md](CONTRIBUTING.md).

## Versions

| | |
|---|---|
| Released | **v1.0.2** on `main` (tag at `bda59ad`); later merges on `main`: the mobile plan, the Phase 11 Layer 1, 2 and 3 design notes, the local-CI smoke-port fix, the hand-over docs, the fixes from the first hosted CI run |
| In progress | **v1.1.0** (Phase 10, promotions and club prices from the chains' price-transparency files), branch `feature/10-transparency-promos`, in its 3-day unattended run on machine A (run 2: 2026-12-08, 09, 10) |
| Next | v1.2.0 (Phase 11, fast source-independent comparison, three layers), v1.3.0 (Phase 12, Expo app) |

## Branches

| Branch | Base | HEAD | Purpose | State | Next action |
|---|---|---|---|---|---|
| `main` | — | merge of `docs/phase10-run2` | always runnable | hosted CI on GitHub | — |
| `feature/10-transparency-promos` | v1.0.0 line | the run-2 notes commit | Phase 10 (v1.1.0) | code done; 3-day run 2 on machine A, day 1 (2026-12-08) passed | day-2 (12-09) and day-3 (12-10) checks, then finish Phase 10 (below) — machine A only |
| `spike/11-transparency-prices` | feature/10 | `effd5ac` | PriceFull evaluation (partial go) | done | after v1.1.0: cherry-pick the eval doc (plus the run-2 rows) into `feature/11-layer1`, delete the branch |
| `feature/11-layer1` | `0af6847` | `67f3bfe` | Phase 11 Layer 1 prep: Drizzle schema, price record, fitness checks (25 tests) | prep verified, not merged | machine B: continue Layer 1 on the branch (adapters, incremental ingestion, per-store overwrite; design note §3–§5) with its tests; merge only after v1.1.0 (rebase onto `main` first); stop before `PRICE_FILES_MODE=on` / C6 |
| `feature/12-mobile-expo` | `main` at the `docs/phase10-run2` merge (rebased 2026-12-08) | this STATUS commit | Phase 12: `@grocery/client`; `@grocery/mobile` on Expo SDK 58 with the screens, the results map, swipe to delete and chain colours (D-34, D-35, D-36), the map behind a `MapProvider` with OpenStreetMap as the default and Google Maps when keyed (D-49) | verified 2026-12-08 on machine B (not A): mobile typecheck (now including `app.config.ts`), 69 mobile tests (45 + 24 for the map layer), Metro bundles for iOS and Android, `expo config` with and without a test key (the key absent from the public and prebuild config), local CI lint / typecheck / test green (client 16, mobile 69, API 465 + 9 skipped), hygiene ok; **not** run on a phone yet, `expo prebuild` with a real key not run | UI tests (Maestro or Detox) need a phone or an emulator; the phone run waits on the owner; no merge before v1.1.0 |

Worktrees are per machine and not in git: recreate them on the new machine with `git worktree add ../gc-<name> <branch>` as needed.
Every branch and tag is on GitHub (`origin` = `https://github.com/ShlomiGanon/grocery-compare`, private, default branch
`main`); push a branch before switching machines.

## Machines

| Machine | Role | Keeps |
|---|---|---|
| **A** (the original machine, 6 GB RAM) | **only** the Phase 10 3-day run, its day checks and the Phase 10 finish (D-37): no Phase 11 or 12 work, no tests or builds while the run is on | the real API on port 4010 for the 3-day run (`PRICE_PROVIDER=priceil`, `REFRESH_ENABLED=false`, `STORE_SYNC_ENABLED=false`); its real database with the run's data, which exists **only there** and is not transferred |
| **B** (the new machine) | everything else | a clone of the GitHub repository, set up from [SETUP.md](SETUP.md); starts in demo mode |

Machine B never had the real data. When it needs real mode it syncs stores and prices itself from PriceIL and the chains' files;
on the free PriceIL plan (20 requests a minute) the first store sync and geocoding take hours and areas warm one by one
([RUNBOOK.md](RUNBOOK.md), "First start with real prices").

## The Phase 10 3-day run (machine A)

**Run 1 (2026-12-06) ended after day 1.** Day 1 passed (Shufersal 24/24 branches, Rami Levy 11/11, Carrefour 14/15 with one
network error). The API had been started as a background child of an agent session and stopped with it: its log ends at
17:57 Israel time on 2026-12-06 with no error or crash line, Windows recorded no crash, and the machine first slept at 19:01.
Day 2 never ran. On 2026-12-08 the owner approved a restart (D-38).

**Run 2: 2026-12-08, 09 and 10** (started 2026-12-08 12:30 Israel time, detached from any session; [RUNBOOK.md](RUNBOOK.md#the-phase-10-3-day-run-machine-a)).

| Day | Date | Result |
|---|---|---|
| 1 | 2026-12-08 | **passed**: `lastRunDay` 2026-12-08; Shufersal 24/24, Rami Levy 11/11, Carrefour 15/15, Victory 5/5 (its first run), no failed branch; 22,996 / 18,850 / 23,388 / 14,674 promotions kept |
| 2 | 2026-12-09 | checked on the owner's first message after 06:30 Israel time |
| 3 | 2026-12-10 | checked the same way; then finish Phase 10 |

Each check is read-only: `GET :4010/v1/health` and `/v1/status`, `promotions.lastRunDay` equals that day and every chain's
`lastRun.ok` is true ([RUNBOOK.md](RUNBOOK.md), "Day-N check"). Machine A sleeps at night; the job catches up within about
10 minutes of waking, but a day the machine stays asleep is a missed day, so keep it awake and on power during the day.

After day 3 passes, on machine A: impact rows for days 1–3 of run 2, CHANGELOG 1.1.0, test suites (only after stopping the
:4010 API, or with enough free memory), hygiene, merge `--no-ff`, tag `v1.1.0`, push; then rebase `feature/11-layer1`,
cherry-pick the spike doc, delete `spike/11-transparency-prices`.

## Queue (in order)

1. Machine B: Phase 12 on `feature/12-mobile-expo` — the screens are built (2026-12-07); the results map, swipe to delete and
   chain colours added (2026-12-08, `apps/mobile/README.md` on the branch); the map moved behind an abstract `MapProvider` with
   OpenStreetMap (default, no key) and Google Maps (when keyed) providers (2026-12-08, D-49, the "Map providers" section of the
   mobile README). Left: UI tests (Maestro or Detox, need a phone or an
   emulator); the phone run waits on the owner; no tag until v1.3.0's criteria are met ([MOBILE_PLAN.md](MOBILE_PLAN.md)).
2. Machine B: Phase 11 groundwork on branches, with tests, nothing merged into `main` before v1.1.0: Layer 1 on
   `feature/11-layer1` (chain adapters, incremental ingestion by file hash, per-store overwrite with orphan cleanup), then
   Layer 2 and Layer 3 groundwork on their own branches, each per its design note.
3. Machine A: Phase 10 run 2, days 2–3 (2026-12-09, 2026-12-10) and the finish (above).
4. After v1.1.0: merge Phase 11 Layer 1 → 2 → 3 in order, each stopping before `PRICE_FILES_MODE=on` and the agreement check (C6).

## Owner checks

| Check | Date | State | Follow-ups |
|---|---|---|---|
| Website (`apps/web`) | 2026-12-08 | **completed** (passed) | [WEB_IMPROVEMENTS.md](WEB_IMPROVEMENTS.md) |
| Mobile app (`apps/mobile`) | 2026-12-08 | **completed** (passed) | [MOBILE_IMPROVEMENTS.md](MOBILE_IMPROVEMENTS.md) |

Fixes and improvements are logged in those two files only as the owner names them.

## Waiting on the owner

- Machine A awake and on power on 2026-12-09 and 2026-12-10, and a message to the agent there after 06:30 Israel time each day
  (the day checks run on the owner's first message).
- Phase 12: a run of the app on the owner's iPhone and Android phone in Expo Go (RTL, VoiceOver / TalkBack, 200 % text, the
  location prompt, swipe to delete (a line swiped left to right in RTL), the map's OpenStreetMap tiles, pins and notice).
- Phase 12, when wanted (not blocking: OpenStreetMap is the default): Google Maps keys for Android and iOS from the owner's Google
  Cloud account, restricted to the app ids, set as `GOOGLE_MAPS_ANDROID_API_KEY` / `GOOGLE_MAPS_IOS_API_KEY` with
  `MAP_PROVIDER=google` at build time (never committed); and, before a store release, a tile provider for `MAP_OSM_TILE_URL`
  if OpenStreetMap stays the map (tile.openstreetmap.org is for light use only) (D-49).
- The agreement check C6 (`pnpm prices:agreement`, about 5 PriceIL requests per chain) and any chain switch to `PRICE_FILES_MODE=on`.
- The manual NVDA pass (checklist in [ACCESSIBILITY.md](ACCESSIBILITY.md)).
- Apple / Google developer accounts and store submissions (Phase 12, later); chain logos (legal, [BRAND_ASSETS.md](BRAND_ASSETS.md)).
- Optional: the GitHub noreply address as git email before the repository is ever made public.

## Memory (RAM) needs

Measured or estimated on machine A (6 GB). Run one heavy job at a time and check free memory first; never disable the memory-pressure
guard.

| Job | Peak | Free memory needed |
|---|---|---|
| `bash scripts/ci-local.sh` (all jobs) / e2e (Next dev + demo API + Chromium) | 2–2.5 GB | 3 GB |
| `pnpm test` | 1–1.5 GB | 2 GB |
| `pnpm build` | 1.3–1.8 GB | 2 GB |
| lint / typecheck | under 1 GB | 1.5 GB |
| Expo install / Metro | 0.6–1 GB / 1–1.8 GB | 2.5 GB; no Android emulator on a 6 GB machine (use Expo Go on a phone) |

## Known issues

- Machine B (2026-12-06): `winget install` hangs there (restricted network) and the account has no elevation. Node.js 26.14.0 LTS,
  pnpm 12.18.0 and gitleaks 8.30.1 were installed per-user, and `scripts/setup-windows.bat` now does the same by itself: winget with
  a hard timeout, per-user routes when winget is unusable or the run is not elevated, each item's route in the test list
  ([SETUP.md](SETUP.md#restricted-networks-and-non-admin-accounts), D-33). Node.js 25 and newer ship no corepack, so pnpm comes
  from npm.
- Fixed 2026-12-06: the chain-registry checks over `apps/api/data/grocery.db` failed on every machine set up by
  `scripts/setup-windows.bat`, because the script puts the demo database (55 stores of 6 chains) at that path. They now run only on a
  database that went through a real store sync (a `stores_synced_at` marker) and are skipped on the demo database.
- The compare-shape budget test that failed once under load was a real race, fixed on 2026-12-06: a timer can fire a fraction of
  a millisecond before the clock reaches the deadline, so the comparison could think budget remained and price stores after it ran
  out. A timed-out race now marks the budget spent, and the nationwide-compare wait is a capped race on the same budget.
- PriceIL's store list (`GET /stores`) answered 500 on 2026-12-06, so the real-data measurement of v1.0.0 is still open (BACKLOG).
- Carrefour branch 470 failed once with a network error on day 1; a failed chain is retried after an hour.

## Plan at a glance

| Phase | Tag | State | Plan section |
|---|---|---|---|
| 0–9 | v0.0.0 – v1.0.2 | done | [WORK_PLAN.md](WORK_PLAN.md#phase-0--git-repository-gitignore-readme-branch-main-tag-v000) |
| 10 Promotions from transparency files | v1.1.0 | 3-day run 2 (2026-12-08 – 10) | [Phase 10](WORK_PLAN.md#phase-10--club-and-promotion-prices-from-the-price-transparency-files-branch-feature10-transparency-promos-tag-v110) |
| 11 Fast, source-independent comparison | v1.2.0 | Layer 1 prep; Layer 2 and 3 design notes merged | [Revision 4](WORK_PLAN.md#revision-4-2026-12-06--phase-11-redefined-phase-12-added), [Layer 1](PHASE11_LAYER1_DESIGN.md) |
| 12 Expo app | v1.3.0 | screens built on the branch; phone run open | [Revision 4](WORK_PLAN.md#revision-4-2026-12-06--phase-11-redefined-phase-12-added), [MOBILE_PLAN.md](MOBILE_PLAN.md) |
| Repository rules, GitHub, two machines | — | this hand-over | [Revision 5](WORK_PLAN.md#revision-5-2026-12-06--repository-rules-github-two-machines) |
