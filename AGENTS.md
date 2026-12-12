# AGENTS.md — entry point for coding agents

Everything an agent needs to work on this repository is in tracked Markdown. A fresh agent on any machine works from a clone
alone: no copied folders, no migration kit. The local `.claude/` folder only holds machine settings and session data and is never
tracked. One-time agent setup on a new machine: [docs/AGENT_SETUP.md](docs/AGENT_SETUP.md).

## Read first, in this order

1. [docs/STATUS.md](docs/STATUS.md): versions, branches, machines, the queue, what waits on the owner, known issues.
2. [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md): branches, commits, merging, the sensitive-data rule and its checks.
3. [docs/WORK_PLAN.md](docs/WORK_PLAN.md): the plan; Revisions 4 and 5 at the end override older text.
4. As needed: [docs/DECISIONS.md](docs/DECISIONS.md) (why things are the way they are), [docs/RUNBOOK.md](docs/RUNBOOK.md) (running
   and checking the app), the design note of the layer you work on, [docs/GLOSSARY.md](docs/GLOSSARY.md).

## Working rules (short form)

- One branch per unit of work, from the latest `main` (`feature/`, `fix/`, `design/`, `docs/`, `spike/`); rebase onto `main` if
  it moved.
- One logical change per commit; Conventional Commits in English (`feat(api): …`, `fix(web): …`, `docs: …`).
- Commits carry the owner's configured git identity. Never `--author`. **No `Co-Authored-By:` and no "Generated with" lines**
  (the `commit-msg` hook rejects them). Naming the tools used is fine.
- **Add files by name. Never `git add .` or `git add -A`.**
- Before every merge: README, CHANGELOG (for a release) and [docs/STATUS.md](docs/STATUS.md) updated in the same branch; local CI
  green (`bash scripts/ci-local.sh`, or `lint typecheck test` for documentation-only branches); `bash scripts/hygiene.sh <branch>`
  with no FAIL.
- Merge with `git merge --no-ff <branch>`, delete the branch, **push `main` after every merge**. Tags only where the plan assigns
  one (`git tag -a vX.Y.Z -m "Phase N: …"`), then `git push origin <tag>`.
- pnpm only; LF line endings (`.bat` / `.cmd` are CRLF on disk).
- Demo or test APIs only on `DATABASE_PATH=:memory:`; never a real database.
- **Nothing from the sensitive-data list is ever committed:** `.env` files or copies, API keys and tokens (PriceIL, geocoding,
  JWT), real databases and their backups, logs, session data, users' personal data, private portal credentials
  ([docs/CONTRIBUTING.md](docs/CONTRIBUTING.md#sensitive-data)). The pre-commit hook and the CI `secrets` job enforce it; if a secret
  slips into a commit, do not push, tell the owner.
- Data only from PriceIL's API and the chains' official transparency portals; nothing scraped from the chains' websites.
- For any UI work, load an Apple HIG design skill and follow [docs/DESIGN_BRIEF.md](docs/DESIGN_BRIEF.md): either `apple-design`
  (marketplace `tzzs/apple-design-skill`) or the directory plugin "Mobile App Design (iOS)" (UXKIN; skills `ios-screens`,
  `ios-flows`, `ios-review`). If neither loads, no UI work (D-35).

## Autonomy mode (owner, 2026-12-06)

Work through the queue in [docs/STATUS.md](docs/STATUS.md) without waiting, including merges into `main` and the tags the plan
assigns. Where a decision is open and not reserved for the owner, pick a reasonable, reversible default, write it in
[docs/DECISIONS.md](docs/DECISIONS.md), state it in the report and continue. Never schedule wake-ups or timers.

**Stop only for these (owner only):**

- anything needing the owner's accounts, money, legal judgement or store submissions (GitHub settings, Apple / Google developer
  accounts, chain logos);
- the agreement check C6 (`pnpm prices:agreement`) and switching any chain to `PRICE_FILES_MODE=on`;
- the manual NVDA pass;
- a decision the plan explicitly reserves for the owner that is not already answered in the plan, a design note or DECISIONS.md.

## Machines

| Machine | Does | Must not |
|---|---|---|
| **A** (original, 6 GB RAM) | **only** the Phase 10 3-day run (D-37): the real API on **port 4010** (`PRICE_PROVIDER=priceil`, refresh and store sync off), the day-2 and day-3 checks, finishing Phase 10 | Phase 11 or 12 work, tests or builds while the run is on; touch :4010 beyond read-only `GET /v1/health` and `GET /v1/status`: no restarts (except with the owner's go, D-38), tests, scripts or writes against it or its database; make PriceIL calls |
| **B** (new) | everything else | start a real-data run unless the task needs it ([docs/RUNBOOK.md](docs/RUNBOOK.md#first-start-with-real-prices)) |

**Phase 10 checks on machine A (run 2, D-38):** day 1 (2026-12-08) passed. On the owner's first message after 06:30 Israel time
on 2026-12-09 and on 2026-12-10, first `GET :4010/v1/health`. Then, if the run happened, run that day's check without asking
([docs/RUNBOOK.md](docs/RUNBOOK.md#day-n-check)): `promotions.lastRunDay` is today, every chain's `lastRun.ok` (Victory
included), `newestFileAt` from today. If the API does not answer, read its log and the database's last run and tell the owner;
restart only with their go. After day 3 passes, finish Phase 10 without asking:
1. impact rows for days 1–3 of run 2, CHANGELOG 1.1.0, hygiene; the test suites once there is enough free memory (stop the
   :4010 API first if needed: the run is over);
2. merge `--no-ff`, tag `v1.1.0`, push;
3. merge `main` into `feature/11-layer1` (D-40), cherry-pick the spike doc (`effd5ac` plus the run-2 rows), delete `spike/11-transparency-prices`.

**Phase 11 guard:** no Phase 11 database code is merged before v1.1.0. Groundwork (code and tests on the layer branches) goes on
on machine B meanwhile (owner, 2026-12-08). Layers 1 → 2 → 3 are merged in order, each stopping before C6 and
`PRICE_FILES_MODE=on`. Phase 12 (Expo) runs in parallel; it does not depend on the database.

## Memory (RAM)

- One heavy process at a time (e2e, the full local CI, `pnpm build`, the Expo install or Metro). Check free memory first; the needs
  per job are in [docs/STATUS.md](docs/STATUS.md#memory-ram-needs). e2e needs about 3 GB free.
- Never disable the memory-pressure guard. No Android emulator on a 6 GB machine; use Expo Go on a phone.
- If memory becomes critical: stop at a clean point, commit the work on its branch, push it, write the state into
  [docs/STATUS.md](docs/STATUS.md) (on that branch), and tell the owner. Do not stay blocked.

## Resuming a session

1. `git checkout main && git pull`, then `git fetch --all` for the other branches.
2. Read [docs/STATUS.md](docs/STATUS.md); check that the setup works (hooks on: `git config core.hooksPath` prints
   `scripts/git-hooks`; `gitleaks version`; `pnpm install` done).
3. Continue the queue from the first open item. Push every branch you leave unfinished, so the other machine can continue it.
4. Push `main` after every merge, and confirm the GitHub Actions run on `main` is green.

## Reporting

After each merged unit, report to the owner:
- what was merged (branch, commits, merge commit), and the tag if any;
- the checks that ran, with their results (local CI jobs, hygiene, the hosted Actions run);
- any default chosen (and its DECISIONS.md entry), anything skipped and why, anything that failed, with the output;
- one line on what waits on the owner.

Say plainly when something failed or was not verified.
