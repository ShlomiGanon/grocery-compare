# Setting up a new machine

The repository is the whole hand-over: a new machine is built from a clone alone, with no copied database and no files from the
old machine except `.env` values typed in by hand. Windows is the tested platform (the project grew up on Windows 11); macOS and
Linux work with the same commands minus the `.bat` files.

## 1. Requirements

| Tool | Version | Why |
|---|---|---|
| Git for Windows | any recent | git, and **Git Bash**, which runs the hooks and the `scripts/*.sh` files |
| Node.js | 20 or newer | API, web, tests |
| pnpm | 9 or newer (the repository pins 12.18.0 in `package.json`; `corepack enable` picks it up) | the only package manager used here |
| gitleaks | 8.30 or newer, on `PATH` | the secret scan in the pre-commit hook and in `scripts/hygiene.sh` ([CONTRIBUTING.md](CONTRIBUTING.md#sensitive-data)) |
| Free memory | about 3 GB for the end-to-end tests | [STATUS.md](STATUS.md#memory-ram-needs) |

Optional: Docker (the Redis tests and the docker CI job), a phone with Expo Go (Phase 12; no emulator needed).

## 2. Clone and set up

```bat
git clone https://github.com/ShlomiGanon/grocery-compare.git grocery-compare
cd grocery-compare
scripts\setup-windows.bat
```

`scripts\setup-windows.bat` checks the tools, runs `pnpm install --frozen-lockfile`, turns on the git hooks
(`git config core.hooksPath scripts/git-hooks`), creates `.env` from `.env.example` when it is missing, creates the demo database
(`pnpm db:setup`), installs Playwright's Chromium for the end-to-end tests and says whether gitleaks is on `PATH`. It changes nothing
that already exists, so it is safe to run again.

On macOS or Linux, the same steps by hand:

```bash
pnpm install --frozen-lockfile
bash scripts/install-hooks.sh
cp .env.example .env
pnpm db:setup
pnpm --filter @grocery/e2e install:browsers
```

Check the git identity before the first commit: `git config user.name` and `git config user.email` must be the owner's
([CONTRIBUTING.md](CONTRIBUTING.md#commits)).

## 3. gitleaks

Download the binary for your system from <https://github.com/gitleaks/gitleaks/releases> (CI pins v8.30.1 and checks its sha256),
put it on `PATH` (or set `GITLEAKS=C:/path/to/gitleaks.exe`), and check with `gitleaks version`. Without it the pre-commit hook
falls back to a basic pattern scan and warns, and `bash scripts/hygiene.sh` fails.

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
