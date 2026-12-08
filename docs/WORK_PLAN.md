# Work Plan — Grocery Price Comparison App (Web + API)

Date: 2026-12-01
Basis: `SYSTEM_DISCOVERY_REPORT.md` (Top 15 observations). Key facts from it: a real-data comparison takes ~12 s median and 25–60 s uncached, caused by the data provider's 20 requests/minute limit plus sequential batches; ranking itself is < 10 ms; loyalty clubs and promotions exist only in demo mode; first result takes ~9 taps over 3 screens; changing clubs/radius does not refresh results; preferences are never read back from the server; several accessibility issues (touch targets, missing labels, map focus order, English error messages).

The plan has 12 phases (0–11). Phases 10–11 were added on 2026-12-01 after Phase 3 showed that PriceIL carries no club or promotion data. Phase 0 is mandatory before anything else. Each later phase is one feature branch, merged into `main` only when its acceptance criteria pass and `README.md` is updated.

Revision 2 (2026-12-01): updated after the agent's code review. Facts established by that review: the repo is a pnpm monorepo (`apps/api`, `apps/web`, `apps/e2e`, `packages/shared`), `.gitignore`, `.env.example`, `README.md`, `docs/TECHNICAL.md` and `.github/workflows/ci.yml` already exist; the API already returns `{ error: { code, message } }`; `GET/PUT /me/preferences` already exist; the DB already stores a chain id and chain name per store (37 chains); the data source (PriceIL) prices a whole basket per store via `/basket/total` and, on the free plan, allows 20 requests/minute; PriceIL returns no promotions or club prices.

## Decisions taken (owner: ShlomiGanon, 2026-12-01)

1. **PriceIL plan:** stay on the free plan (20 req/min). Phase 2 is designed around this limit; the rate limit stays a config value so a paid key can be dropped in later.
2. **Partial baskets (Phase 4):** show stores that carry only part of the basket, clearly marked. Stores with the whole basket are always ranked above partial ones in every ranking mode; partial stores show "N of M items unavailable" and their total is labelled as partial.
3. **Loyalty clubs (Phase 3):** no estimated discount rules. If the data source has no club prices for a chain, the UI says so plainly ("אין נתוני מועדון לרשת זו") and the toggle is hidden or disabled.
4. **GitHub:** stay local-only for now. Phase 9 prepares the repo for a remote; pushing and running hosted CI happens when a remote is created (tracked in `docs/BACKLOG.md`).
5. **Club prices (added after Phase 3):** PriceIL has no club/promotion data for any chain. Club prices will come from the chains' price-transparency files (Phase 10), **for club and promotion prices only**, starting with the four largest chains (Shufersal, Rami Levy, Carrefour, Victory). Phase 10 runs **after Phase 9** (v1.1.0). A full replacement of PriceIL by those files is Phase 11, conditional on an evaluation spike and an explicit go/no-go from the owner.

---

## Working rules (apply to every phase)

### Branching
- `main` is always runnable. Never commit directly to `main` after Phase 0.
- Each phase is a branch named `feature/<phase-number>-<slug>` (e.g. `feature/02-price-cache`), created from the latest `main` after the previous phase was merged.
- Merge with `git merge --no-ff feature/...` so the phase stays visible in history. Delete the branch after merging.
- A fix discovered after a merge goes on `fix/<slug>`, merged the same way.

### Commits
- One commit per logical change. Message format (Conventional Commits, English):
  `feat(api): add request timeout`, `fix(web): refresh results on radius change`, `perf(api): parallelize price batches`, `docs: update README for phase 2`, `test(api): cover ranking tie-break`, `chore: ...`.
- Never commit `.env`, `*.db`, `logs/`, `.next/`, `node_modules/`. Verify with `git status` before every commit.
- Package manager is **pnpm** (`pnpm test`, `pnpm -r build`, …). Never use `npm` scripts in this repo.

### Git authorship (applies to every git operation in every phase)
- All git work is done with **plain `git` commands in the terminal** (`git init`, `git add`, `git commit`, `git merge`, `git tag`, …), never through an IDE integration or any tool that rewrites commit messages or adds trailers.
- Every commit is authored by the repository owner's configured identity. Check once in Phase 0 with `git config user.name` and `git config user.email`; they must match the owner's values. Do not pass `--author`.
- Commit messages contain **only** the Conventional Commits line (plus an optional body). **No `Co-Authored-By:` trailer, no "Generated with", no session links.** (Revision 5: mentioning the tools used is allowed.) Before the first commit, disable the automatic trailer: create or update `.claude/settings.json` in the project (and `~/.claude/settings.json` if the project file is not honoured) with `{ "includeCoAuthoredBy": false }`. The **entire** `.claude/` folder — settings, skills, plugins, instructions, session data, anything else inside it — plus `CLAUDE.md` / `CLAUDE.local.md` files and `.mcp.json`, at the repo root or in any subfolder, are ignored by git (rules in the Phase 0 list). If any of them is already tracked when the rule is added, untrack it with `git rm -r --cached <path>` before committing. Acceptance check in every phase: `git ls-files | grep -i claude` returns nothing.
- ~~Nothing committed to the repository names the tool used to write it.~~ Removed in Revision 5 (2026-12-06): docs, the plan and commit messages may mention the tools used. What stays: the owner authors every commit, with no co-author or "generated with" trailers, and the agent configuration files are never tracked.
- **Sensitive data (Revision 5):** the repository is treated as public. Never committed: `.env` files and any copy of them, API keys and tokens (PriceIL, geocoding, JWT secrets), the real database and its backups (they hold user accounts), logs, session data, users' personal data, and portal credentials beyond the public account a chain itself publishes. Enforced by a secret scan in the hygiene checks and in CI, and by a tracked pre-commit hook (docs/CONTRIBUTING.md).
- After every commit, verify with `git log -1 --format='%an <%ae>%n%B'` that the author is the owner and the message carries no trailer, and with `git ls-files | grep -i claude` that no agent file is tracked. If a trailer slipped in, fix it immediately with `git commit --amend` (only on an unmerged branch).

### README
- `README.md` describes the server and the app **as they are on `main` right now**. Every phase updates it in the same branch before merging (sections: Architecture, Running locally, Environment variables, Data source & limits, Performance (measured), Feature status, Accessibility status, Phase log).
- The **Phase log** section gets one line per phase: `| <date> | Phase N | <branch> | <tag> | <one-line summary + key measured numbers> |`.
- A merge without a README update is not allowed.

### Tags
- End of each phase: `git tag -a v0.<phase>.0 -m "Phase <N>: <summary>"` on `main`. Final release: `v1.0.0`.

### Measure before and after
- Phases that touch speed start by running the measurement script from Phase 1 (`apps/e2e/scripts/measure.mjs`) and end by running it again. Both numbers go into the README's Performance section and the Phase log.

### Reporting back
- After each phase the agent reports: `git log --format='%h %an %s' main` (author column included), the diff of README, the acceptance checklist with pass/fail, and any UNKNOWN or blocked item.
- The agent must not change behaviour outside the phase's scope. If a needed change is out of scope, note it in `docs/BACKLOG.md` and continue.

---

## Phase 0 — Git repository, .gitignore, README (branch: `main`, tag `v0.0.0`)

Goal: the current version enters git exactly as it is, with no secrets or generated files, plus a README describing the system today. **No application code changes in this phase.**

