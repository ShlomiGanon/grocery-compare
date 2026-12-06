# Setting up a new machine

The repository is the whole hand-over: a new machine is built from a clone alone, with no copied database and no files from the
old machine except `.env` values typed in by hand. Windows is the tested platform (the project grew up on Windows 11); macOS and
Linux work with the same commands minus the `.bat` files.

## 1. Install Git

Install **Git for Windows** from <https://git-scm.com/download/win> (it brings Git Bash, which runs the hooks and the
`scripts/*.sh` files), then set your identity once:

```bat
git config --global user.name "YOUR NAME"
git config --global user.email "YOUR E-MAIL"
```

Git and the coding agent are the only things you install yourself; the setup script installs or checks everything else.

## 2. Clone and run the setup script

```bat
git clone https://github.com/ShlomiGanon/grocery-compare.git grocery-compare
cd grocery-compare
scripts\setup-windows.bat
```

The script is a **dependency test list**: every item is checked against the real machine, acted on only when the check fails,
and checked again (PASS / FAIL). It keeps no state file, so running it again changes nothing that is already in place.

| # | Item | Kind | When the check fails |
|---|---|---|---|
| 1 | Git | required | only reports: Git is installed by you |
| 2 | Git identity (global name and e-mail; values not shown) | required | only reports: never set by the script |
| 3 | Node.js LTS with npm (20 or newer) | required | `winget install OpenJS.NodeJS.LTS` |
| 4 | pnpm at the version pinned in `package.json` | required | `corepack enable`, else `npm install -g pnpm@<pin>` |
| 5 | gitleaks | required | `winget install Gitleaks.Gitleaks`, else the pinned v8.30.1 zip (sha256 checked) into `%LOCALAPPDATA%\gitleaks`, added to the user PATH |
| 6 | `.env` | required | copied from `.env.example` only if absent, never overwritten; lists the keys left empty (demo mode needs none) |
| 7 | Project packages | required | `pnpm install --frozen-lockfile` |
| 8 | better-sqlite3 native binary loads | required | `pnpm --filter @grocery/api rebuild better-sqlite3`; if that fails, optional item 12 |
| 9 | Playwright Chromium for the e2e tests | required | `pnpm --filter @grocery/e2e exec playwright install chromium` |
| 10 | Commit hooks and the secret scan | required | `bash scripts/install-hooks.sh`; passes when `core.hooksPath` is `scripts/git-hooks` and `bash scripts/hygiene.sh --files README.md` passes |
| 11 | Demo database (path from `.env`) | required | `pnpm db:setup` with `PRICE_PROVIDER=mock`; a database with real data, or a `.env` set to real prices, passes as "left alone" |
| 12 | Visual Studio C++ build tools + Windows 11 SDK | optional | only for item 8 when no prebuilt binary exists |
| 13 | Docker Desktop | optional | only for the docker CI job and `docker compose` |
| 14 | Production build + API smoke check | optional | `pnpm -r build`, then the API on `:memory:` on a free port (never 4010) must answer `/v1/health` |

The order of a run:
1. the start-up test list (nothing installed yet);
2. the branch step: `git fetch --prune`, a numbered list of branches, Enter keeps the current one; a tree with uncommitted changes
   refuses a switch, and the branch is fast-forwarded with `git pull --ff-only`;
3. the automatic run of the chosen branch's own copy of the script: the missing required items in list order, then a choice of
   optional items;
4. the final test list and a **SUMMARY**, ending with "for you to do by hand";
5. a menu: **L** list again, **R** re-run the checks and the required installs, **O** optional items, **S** summary and exit.

The script runs from a copy in `%TEMP%`, so a branch switch cannot change the file being run. `scripts\setup-windows.bat --auto`
skips the list and the branch step; `--dry-run` prints every check and the action it would take, and executes nothing. The exit
code is 1 when a required item fails.

## 3. Follow the summary

