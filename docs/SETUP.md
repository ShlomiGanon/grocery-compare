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
| 3 | Node.js LTS with npm (20 or newer) | required | elevated and winget answering: `winget install OpenJS.NodeJS.LTS`; otherwise, or when winget fails or times out, the portable LTS zip from nodejs.org (SHA256 checked against `SHASUMS256.txt`) into `%LOCALAPPDATA%\nodejs`, added to the user PATH |
| 4 | pnpm at the version pinned in `package.json` | required | `corepack enable`, else `npm install -g pnpm@<pin>` (Node.js 25 and newer ship no corepack, so npm) |
| 5 | gitleaks | required | elevated and winget answering: `winget install Gitleaks.Gitleaks`; otherwise, or when winget fails or times out, the pinned v8.30.1 zip (sha256 checked) into `%LOCALAPPDATA%\gitleaks`, added to the user PATH |
| 6 | `.env` | required | copied from `.env.example` only if absent, never overwritten; lists the keys left empty (demo mode needs none) |
| 7 | Project packages | required | `pnpm install --frozen-lockfile` |
| 8 | better-sqlite3 native binary loads | required | `pnpm --filter @grocery/api rebuild better-sqlite3`; if that fails, optional item 12 |
| 9 | Playwright Chromium for the e2e tests | required | `pnpm --filter @grocery/e2e exec playwright install chromium` |
| 10 | Commit hooks and the secret scan | required | `bash scripts/install-hooks.sh`; passes when `core.hooksPath` is `scripts/git-hooks` and `bash scripts/hygiene.sh --files README.md` passes |
| 11 | Demo database (path from `.env`) | required | `pnpm db:setup` with `PRICE_PROVIDER=mock`; a database with real data, or a `.env` set to real prices, passes as "left alone" |
| 12 | Visual Studio C++ build tools + Windows 11 SDK | optional | only for item 8 when no prebuilt binary exists; winget, all users, needs an administrator |
| 13 | Docker Desktop | optional | only for the docker CI job and `docker compose`; winget, all users, needs an administrator |

Before the list, the banner shows the **account** (elevated administrator, a member of Administrators without elevation, or a
standard user), whether **winget** answers, and the **route** the installing items will take. Every line of the test list shows its
route: `already present`, `winget`, `portable` (the per-user download), `npm` / `corepack`, `script`, `by hand`, or `plan: …`
before an item is acted on. See [Restricted networks and non-admin accounts](#restricted-networks-and-non-admin-accounts).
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
skips the list and the branch step; `--dry-run` prints every check and the action it would take, and executes nothing (it does
ask `winget --version`, with the same short timeout, to show the route); `--no-winget` never calls winget. The exit code is 1 when a
required item fails.

## Restricted networks and non-admin accounts

On some machines `winget install` never ends: the download CDN is blocked while the catalog still answers, or the installer waits
for an elevation (UAC) prompt that never appears because the account has no administrator rights. The script handles both itself:

- **Account check.** From the SIDs in `whoami /groups` (they do not depend on the Windows language): an elevated run, a member of
  Administrators whose run is not elevated (UAC), or a standard user. Only an elevated run counts as having administrator rights.
- **winget check.** `winget --version` must answer within 20 seconds; otherwise winget is not used in that run.
- **A hard timeout on every winget call:** `GCMP_WINGET_TIMEOUT` seconds (default 600; four times that for the 2–3 GB optional items
  12 and 13). On timeout winget is killed together with every process it started (`taskkill /T`), the item falls back where it can,
  and winget is not called again in that run.
- **Per-user routes, chosen automatically** for Node.js and gitleaks when winget is missing, does not answer, times out or fails,
  or when the run is not elevated. They need neither an administrator nor winget:
  - Node.js: the current LTS from `https://nodejs.org/dist/index.json`, the portable `node-vX-win-x64.zip`, its SHA256 checked against
    that release's `SHASUMS256.txt`, unpacked into `%LOCALAPPDATA%\nodejs`, which is added to the **user** PATH (never the machine
    PATH);
  - gitleaks: the pinned `gitleaks_8.30.1_windows_x64.zip` from the GitHub release, checked against the pinned sha256 and the
    release's checksums file, unpacked into `%LOCALAPPDATA%\gitleaks`, added to the user PATH;
  - pnpm then comes from the portable Node.js's own npm (`npm install -g pnpm@<pin>`, which lands in `%LOCALAPPDATA%\nodejs`), since
    Node.js 25 and newer ship no corepack.

  Downloads go to a new folder under `%TEMP%` that is deleted afterwards; nothing is unpacked when a checksum does not match. The
  code is in `scripts/setup-direct.ps1`.
- **All-users items.** Visual Studio Build Tools (12) and Docker Desktop (13) have no per-user route: for a standard user they are
  not attempted and the summary says to ask an administrator. For a member of Administrators without elevation they still go through
  winget, with the timeout, since Windows can show its prompt there.
- Everything else (packages, the better-sqlite3 binary, Playwright Chromium, hooks, the demo database) never needed an administrator
  or winget.

To force the per-user routes on any machine: `scripts\setup-windows.bat --no-winget`. A machine-wide Node.js already on the machine
PATH stays first in new terminals; the per-user one is used where there is none. When a site itself is unreachable (`nodejs.org`,
`github.com`, `registry.npmjs.org`, `cdn.playwright.dev`), the item fails with the URL in its message.

**How the routes were tested:** a `winget.cmd` stub first on PATH that only sleeps (`ping -n 3600 127.0.0.1`) makes the probe time
out, so `--dry-run` shows the per-user plan, and an `--auto` run with no Node.js, pnpm or gitleaks on PATH installs all three per-user.
With `GCMP_STUB_VERSION_OK=1` the stub answers `--version` but hangs on `install`, which exercises the install timeout and the kill.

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

If the script cannot run at all (another OS, or a machine whose policy blocks PowerShell scripts), the same steps by hand:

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