### Steps
1. `.gitignore` **already exists** and is broader than the list below (it also ignores `*.tsbuildinfo`, `.pnpm-store/`, `blob-report/`). Keep it; only add the lines that are missing (`.turbo/`, `build/`, `tmp/`, `*.tmp`, `*.db-journal`, `*.db-wal`, `*.db-shm`, and the whole "AI agent configuration" block: `.claude`, `.claude/`, `**/.claude`, `**/.claude/`, `CLAUDE.md`, `CLAUDE.local.md`, `**/CLAUDE.md`, `**/CLAUDE.local.md`, `.mcp.json` — the slash-free forms make `git check-ignore` match the name even before the folder exists). **Required change:** the current rule ignores every folder named `data/`; narrow it to `apps/api/data/` (where the database lives), because Phases 3 and 6 add tracked files under a top-level `data/`. Reference list of what must be ignored:

```gitignore
# dependencies / builds
node_modules/
.next/
dist/
build/
.turbo/
out/

# environment & secrets
.env
.env.*
!.env.example

# data & logs
*.db
*.db-journal
*.db-wal
*.db-shm
*.sqlite
logs/
*.log

# OS / editor
.DS_Store
Thumbs.db
.vscode/
.idea/

# AI agent configuration — the whole folder and every agent file, anywhere in the tree, never enters git
.claude
.claude/
**/.claude
**/.claude/
CLAUDE.md
CLAUDE.local.md
**/CLAUDE.md
**/CLAUDE.local.md
.mcp.json

# temp / test output
tmp/
*.tmp
coverage/
playwright-report/
test-results/
```

2. `.env.example` already exists and lists every variable. Verify it against the code (every `process.env.X` read in `apps/api` and `apps/web` appears there, no real values); fix only what is missing.
3. Create `docs/` and move `SYSTEM_DISCOVERY_REPORT.md` into it. Create an empty `docs/BACKLOG.md`.
4. Rebuild the existing `README.md` (171-line getting-started guide) into the template at the end of this file, **keeping** its install and troubleshooting content. `docs/TECHNICAL.md` stays as the detailed technical reference and is linked from README. Fill it with the **current** state: two servers (web on :3000, API on :4000), SQLite `grocery.db`, external price provider with a 20 req/min limit, the measured timings from the discovery report, feature status (loyalty clubs: demo only), accessibility status (axe result + manual findings), and an empty Phase log with the Phase 0 line.
5. Authorship setup (see Git authorship rule): confirm `git config user.name` / `git config user.email` are the owner's; write `.claude/settings.json` with `{ "includeCoAuthoredBy": false }`; scrub `docs/SYSTEM_DISCOVERY_REPORT.md` **and `to_be_continue.md`** (the temp-folder path on its line 90) of any tool mention or tool-specific path; editing these notes files is not an application-code change. The owner's `user.email` is shown and confirmed before the first commit.
6. Initialize and commit, with plain git commands only:

```bash
git init
git add .gitignore .env.example README.md docs/
git commit -m "chore: add .gitignore, env example, README and discovery report"
git add .
git status                       # confirm .env, *.db, logs/, .next/ are NOT listed
git commit -m "chore: import current application state"
git tag -a v0.0.0 -m "Phase 0: baseline before improvements"
git log --format='%h %an <%ae>%n%B'   # owner as author, no trailers
```

### Acceptance
- `git log --oneline` shows the two commits and the tag.
- `git log --format='%an <%ae>%n%B'` shows the owner as author of both commits and no `Co-Authored-By` or tool mention in any message; `git grep -il "claude\|anthropic\|co-authored" HEAD -- ':!.gitignore'` returns nothing.
- `git check-ignore -v .env apps/api/data/grocery.db logs/api.log apps/web/.next .claude .claude/settings.json CLAUDE.md apps/web/.claude/settings.json` returns every path (use the real paths of the DB and the build folder as they exist in the repo), and `git ls-files | grep -i claude` returns nothing.
- A fresh `git clone` into a temp folder, plus `.env` copied by hand, starts both servers **in demo mode** following only the README instructions (real mode spends minutes downloading the store list on first start, so it is not part of the clone test).
- `git ls-files data apps/api/data` shows no database files, and a test file placed under a top-level `data/` is tracked.

### Agent brief
```
Phase 0 — initialize git for this project. Do NOT change any application code.
Git rules: plain git commands in the terminal only; author = the owner's configured git identity; commit messages are the Conventional Commits line only — no Co-Authored-By trailer, no tool mention anywhere in the repo. Before the first commit write .claude/settings.json with {"includeCoAuthoredBy": false} and make sure the ENTIRE .claude/ folder (and any CLAUDE.md / CLAUDE.local.md / .mcp.json, at any depth) is ignored — nothing from it may ever be tracked; git rm -r --cached if already staged. Verify after each commit with git log --format='%an <%ae>%n%B'.
1. Update the existing .gitignore: add the missing lines (including the full AI-agent block: .claude, .claude/, **/.claude, **/.claude/, CLAUDE.md, CLAUDE.local.md, **/CLAUDE.md, **/CLAUDE.local.md, .mcp.json) and narrow the `data/` rule to `apps/api/data/`. Verify .env.example against the code. Scrub docs/SYSTEM_DISCOVERY_REPORT.md and to_be_continue.md of any tool mention / temp-folder path. Show user.email for confirmation. Do this BEFORE the first commit.
2. Create docs/, move SYSTEM_DISCOVERY_REPORT.md there, add docs/BACKLOG.md with one entry: "Create GitHub remote and run hosted CI (decision: local-only for now)".
3. Rebuild README.md into the WORK_PLAN.md template, keeping install/troubleshooting content and linking docs/TECHNICAL.md; include measured numbers from the discovery report and a Phase log with one line for Phase 0.
4. git init; first commit = .gitignore + .env.example + README + docs; second commit = everything else; verify untracked secrets/data; tag v0.0.0.
5. Verify a fresh clone runs per README in demo mode. Report git log with authors and full messages, git status, git check-ignore output, git ls-files for data/ paths, the (empty) result of git ls-files | grep -i claude, and the (empty) result of git grep -il "claude\|anthropic\|co-authored" HEAD -- ':!.gitignore'.
```

---

## Phase 1 — Safety net: timeouts, partial results, measurement (branch `feature/01-safety-net`, tag `v0.1.0`)

Goal: the app never hangs on an endless spinner, and we have a repeatable way to measure every user action.

### Steps
1. `apps/e2e/scripts/measure.mjs` (it needs Playwright, which lives in `apps/e2e`), built from the benchmark scripts used for the discovery report. Prints p50/p95 for: compare (cached), compare (uncached), location set, club toggle, radius change, basket add/remove, page load of each route. Output as a Markdown table that can be pasted into README. Supports `--demo` and `--real`. In `--real` mode each uncached compare costs ~10 of the 20 allowed requests/minute, so uncached real runs are limited to 3 and the README states that the p95 column is indicative only.
2. API: add a hard timeout per external provider request (e.g. 8 s) and a total budget per compare request (e.g. 15 s). When the budget expires, respond with the stores that have data so far plus `partial: true` and a `pending` list of store ids. The compare response is validated by a strict shared schema on both sides: add the fields in `packages/shared`, bump `RESULT_VERSION`, and update the response-shape tests.
3. Web: add a client-side timeout matching the server budget; on `partial: true` show results immediately with a non-blocking banner ("Some stores are still loading") instead of a spinner.
4. Web: skeleton/loading states for results list and store cards; error state with a Hebrew message and a retry button.
5. API errors: keep the existing `{ error: { code, message } }` wrapper; make every `code` stable and documented (e.g. `PROVIDER_RATE_LIMIT`, `TIMEOUT`, `NO_STORES_IN_RADIUS`). Web: a Hebrew lookup table keyed by `code`, with a generic Hebrew fallback. (Resolves "server errors shown in English".)
6. README: Performance section gets the baseline table from `apps/e2e/scripts/measure.mjs`; Phase log line.