The summary lists what is left for you:
- the git identity, if it is missing;
- the `.env` keys left empty, if you need them (section 4);
- the GitHub sign-in that opens on the first push or fetch;
- the coding agent: set it up once per [AGENT_SETUP.md](AGENT_SETUP.md), then start it in the repository folder with
  `claude` and the prompt "Read AGENTS.md and continue."

Free memory: about 3 GB for the end-to-end tests ([STATUS.md](STATUS.md#memory-ram-needs)). Optional: a phone with Expo Go
(Phase 12; no emulator needed).

## 4. `.env`

`.env` is never committed. The copy of `.env.example` runs demo mode with no keys at all. Values to fill in by hand when needed
(never paste them into a file that git tracks, an issue or a chat):

| Setting | When |
|---|---|
| `JWT_SECRET` | any run other than local development: a long random string (`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`) |
| `PRICEIL_API_KEY` | optional; without it the free plan applies (20 requests a minute) |
| `GOOGLE_GEOCODING_KEY` | optional; without it public Nominatim geocodes stores, slowly |
| `PRICE_PROVIDER`, `DATABASE_PATH` | real mode ([RUNBOOK.md](RUNBOOK.md#first-start-with-real-prices)) |

## 5. Start in demo mode

```bat
run.bat
```

The API starts on 4000 and the web app on 3000 (`http://localhost:3000`), with made-up stores, prices, promotions and clubs in a few
cities, and no network. `stop.bat` stops both. By hand: `pnpm dev:api` and `pnpm dev:web` in two terminals.

Check that everything works: `bash scripts/ci-local.sh lint typecheck test` (then `e2e` and `build` when 3 GB are free).

## 6. A coding agent on this machine

Agents start from [AGENTS.md](../AGENTS.md). One-time setup of Claude Code (CLI, local settings, the Apple design plugin, the
first message): [AGENT_SETUP.md](AGENT_SETUP.md).

## Manual setup (fallback)

If the script cannot run (another OS, no winget, a locked-down machine), the same steps by hand:

```bash
# Node.js 20+ from nodejs.org, then pnpm at the pinned version:
corepack enable            # or: npm install -g pnpm@12.18.0
# gitleaks 8.30+ from https://github.com/gitleaks/gitleaks/releases, on PATH (or GITLEAKS=/path/to/gitleaks)
pnpm install --frozen-lockfile
bash scripts/install-hooks.sh
cp .env.example .env
pnpm db:setup
pnpm --filter @grocery/e2e exec playwright install chromium
bash scripts/hygiene.sh --files README.md   # proves the hook's secret scan works
```

Without gitleaks the pre-commit hook falls back to a basic pattern scan and warns, and `bash scripts/hygiene.sh` fails.

## What is not in the repository

| Item | Where it comes from |
|---|---|
| `.env` | `.env.example`, plus the values above typed by hand |
| The real database (`apps/api/data/grocery.db`) and its backups | never transferred: they hold user accounts. A new machine starts in demo mode and builds its own real data |
| The Phase 10 3-day-run data | exists only on the original machine (machine A in [STATUS.md](STATUS.md#machines)) |
| Logs | written by each machine under `logs/` |
| The agent's `.claude/` folder | never tracked and not copied: each machine creates its own ([AGENT_SETUP.md](AGENT_SETUP.md)); instructions are in [AGENTS.md](../AGENTS.md) |
| Worktrees | per machine: `git worktree add ../gc-<name> <branch>` |

## Real mode syncs itself, slowly

Switching to real prices on a new machine starts from an empty real database: the API fetches about 2,000 branches from PriceIL,
geocodes their addresses (Nominatim allows about 1 request a second) and then warms prices area by area within the free plan's
20 requests a minute. Expect **hours** before the first areas compare quickly, and longer for a full store sync. The chains'
promotion files arrive on the next daily run after 06:30 Israel time. Steps: [RUNBOOK.md](RUNBOOK.md#first-start-with-real-prices).

## Phase 12 (Expo) note

The mobile app is tested on a real phone with **Expo Go** over the local network (`pnpm --filter @grocery/mobile start` once the
scaffold exists). An Android emulator needs more memory than a 6 GB machine has free; an iPhone simulator needs a Mac.
