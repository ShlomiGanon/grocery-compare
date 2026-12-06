# Status — read this first

Last updated: 2026-12-06, after merging `fix/setup-restricted-network`.

This file is the hand-over point between machines and sessions. Agents: start at [../AGENTS.md](../AGENTS.md). Every merge into `main` updates it in the same branch (the
hygiene check warns when a branch does not touch it). Decisions and their reasons: [DECISIONS.md](DECISIONS.md). The full plan:
[WORK_PLAN.md](WORK_PLAN.md). How to work in the repository: [CONTRIBUTING.md](CONTRIBUTING.md).

## Versions

| | |
|---|---|
| Released | **v1.0.2** on `main` (tag at `bda59ad`); later merges on `main`: the mobile plan, the Phase 11 Layer 1 design note, the local-CI smoke-port fix, the hand-over docs, the fixes from the first hosted CI run |
| In progress | **v1.1.0** (Phase 10, promotions and club prices from the chains' price-transparency files), branch `feature/10-transparency-promos`, waiting for its 3-day unattended run |
| Next | v1.2.0 (Phase 11, fast source-independent comparison, three layers), v1.3.0 (Phase 12, Expo app) |

## Branches

| Branch | Base | HEAD | Purpose | State | Next action |
|---|---|---|---|---|---|
| `main` | — | merge of `fix/setup-restricted-network` | always runnable | hosted CI on GitHub | — |
| `feature/10-transparency-promos` | v1.0.0 line | `759b1d6` | Phase 10 (v1.1.0) | code done; 3-day run on machine A, day 1 passed | day-2 and day-3 checks, then finish Phase 10 (below) — machine A only |
| `spike/11-transparency-prices` | feature/10 | `effd5ac` | PriceFull evaluation (partial go) | done | after v1.1.0: cherry-pick the eval doc (plus the day-2/3 rows) into `feature/11-layer1`, delete the branch |
| `feature/11-layer1` | `0af6847` | `67f3bfe` | Phase 11 Layer 1 prep: Drizzle schema, price record, fitness checks (25 tests) | prep verified, not merged | after v1.1.0: rebase onto `main`, implement Layer 1 per its design note, stop before `PRICE_FILES_MODE=on` / C6 |
| `design/11-layer2` | `3d105b8` | `662a12c` | Layer 2 design note (mapping and indexing) | written; its local CI run was stopped for memory | run lint + typecheck + test, merge `--no-ff` |
| `design/11-layer3` | old Layer 2 commit | `8e04877` | Layer 3 design note (fast engine) | written | after Layer 2 merges: rebase onto `main`, check, merge |
| `feature/12-mobile-expo` | `3d105b8` | `f7c687f` | Phase 12: shared client package `@grocery/client` | **not yet installed, typechecked or tested** | `pnpm install`, typecheck, `pnpm --filter @grocery/client test`, web e2e; then the Expo scaffold |

Worktrees are per machine and not in git: recreate them on the new machine with `git worktree add ../gc-<name> <branch>` as needed.
Every branch and tag is on GitHub (`origin` = `https://github.com/ShlomiGanon/grocery-compare`, private, default branch
`main`); push a branch before switching machines.

## Machines

| Machine | Role | Keeps |
|---|---|---|
| **A** (the original machine, 6 GB RAM) | only the Phase 10 finish | the real API on port 4010 for the 3-day run (`PRICE_PROVIDER=priceil`, `REFRESH_ENABLED=false`, `STORE_SYNC_ENABLED=false`); its real database with the run's data, which exists **only there** and is not transferred |
| **B** (the new machine) | everything else | a clone of the GitHub repository, set up from [SETUP.md](SETUP.md); starts in demo mode |

Machine B never had the real data. When it needs real mode it syncs stores and prices itself from PriceIL and the chains' files;
on the free PriceIL plan (20 requests a minute) the first store sync and geocoding take hours and areas warm one by one
([RUNBOOK.md](RUNBOOK.md), "First start with real prices").

## The Phase 10 3-day run (machine A)

- Day 1 (2026-12-06): passed. Shufersal 24/24 branches, Rami Levy 11/11, Carrefour 14/15 (one network error); PriceIL limiter
  untouched. Victory was enabled the same day, so its first run is 2026-12-07.
- Day 2 (2026-12-07) and day 3 (2026-12-08): each checked on the owner's first message after 06:30 Israel time — read-only
  `GET :4010/v1/health` and `/v1/status`, `promotions.lastRunDay` equals that day and every chain's `lastRun.ok` is true
  ([RUNBOOK.md](RUNBOOK.md), "Day-N check").
- After day 3 passes, on machine A: impact rows for days 2–3, CHANGELOG 1.1.0, test suites, hygiene, merge `--no-ff`, tag
  `v1.1.0`, push; then rebase `feature/11-layer1`, cherry-pick the spike doc, delete `spike/11-transparency-prices`.

## Queue (in order)

1. Machine B: merge `design/11-layer2`, then rebase and merge `design/11-layer3`.
2. Machine B: Phase 12 on `feature/12-mobile-expo` — verify `@grocery/client`, then the Expo SDK 58 scaffold (three tabs השוואה / סל /
   חשבון, location and clubs as sheets, the 0-tap and 1-tap journeys, RTL, [DESIGN_BRIEF.md](DESIGN_BRIEF.md)); no tag until v1.3.0's
   criteria are met ([MOBILE_PLAN.md](MOBILE_PLAN.md)).
3. Machine A: Phase 10 days 2–3 and the finish (above).
4. After v1.1.0: Phase 11 Layer 1 → 2 → 3, each stopping before `PRICE_FILES_MODE=on` and the agreement check (C6).

## Waiting on the owner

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
| 10 Promotions from transparency files | v1.1.0 | 3-day run | [Phase 10](WORK_PLAN.md#phase-10--club-and-promotion-prices-from-the-price-transparency-files-branch-feature10-transparency-promos-tag-v110) |
| 11 Fast, source-independent comparison | v1.2.0 | Layer 1 prep, Layer 2/3 notes | [Revision 4](WORK_PLAN.md#revision-4-2026-12-06--phase-11-redefined-phase-12-added), [Layer 1](PHASE11_LAYER1_DESIGN.md) |
| 12 Expo app | v1.3.0 | client package started | [Revision 4](WORK_PLAN.md#revision-4-2026-12-06--phase-11-redefined-phase-12-added), [MOBILE_PLAN.md](MOBILE_PLAN.md) |
| Repository rules, GitHub, two machines | — | this hand-over | [Revision 5](WORK_PLAN.md#revision-5-2026-12-06--repository-rules-github-two-machines) |