### Acceptance
- A compare with the provider throttled never shows a spinner longer than the budget; partial results render.
- `apps/e2e/scripts/measure.mjs --real` and `--demo` both run and produce a table.
- No English error text reaches the UI.

### Agent brief
```
Phase 1 — safety net. Branch feature/01-safety-net from main.
1. Add apps/e2e/scripts/measure.mjs (p50/p95 per user action, --demo/--real, Markdown table; real uncached limited to 3 runs). Run it and save the baseline into README > Performance.
2. API: per-request provider timeout (8 s) and total compare budget (15 s); return partial:true + pending[]; update packages/shared schema, bump RESULT_VERSION, fix shape tests.
3. Web: matching client timeout; render partial results with a banner; skeleton loaders; error state with Hebrew text and retry.
4. Keep { error: { code, message } }; stable documented codes; Hebrew lookup table in web with fallback.
5. Re-run measure, update README (Performance + Phase log), commit per change, merge --no-ff into main, tag v0.1.0.
```

---

## Phase 2 — Speed: background price cache, request queue, streaming (branch `feature/02-price-cache`, tag `v0.2.0`)

Goal: a typical compare completes in under 1 s from cache, because provider calls happen in the background instead of during the user's request. Constraint: the free plan (20 req/min) stays, and PriceIL prices a **whole basket per store** (`/basket/total`) — there is no per-product endpoint, and whether an item counts as found (exact barcode, name match, borrowed from another branch) is decided inside that call.

### Steps
0. **Spike first (time-boxed, 1 session):** determine how many products one `/basket/total` call accepts, whether its response carries per-item prices, and the cost in requests of pricing a 30-item basket at 10 stores. Write the result to `docs/PRICEIL_NOTES.md`. The numbers decide the cache design below: if per-item prices come back, cache at item level; if only totals, cache at (store, basket-hash) level.
1. Schema: `price_cache` keyed by (store_id, item_key) when per-item prices exist, otherwise by (store_id, basket_hash); columns price, match_kind (exact / name / borrowed), fetched_at; indexes on the key and on fetched_at. `fetch_jobs` (store_id, basket_hash, status, next_run_at, attempts).
2. Queue: build on the data client's **existing** rate limiter and its "wait for free capacity" mechanism — do not replace it. Add priorities (user-facing request > background refresh), retry with backoff, and a hard cap of 18 req/min. All provider calls go through it.
3. Background refresh: a scheduler keeps the cache warm for (a) baskets compared by any user in the last 30 days, (b) a configurable list of popular baskets/products, (c) stores inside the radii users actually use. TTL configurable (default 6 h). Stale-while-revalidate: serve stale data, enqueue a refresh.
4. Compare endpoint: read from `price_cache` first; only cache misses go to the provider (through the queue, within the Phase 1 budget) and are otherwise reported as pending. Parallelize the remaining work (DB reads, distance calc) — no sequential batches.
5. Streaming: expose `GET /compare/stream` (Server-Sent Events) that emits store results as cache fills, or simple polling of `/compare/:jobId` if SSE is not practical. Web renders rows as they arrive and keeps the ranking stable (sort only when the user asks or when loading finishes).
6. Web: HTTP cache headers on static assets; verify bundle size per route from the discovery report and remove any obvious oversized dependency (document in README what was removed).
7. README: new Architecture diagram (queue + cache + scheduler), new env vars (rate limit, TTL), before/after table, Phase log.

### Acceptance
- `measure --real` compare p50 < 1 s for a warm cache; for a cold cache the first cached store is visible < 2 s and the rest stream in within the Phase 1 budget.
- `docs/PRICEIL_NOTES.md` documents the spike results and the chosen cache granularity.
- Provider never receives more than 20 requests in any 60 s window (log proves it).
- API tests cover: cache hit, cache miss → enqueue, stale-while-revalidate, queue rate limit.

### Agent brief
```
Phase 2 — speed. Branch feature/02-price-cache from main. Free plan (20 req/min) stays. Run apps/e2e/scripts/measure.mjs --real first and keep the output.
0. Spike: how many products per /basket/total call, per-item prices in the response or not, request cost for 30 items × 10 stores. Write docs/PRICEIL_NOTES.md and choose cache granularity before coding.
1. Add price_cache (granularity per spike) and fetch_jobs with indexes (migration script, documented in README).
2. Extend the existing rate limiter into a prioritized queue (user > background, retry/backoff, cap 18 req/min). Route every provider call through it.
3. Background refresh with TTL (6 h default) and stale-while-revalidate for recent baskets, popular baskets and used radii.
4. /compare reads cache first; misses go through the queue within the budget or are reported pending; parallelize remaining work.
5. Add SSE streaming (or job polling) and render results incrementally in the web app with stable ordering.
6. Add cache headers for static assets; trim obvious bundle bloat.
7. Add tests for cache/queue behaviour. Re-run measure, update README (architecture, env vars, performance before/after, Phase log), merge --no-ff, tag v0.2.0.
```

---

## Phase 3 — Loyalty clubs with real data (branch `feature/03-clubs-real-data`, tag `v0.3.0`)

Goal: club membership changes real prices where the data source has club prices, and the UI is honest where it does not. Decision 3: **no estimated rules.** The project's docs say PriceIL returns no promotions and no clubs, so option B below is the expected outcome.

### Steps
1. Investigate the provider's data for club/member prices and promotions. Document the finding in `docs/CLUBS_DATA.md` (fields available, coverage per chain).
2. Implement one of:
   - (A) Provider supplies club prices for a chain → store them in `price_cache.club_price` and apply them when the user is a member of that chain.
   - (B) Provider does not → a `data/clubs.json` registry listing, per chain, only `has_club_data: false` (no discount rules). The club toggle for that chain is hidden or disabled with the text "אין נתוני מועדון לרשת זו". The demo-mode club data stays demo-only and is clearly labelled as such.
3. Unify demo and real code paths: one `applyClubPricing()` used by both.
4. Web: the club selector shows only chains that actually have club pricing in the current data; chains without it show "no club discount data" rather than a useless toggle.
5. Tests: membership on/off changes the total for chains with data; chains without data never alter a price and are reported as `club_data: false` in the API response.
6. README: Feature status row for clubs changes from "demo only" to the real state; Phase log.

### Acceptance
- With real data, toggling a club changes at least one store's total (or the UI explains why not).
- No code path where the club list is empty without an explanation to the user.

### Agent brief
```
Phase 3 — loyalty clubs with real data. Branch feature/03-clubs-real-data.
1. Research provider club/promo data; write docs/CLUBS_DATA.md.
2. Implement option A (provider club prices) where available; otherwise option B: no estimated rules, honest "no club data" state per chain (decision 3).
3. Single applyClubPricing() used in demo and real modes.
4. Club selector shows only chains with real club data; explain missing ones.
5. Tests; README feature table + Phase log; merge --no-ff; tag v0.3.0.
```

---

## Phase 4 — Clear ranking and live-updating settings (branch `feature/04-ranking-ux`, tag `v0.4.0`)

Goal: the user understands why a store is ranked where it is, and changing a setting updates results without pressing "compare" again.

### Steps
1. Ranking modes: `cheapest`, `nearest`, `balanced` (current combined score). Default = `cheapest`, with distance as the tie-break. The mode is a visible segmented control on the results screen and is persisted (Phase 7 stores it server-side).
2. Explanation line per store card: price difference vs. the cheapest and distance difference vs. the nearest, e.g. "+₪12 vs. cheapest, 3 km closer".
3. Partial baskets (decision 2 — this **changes the current rule** that only full-basket stores are recommended): stores carrying the whole basket are always listed first in every ranking mode; stores with missing items follow, in a visually separate group, each marked "N מתוך M מוצרים לא זמינים" with the partial total labelled as such and never compared as if it were a full total. Add a config flag `SHOW_PARTIAL_STORES` (default true) and update `docs/TECHNICAL.md` where the old rule is described.
4. Auto-refresh: changing clubs, radius, ranking mode or basket triggers a debounced (400 ms) re-compare; the previous results stay visible, dimmed, until new ones arrive. Remove the requirement to press "compare" again.
5. Keep the "compare" button only for the first run and as an explicit retry.
6. Tests: ranking modes produce the expected order on a fixed fixture; a partial store never outranks a full one; tie-break is deterministic.
7. README and `docs/TECHNICAL.md`: ranking rules and the partial-basket rule documented; Phase log.

### Acceptance
- With default mode, the full-basket store with the lowest total is always first; partial stores appear only after all full-basket stores.
- Changing radius or a club updates results with no extra tap.

### Agent brief
```
Phase 4 — ranking and settings UX. Branch feature/04-ranking-ux.
1. Add ranking modes cheapest/nearest/balanced (default cheapest, distance tie-break) as a segmented control.
2. Add an explanation line per store card. Implement partial-basket display per decision 2 (full-basket stores always first, partial group marked, SHOW_PARTIAL_STORES flag, update docs/TECHNICAL.md).
3. Debounced auto-refresh on any setting change; keep old results visible while loading.
4. Tests for ranking order; README ranking section + Phase log; merge --no-ff; tag v0.4.0.
```

---

## Phase 5 — Install and activate the Apple HIG design skill for the agent (branch `feature/05-apple-design-skill`, tag `v0.5.0`)

Goal: the agent has Apple's Human Interface Guidelines available as a skill, verified working, and a project-level design brief that every later UI phase must follow. **No application code changes in this phase**, except config files under `.claude/` and docs.

### Steps
1. Install the skill (done by the owner — see note below). Claude Code native plugin:

```bash
claude plugin marketplace add tzzs/apple-design-skill
claude plugin install apple-design@tzzs
claude plugin list        # must show apple-design
```

   Alternative if plugins are unavailable in the agent's environment:

```bash
npx skills add tzzs/apple-design-skill          # installs into .claude/skills/
# or manual:
git clone https://github.com/tzzs/apple-design-skill.git
ln -s "$(pwd)/apple-design-skill" ~/.claude/skills/apple-design
```

   The `claude` CLI is not available in the agent's shell, so the **owner installs the plugin** from the Claude Code session with `/plugin` (marketplace `tzzs/apple-design-skill`, plugin `apple-design`) and then starts a new session. Before installing, the owner reads the repository (it is third-party code); the agent's role in this step is to summarize what the skill contains and flag anything that runs code rather than supplying reference text.
   Start a new agent session after installing (skills load at session start).
2. Verify activation: ask the agent `/apple-design what are the minimum touch target sizes and the standard animation durations for iOS?` and confirm the answer cites the HIG. README's Design system section references Apple's HIG as the source, without naming the agent tooling.
3. Write `docs/DESIGN_BRIEF.md` — the rules every UI phase must follow, derived from the skill:
   - Spacing: 8 pt grid (4 pt for fine adjustments); screen margins 16 pt; list row height ≥ 44 pt.
   - Typography: system font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Heebo", sans-serif` — include a Hebrew-capable fallback), HIG text styles mapped to CSS variables (`--text-large-title` 34/41, `--text-title-1` 28/34, `--text-title-2` 22/28, `--text-headline` 17/22 semibold, `--text-body` 17/22, `--text-callout` 16/21, `--text-subheadline` 15/20, `--text-footnote` 13/18, `--text-caption` 12/16); Dynamic-Type-like scaling through `rem` and `clamp()`.
   - Color: semantic tokens (`--label`, `--secondary-label`, `--system-background`, `--secondary-background`, `--separator`, `--tint`), light and dark mode, contrast ≥ 4.5:1.
   - Components: navigation bar with large title, segmented control for ranking mode, grouped inset lists for results, bottom sheet for location/club settings, pill buttons, SF-style icons from an open icon set (Lucide or Phosphor — SF Symbols themselves may only be used on Apple platforms).
   - Motion: standard durations 200–350 ms, ease-out for entering, ease-in for leaving, spring (stiffness ≈ 300, damping ≈ 30) for sheets and reordering; list items animate in with a 30 ms stagger; price changes animate with a count-up; respect `prefers-reduced-motion` (all animations become instant fades).
   - Touch targets ≥ 44×44 pt; haptic-like feedback replaced by subtle scale (0.97) on press.
4. Add `.claude/CLAUDE.md` (or the agent's project instructions file) with one line: "For any UI work, load the apple-design skill and follow docs/DESIGN_BRIEF.md." This file stays **untracked** (`.claude/` is ignored); only `docs/DESIGN_BRIEF.md` is committed.
5. README: new "Design system" section linking to `docs/DESIGN_BRIEF.md`; Phase log.

### Acceptance
- `claude plugin list` (or the skills directory) shows the skill, and a test question answered from it.
- `docs/DESIGN_BRIEF.md` exists and is referenced from README; the agent's instructions file exists locally and is not tracked.

### Agent brief
```
Phase 5 — install the Apple HIG design skill. Branch feature/05-apple-design-skill.
1. Review the tzzs/apple-design-skill repository and summarize its contents and any executable parts for the owner. The owner installs it via /plugin (fallback: npx skills add tzzs/apple-design-skill) and restarts the session. Then verify with /apple-design and a test question.
2. Write docs/DESIGN_BRIEF.md with the spacing, typography, color token, component and motion rules listed in WORK_PLAN.md Phase 5.
3. Add the "load apple-design + follow DESIGN_BRIEF" instruction to the project's agent instructions file.
4. README Design system section + Phase log; merge --no-ff; tag v0.5.0.
```

---

## Phase 6 — Visual identity: chain colors, logos, Apple-style UI and animations (branch `feature/06-visual-identity`, tag `v0.6.0`)

Goal: every store row is instantly recognizable — major chains carry their brand color and logo, small stores get a generic cart icon — and the whole UI follows the design brief from Phase 5 with proper animations.

### Steps
1. Chain registry `data/chains.json`, one entry per chain:

```json
{
  "id": "shufersal",
  "name_he": "שופרסל",
  "name_en": "Shufersal",
  "aliases": ["שופרסל דיל", "שופרסל שלי", "Shufersal Deal"],
  "major": true,
  "color": "#RRGGBB",
  "color_on": "#FFFFFF",
  "logo": "/logos/shufersal.svg"
}
```

   Major chains to include (add any other large chain present in the provider's data): Shufersal, Rami Levy, Victory, Yochananof, Osher Ad, Carrefour (formerly Mega), Tiv Taam, Hazi Hinam, Yeinot Bitan, Machsanei HaShuk, Keshet Teamim, Freshmarket, Super-Pharm (if it appears for groceries). Everything else: `"major": false`, no color, generic icon.
2. Chain matching: the DB already stores a chain id and chain name for every store (37 chains). `chains.json` is keyed by that **chain id**; `matchChain(store)` looks up the id first and uses name aliases only as a fallback for stores without one; unmatched → `generic`. Unit-test it against all 37 chains and every distinct store name in `grocery.db`.
3. Colors: take the dominant color from each chain's official logo (eyedropper from the SVG), store it in `chains.json`, and verify in `docs/BRAND_ASSETS.md` the contrast of `color_on` over `color` (≥ 4.5:1). Row styling for major chains: a 4 px leading stripe (right edge in RTL) in the brand color, a background tint of the brand color at 8 % opacity (light mode) / 14 % (dark mode), and the chain name in the brand color at full strength when contrast allows, otherwise `--label`. Text never relies on the tint for readability.
4. Logos: the agent locates the official logo of each major chain (chain website, press page or brand kit) and records source URL, date and the published terms per chain in `docs/BRAND_ASSETS.md` **before** downloading anything; the owner reviews that file and approves the list (logos are trademarks; the decision to use them is the owner's). Approved logos are saved as SVG (fallback PNG @2x/@3x) under `apps/web/public/logos/`, never altered, recolored or combined with other marks, and used only to identify the store in comparison results. A chain without approval shows the generic icon. Display at 28×28 pt inside a 36×36 pt rounded container with `--secondary-background`. Non-major stores show a generic shopping-cart icon (Lucide `shopping-cart`) in `--secondary-label`.
5. `StoreRow` component: logo → chain name (brand color) + branch/distance line → total price (tabular numerals) → rank badge. Cheapest store gets a "הכי זול" label plus a check icon (not color alone). Works in light and dark mode and in RTL.
6. Apply the design brief to every screen: large-title navigation, grouped inset lists, segmented control for ranking mode, bottom sheets for location/clubs, pill buttons, system font stack and type scale, semantic color tokens, dark mode.
7. Animations with **CSS transitions/animations first** (they cover the design brief); add Framer Motion only for layout reordering if CSS cannot do it, and record the bundle-size delta in README: results list items enter with fade + 8 px slide and 30 ms stagger; reordering uses layout animation (spring); totals count up on change; sheets slide up with spring; press feedback scales to 0.97; skeleton shimmer while loading; everything collapses to instant fades under `prefers-reduced-motion`.
8. Screenshots of results list and settings sheet (light, dark, RTL) saved to `docs/screenshots/` and linked from README.
9. README: Design system section updated (chain registry, logo policy), screenshots, Phase log.

### Acceptance
- Every major chain in the current DB resolves to its entry with color and logo; every other store shows the generic icon (test over all distinct store names).
- Contrast checks pass for every brand color pair; axe reports no new violations.
- Animations run at 60 fps on a mid-range phone emulation and are disabled under reduced motion.
- Screenshots match the Apple design brief (reviewed by the agent with the apple-design skill loaded, review notes in the PR/merge message).

### Agent brief
```
Phase 6 — visual identity. Branch feature/06-visual-identity. Load the apple-design skill and follow docs/DESIGN_BRIEF.md.
1. Create data/chains.json keyed by the DB chain id (major chains with color, color_on, logo, aliases; others generic) and matchChain() with tests over all 37 chains and all distinct store names.
2. Write docs/BRAND_ASSETS.md (official source + terms per major chain) and STOP for owner approval before downloading logos. Then store approved logos under apps/web/public/logos/. Generic cart icon for the rest.
3. Build StoreRow: brand stripe + 8%/14% tint + brand-colored name for major chains, logo or generic icon, tabular-numeral total, cheapest label with icon. Verify contrast.
4. Restyle all screens per the design brief (large titles, inset lists, segmented control, sheets, tokens, dark mode).
5. Add animations per the brief, CSS first (Framer Motion only if needed, with bundle delta in README), with prefers-reduced-motion support.
6. Save screenshots to docs/screenshots/; README design section + Phase log; merge --no-ff; tag v0.6.0.
```

---

## Phase 7 — Fewer taps to the first result; account and preferences (branch `feature/07-onboarding-account`, tag `v0.7.0`)

Goal: a returning user sees results on the first screen; a first-time user gets a result in ≤ 3 taps. Preferences follow the user across devices.

### Steps
1. Home = results. On load: if a location is already saved, use it and run compare automatically. Otherwise show one in-page Hebrew card with two equal options — "השתמש במיקום שלי" (triggers the browser geolocation prompt only on tap, since browsers handle prompts on page load badly) and a manual address field. Use the saved radius (default 5 km), the last basket (or a sample basket for new users), and run compare as soon as a location exists.
2. Location: show the resolved area name and a one-tap "change" sheet; remember the last 3 locations.
3. Preferences: `GET/PUT /me/preferences` **already exist** on the server; the web app never reads them. Make the web read them on startup and write on change (debounced); extend the schema with ranking mode and last location if missing. Login currently **replaces** the anonymous account — change the server so the anonymous account's preferences and baskets are merged into the logged-in account (server-side merge rule: logged-in values win on conflict, anonymous fills gaps).
4. Account page: show logged-in state (name/email), a logout button, and the preferences in editable form.
5. Count taps for the two journeys (new user, returning user) with a Playwright script in `scripts/taps.spec.ts`; record the numbers in README.
6. README: user journeys with tap counts before/after; API endpoints added; Phase log.

### Acceptance
- Returning user: results visible with 0 taps after opening the app (given geolocation permission).
- New user: ≤ 3 taps to first results.
- Preferences set on device A appear on device B after login.

### Agent brief
```
Phase 7 — onboarding, account and preferences. Branch feature/07-onboarding-account.
1. Make the home screen the results screen: saved location → auto-compare; otherwise an in-page card with "use my location" (prompt on tap) and a manual address field; saved radius, last/sample basket.
2. Wire the web app to the existing GET/PUT /me/preferences (read on startup, write on change); implement server-side merge of the anonymous account into the logged-in account.
3. Account page: logged-in indicator, logout, editable preferences.
4. Playwright tap-count script; README journeys + endpoints + Phase log; merge --no-ff; tag v0.7.0.
```

---

## Phase 8 — Accessibility (branch `feature/08-accessibility`, tag `v0.8.0`)

Goal: axe reports zero violations on every route, keyboard-only and screen-reader use works end to end, and the app is usable on a phone. Brand-colored rows from Phase 6 must keep passing contrast checks here.

### Steps
1. Touch targets ≥ 44×44 px for all interactive elements (nav links including "סל", basket +/−/✕, club toggles, ranking control).
2. Labels: `aria-label` on basket +/−/✕ including the product name ("הוסף חלב 3%"); prices announced with currency; store cards as list items with a heading per store.
3. Keyboard: a "skip to results" link; map placed after the results in DOM order (or `tabindex="-1"` on map controls and `aria-hidden` on decorative layers); visible focus ring; focus trap in modals/sheets; Escape closes them.
4. Fix the map attribution link violation reported by axe by raising its contrast/size — the attribution itself must stay (OpenStreetMap licence).
5. Color contrast ≥ 4.5:1 for text and ≥ 3:1 for UI components; never color alone for meaning (cheapest store also gets a label/icon).
6. RTL check on every screen: mirrored icons, numbers and currency formatted with `Intl.NumberFormat('he-IL')`.
7. Automated: add `@axe-core/playwright` tests per route to the test suite; add `eslint-plugin-jsx-a11y`.
8. README: Accessibility section with axe results per route and the manual checklist; Phase log.

### Acceptance
- axe: 0 violations on all routes (CI test).
- A full compare flow can be completed with keyboard only and with a screen reader (manual check documented).

### Agent brief
```
Phase 8 — accessibility. Branch feature/08-accessibility.
1. Touch targets ≥ 44 px; aria-labels with product names on basket controls; semantic lists/headings for results.
2. Skip link; map after results in DOM order or removed from tab order; focus management for modals.
3. Fix map attribution violation via contrast (attribution stays per OSM licence); contrast ≥ 4.5:1; no color-only meaning; RTL/number formatting audit.
4. Add axe Playwright tests per route and eslint-plugin-jsx-a11y; make them pass.
5. README accessibility section + Phase log; merge --no-ff; tag v0.8.0.
```

---

## Phase 9 — Final release: tests, docs, release (branch `feature/09-release`, tag `v1.0.0`)

Goal: a documented, tested `v1.0.0` on `main`.

### Steps
1. Test coverage: unit tests for ranking, club pricing, cache/queue; API integration tests for every endpoint; Playwright e2e for the two main journeys. `pnpm test` already exists; add `pnpm e2e` if missing.
2. CI: `.github/workflows/ci.yml` already exists. Extend it to run lint, tests, axe and a production build. Decision 4: no remote yet, so verify the workflow locally (`act`, if installable, or by running each job's commands in sequence) and record in README that hosted CI starts when a GitHub remote is created (BACKLOG item).
3. Observability: request logging with duration and `code` for errors; a `/health` endpoint reporting DB, queue depth, cache freshness and provider rate-limit state.
4. Final measurement run (`apps/e2e/scripts/measure.mjs --real` and `--demo`); README Performance section shows baseline (v0.0.0) vs. final (v1.0.0).
5. Docs: `docs/ARCHITECTURE.md` (final diagram and data flow), `docs/API.md` (all endpoints), `docs/BACKLOG.md` cleaned up with remaining ideas (e.g. native mobile app, push price alerts).
6. `CHANGELOG.md` generated from the Phase log, written in the owner's voice (no tool mentions). Final check before tagging: `git grep -il "claude\|anthropic\|co-authored" HEAD -- ':!.gitignore'` and `git log --format='%B' | grep -i "co-authored\|generated with"` both return nothing.
7. Merge, tag `v1.0.0`.

### Acceptance
- All CI workflow steps pass when run locally on `main`; the workflow file is ready for a remote.
- README accurately describes `v1.0.0` (someone can clone, configure `.env`, run, and test from README alone).

### Agent brief
```
Phase 9 — release. Branch feature/09-release.
1. Complete unit/integration/e2e tests; pnpm test exists, add pnpm e2e if missing.
2. Extend the existing CI workflow (lint, tests, axe, build) and verify it locally; no remote yet (decision 4).
3. Add request logging with durations and /health.
4. Final measurement; README performance baseline vs final; docs/ARCHITECTURE.md, docs/API.md, CHANGELOG.md.
5. Merge --no-ff; tag v1.0.0. Report final git log and measurement table.
```


---

## Phase 10 — Club and promotion prices from the price-transparency files (branch `feature/10-transparency-promos`, tag `v1.1.0`)

Goal: loyalty-club membership changes real prices. Source: the XML files every large Israeli chain must publish per branch under the food-competition law and the consumer-protection price-publication regulations (Prices / PricesFull / Promo / PromoFull). Club prices are promotions whose `ClubId` is not 0. Scope (decision 5): **promotions and club prices only** — PriceIL stays the source of regular prices. Chains: Shufersal, Rami Levy, Carrefour, Victory first; other chains only after these four are stable.

### Steps
0. **Spike (time-boxed, 1 session, no ingestion code before it):** for each of the four chains, locate the publication portal (URL, login scheme if any, file naming, update frequency), download PromoFull for **one** branch, and record in `docs/TRANSPARENCY_NOTES.md`: file size, number of promotions, number with `ClubId ≠ 0`, the ClubId values and what club each means, promotion structure (reward type, discount price/rate, min quantity, start/end dates, item lists, where conditions live — promotion level vs. item group), encoding quirks, and how the branch ids map to the stores already in `grocery.db` (chain id + store id). Also check how many PromoFull barcodes exist in `price_cache` for that branch. The spike's last line is a go/no-go per chain with the reason.
1. Schema (new migration): `promo_source_files` (chain_id, store_id, kind, published_at, fetched_at, hash, status), `promotions` (chain_id, store_id, promo_id, club_id, reward_type, discounted_price, discount_rate, min_qty, max_qty, starts_at, ends_at, raw_conditions JSON) and `promotion_items` (promo_id, barcode). Indexes on (store_id, barcode) and on ends_at.
2. Fetcher: one adapter per chain behind a common interface (`listFiles`, `download`, `parse`), run by the existing scheduler **once a day per branch** (configurable), only for branches inside areas users compare (the same bounded-area set as Phase 2), with retry, checksum skip and a per-chain concurrency of 1. Files are streamed and parsed, never kept on disk beyond parsing. No provider rate-limit interaction: these downloads are separate from the PriceIL queue.
3. Pricing: extend `applyClubPricing()` to resolve, for each basket line at a store, the best applicable promotion: public promotions (`ClubId = 0`) always; club promotions only when the user is a member of that chain's club (per the existing club selector). Reuse the existing promo optimiser for multi-buy rules (N for ₪X, second at 50 %, min purchase); a promotion whose rule cannot be expressed is ignored and counted in `/status`. Prices and the response carry `promo` and `clubPrice` per line with the promotion id and its end date; the schema bump follows the usual rule.
4. Clubs registry: `data/clubs.json` gains `has_club_data: true` for the four chains with the ClubId → club-name mapping; the club selector from Phase 3 starts showing them automatically. The demo labels stay demo-only.
5. Staleness: a promotion is applied only while `starts_at ≤ now ≤ ends_at` and its file is less than 36 h old; otherwise the line falls back to the regular price and the UI shows "מחיר מועדון לא עדכני" instead of a wrong number.
6. Web: the store card shows the club saving as a separate line ("חיסכון מועדון ₪14"), and each item with a club price shows the regular price struck through — colour never the only cue (Phase 8 rules).
7. Tests: parser fixtures per chain (real anonymised snippets); club on/off changes totals only for members; expired or stale promotions never apply; multi-buy rules produce the right unit price; a chain whose files fail stays on regular prices with `clubData: false` for that run.
8. README: data-source table gains the transparency files (law reference, chains covered, refresh), Feature status "Loyalty clubs" → Working (real data, 4 chains), Performance (ingestion time per chain per day, DB growth), Phase log; `docs/CLUBS_DATA.md` updated; merge --no-ff; tag `v1.1.0`.

### Acceptance
- For each of the four chains, in a real comparison, toggling the club changes at least one store's total, and the UI shows which items got club prices.
- Ingestion runs unattended for 3 consecutive days without manual intervention; `/status` reports last successful file per chain.
- No promotion is ever applied outside its dates or from a file older than 36 h.
- Compare latency unchanged (promotions are read from the local DB, not fetched at request time).

### Agent brief
```
Phase 10 — club and promotion prices from the chains' price-transparency files. Branch feature/10-transparency-promos from main. Scope: promotions/club prices ONLY; PriceIL stays the regular-price source. Chains: Shufersal, Rami Levy, Carrefour, Victory.
0. Spike first: portals, one PromoFull per chain, ClubId values, structure, branch→store mapping, barcode overlap with price_cache. Write docs/TRANSPARENCY_NOTES.md with a go/no-go per chain. STOP and report if any chain's files cannot be fetched or mapped.
1. Migration: promo_source_files, promotions, promotion_items (indexes on (store_id, barcode), ends_at).
2. Per-chain fetch adapters behind one interface; daily per branch for areas users compare; streamed parse; checksum skip; separate from the PriceIL queue.
3. applyClubPricing() resolves public + (member-only) club promotions per line via the existing promo optimiser; unexpressible rules ignored and counted in /status; response carries promo/clubPrice per line; bump RESULT_VERSION.
4. data/clubs.json: has_club_data true + ClubId→club names for the four chains.
5. Staleness rules (dates + 36 h file age) with the Hebrew "not current" state.
6. Web: club saving line per store, struck-through regular price per item, not colour-only.
7. Tests per step; README + CLUBS_DATA.md; merge --no-ff; tag v1.1.0.
```

---

## Phase 11 — Evaluate replacing PriceIL with the transparency files for regular prices (branch `feature/11-transparency-prices`, tag `v1.2.0` — conditional)

> **Superseded by Revision 4 (below).** The spike ran and returned *partial go*; this section is kept as the original record.

Goal: decide, with numbers, whether the transparency files should become the regular-price source (removing the 20 req/min limit and the bounded-area compromise), and do it only if the evaluation says it is worth it. Decision 5: this phase has an explicit **go/no-go gate**; a no-go removes the phase from the plan and records why.

### Steps
0. **Evaluation spike (1–2 sessions, no production code):** using the Phase 10 adapters, download PricesFull for one branch per chain in one real area and measure: file size and parse time per branch, products per branch, barcode overlap with the products users actually put in baskets (from `compare_log`), update frequency in practice, portal reliability over 3 days, disk growth per day for the whole bounded-area set, and how many of the ~90 stores in a 3 km radius the files could cover versus the 40 PriceIL covers today. Compare against PriceIL on the same basket and area: price agreement per item, coverage per store, freshness. Write `docs/TRANSPARENCY_PRICES_EVAL.md` with a recommendation: **go** (files become the primary source, PriceIL kept only as fallback for chains without files, or removed), **partial** (files for the covered chains, PriceIL for the rest), or **no-go** (keep PriceIL; record the reasons and the conditions under which to revisit).
1. **Owner decision** on the recommendation. No-go → close the phase with a BACKLOG entry and no tag.
2. If go/partial: `price_cache` is filled from the files by the daily job for the covered chains; the PriceIL queue serves only uncovered chains (or is disabled); the bounded area grows to the full radius for covered chains; `/status` shows the source per chain; the Phase 1/2 timeouts and partial-result paths stay as a safety net.
3. Measure with `measure.mjs` before/after; README (architecture, data-source table, Performance, Feature status), `docs/TECHNICAL.md`, `docs/PRICEIL_NOTES.md` (marked historical where relevant); merge --no-ff; tag `v1.2.0`.

### Acceptance (go/partial only)
- Warm and cold compares in a covered area are served from the local DB with no PriceIL calls; cold-area first result < 2 s.
- Coverage per area ≥ the Phase 2 figure (40 stores) and ideally the full radius; price agreement with PriceIL documented.
- Ingestion runs unattended for 7 days.

### Agent brief
```
Phase 11 — evaluate transparency files as the regular-price source. Branch feature/11-transparency-prices only AFTER the owner's go.
0. Evaluation spike first (no production code): PricesFull per chain for one area; size, parse time, products, barcode overlap with compare_log baskets, update frequency, portal reliability over 3 days, disk growth, store coverage vs PriceIL's 40; price agreement with PriceIL on the same basket. Write docs/TRANSPARENCY_PRICES_EVAL.md with go / partial / no-go and reasons. STOP and report.
1. On the owner's go/partial: fill price_cache from the files daily for covered chains; PriceIL only for the rest; full-radius area for covered chains; /status source per chain; safety-net paths untouched.
2. Measure before/after; README + TECHNICAL.md + PRICEIL_NOTES.md; merge --no-ff; tag v1.2.0. On no-go: BACKLOG entry, no tag.
```

---

## Revision 4 (2026-12-06) — Phase 11 redefined, Phase 12 added

**Phase 11 — fast, source-independent comparison (replaces the text above; tag `v1.2.0`).** The evaluation spike returned *partial go*: the transparency files become the regular-price source for the four adapter chains (Shufersal, Rami Levy, Carrefour, Victory); PriceIL stays the source for other chains and the fallback for an adapter chain whose fitness check fails. Built in three layers, each with a design note reviewed by the owner before implementation:

1. **Price update mechanism** — one `ChainAdapter` interface (listFiles / download / parse → normalized records; Phase 10 adapters first), incremental by file hash/published time (Rami Levy and Victory hourly price-change files included), each run overwrites the store's previous data in one transaction (no history), per-file status record, and an automatic **fitness check** per chain after every run (parse rate, store mapping, barcode overlap with compared baskets, price sanity vs. previous file and other chains, promo coverage, file age) with thresholds that gate whether the chain's data is served; failure → PriceIL fallback for that chain and the reason in `/v1/status`.
2. **Smart mapping and indexing** — barcode → (store, regular/promo/club prices, validity, source) inverted index, per-store coverage bitsets, per-area distance matrix, product registry learning barcodes/names/units/pack sizes from the files (4,000–14,000 products per branch) with Hebrew name normalization for search, all rebuilt incrementally only for stores whose data changed.
3. **Fast engine** — requirements R1–R8: ≤ 100 ms p95 for 50 items × 300 stores, first store ≤ 30 ms, no network on the request path, in-memory area snapshots built in the background (LRU by area), golden tests proving identical results to the current engine, existing safety nets kept, per-chain enable/disable, `/v1/health` per chain (source, last file, fitness, snapshot age).

**Data layer:** Drizzle (drizzle-orm + drizzle-kit, SQLite) for all new tables with generated migrations; existing hand-written migrations 001–008 stay and are mirrored in a Drizzle schema; one migration runner; no hand-written SQL in new application code. Budget from the spike: ~17 MB per 40-branch area, ~21 MB/day download, 0.5–14 s download + < 1 s parse per file.

**Phase 12 — mobile app with Expo (tag `v1.3.0`, after Phase 11).** Owner decisions (2026-12-06): iPhone and Android; no App Store / Google Play presence yet (internal/TestFlight distribution); straight to Expo (no PWA step), sharing `packages/shared`; no push notifications in this phase; no background location; offline = last result and basket only; developer accounts under the owner's name when stores are needed; generic icon, no chain logos. Three tabs (השוואה / סל / חשבון), location and clubs as sheets, the 0-tap and 1-tap journeys preserved, `docs/DESIGN_BRIEF.md` applied with the native tab bar and sheets. Detailed steps come from `docs/MOBILE_PLAN.md` once Phase 11 Layer 3 is merged.

**Verification policy (owner, 2026-12-06):** nothing is scheduled by the agent; every verification run, merge and tag happens only on the owner's explicit go, after the agent confirms the timing is right.

## Revision 5 (2026-12-06) — repository rules, GitHub, two machines

- **Tool names allowed.** The "no tool names in the repository" rule is removed. Kept: no co-author or "generated with" trailers;
  the owner's identity on every commit; `.claude/` at any depth, `CLAUDE.md` / `CLAUDE.local.md` and `.mcp.json` never tracked. The
  hygiene checks drop the tool-name grep and keep the trailer grep and the `.claude/` tracked-file check. This plan is now
  committed as `docs/WORK_PLAN.md`.
- **Sensitive data:** the private repository is treated as public (rule in Working rules). Implemented by a secret scanner
  (gitleaks with a repository config) in `scripts/hygiene.sh` and in CI, a tracked pre-commit hook that blocks secrets and forbidden
  paths, and a one-time scan of the whole history before the first push; anything found stops the push for the owner. Optional,
  owner's later choice: the GitHub noreply address as the git email before the repository is ever made public.
- **GitHub and two machines** (supersedes decision 4): the repository moves to a private GitHub remote and hosted CI. Development
  continues on another machine from the repository alone. The current machine only keeps the real API on :4010 for the Phase 10
  3-day run, with the day-2 and day-3 checks and "finish Phase 10" done there on the owner's message. Hand-over docs: docs/README.md
  (index), docs/STATUS.md (read first; updated with every merge), docs/DECISIONS.md, docs/CONTRIBUTING.md, docs/RUNBOOK.md,
  docs/SETUP.md, docs/GLOSSARY.md.
- **Autonomy mode (owner, 2026-12-06)** supersedes the Revision 4 verification policy: the agent works through the queue alone,
  merging into `main` with `--no-ff` when the local CI run is green, and stops only for owner items (accounts, money, legal
  judgement, store submissions, the GitHub remote; the agreement check C6 and any `PRICE_FILES_MODE=on`; the NVDA pass; decisions
  this plan reserves for the owner). Defaults it chooses are written down (docs/DECISIONS.md) and stay reversible.
- **No database transfer.** The new machine is built from the repository alone (docs/SETUP.md, `scripts/setup-windows.bat`), starts
  in demo mode and syncs stores and prices itself when real mode is needed; on the free PriceIL plan that takes hours. The 3-day-run
  data stays on this machine. The hand-over kit outside git is `.env` (values filled by hand) only.
- **Agent guide (owner, 2026-12-06):** `.claude/` is never tracked and not copied between machines; everything an agent needs is in
  tracked Markdown: `AGENTS.md` (entry point) and `docs/AGENT_SETUP.md` (one-time setup). A local `.claude/CLAUDE.md` holds only
  "Read AGENTS.md first."
- **Git email unchanged** (owner, 2026-12-06): no history rewrite and no noreply switch for now.
- **Phase 10 run 2 and a dedicated machine A** (owner, 2026-12-08): run 1 stopped after day 1 with the agent session that had
  started it, so the 3-day run restarted on 2026-12-08 (days 2026-12-08, 09, 10; v1.1.0 after day 3). Machine A runs only that;
  Phase 11 groundwork and Phase 12 continue on machine B (docs/DECISIONS.md D-37, D-38).

---

## README.md template (keep this structure in every phase)

```markdown
# <App name> — Grocery price comparison

One-paragraph description: compare a basket across supermarket chains near a location, ranked by price/distance, with loyalty-club pricing.

## Status
Current version: vX.Y.Z (Phase N). See Phase log below.

## Architecture
- Web app: <framework + version>, port 3000, folder `<path>`
- API: <runtime + framework + version>, port 4000, folder `<path>`
- Database: SQLite `grocery.db` (tables: ...)
- Background: <queue/scheduler — "none" until Phase 2>
- External services: price provider (<name>, free plan, 20 requests/minute), maps/geocoding (<name>)
- Diagram: (Mermaid block) client → web → API → cache/DB → queue → provider

## Running locally
Prerequisites, `cp .env.example .env`, install, run API, run web, run tests.

## Environment variables
| Name | Purpose | Example |

## Data source and limits
Provider, rate limit, cache TTL, how data is refreshed, known gaps.

## Performance (measured)
| Action | Baseline v0.0.0 | Current | How measured |
(filled from apps/e2e/scripts/measure.mjs)

## Feature status
| Feature | Status | Notes |
(e.g. Loyalty clubs — demo only / real data (chains covered); Promotions; Ranking modes; Preferences sync; Streaming results)

## Accessibility status
axe results per route; manual checklist; known issues.

## API
Endpoint table or link to docs/API.md.

## Phase log
| Date | Phase | Branch | Tag | Summary |
| 2026-12-01 | 0 | main | v0.0.0 | Baseline import; no code changes |
```

---

## Phase summary

| Phase | Branch | Tag | Main outcome |
| --- | --- | --- | --- |
| 0 | `main` | v0.0.0 | Git repo, .gitignore, README describing today's system |
| 1 | `feature/01-safety-net` | v0.1.0 | Timeouts, partial results, Hebrew error codes, measurement script |
| 2 | `feature/02-price-cache` | v0.2.0 | Background cache + rate-limited queue; compare < 1 s warm |
| 3 | `feature/03-clubs-real-data` | v0.3.0 | Clubs applied where real data exists; honest "no club data" elsewhere |
| 4 | `feature/04-ranking-ux` | v0.4.0 | Clear ranking modes, explanations, auto-refresh on settings change |
| 5 | `feature/05-apple-design-skill` | v0.5.0 | Apple HIG skill installed for the agent; design brief written |
| 6 | `feature/06-visual-identity` | v0.6.0 | Brand colors + logos per major chain, Apple-style UI and animations |
| 7 | `feature/07-onboarding-account` | v0.7.0 | Results on first screen, ≤ 3 taps, preferences sync, logout |
| 8 | `feature/08-accessibility` | v0.8.0 | axe clean, keyboard + screen reader, mobile touch targets |
| 9 | `feature/09-release` | v1.0.0 | Tests, CI verified locally, observability, final docs |
| 10 | `feature/10-transparency-promos` | v1.1.0 | Club + promotion prices from the chains' price-transparency files (4 chains); PriceIL stays for regular prices |
| 11 | `feature/11-fast-compare` | v1.2.0 | Partial go: files as regular-price source for 4 chains; three layers (ingestion + fitness check → mapping/index → fast engine); Drizzle |
| 12 | `feature/12-mobile-expo` | v1.3.0 | Expo app for iPhone + Android, no store/push yet, after Phase 11 |
