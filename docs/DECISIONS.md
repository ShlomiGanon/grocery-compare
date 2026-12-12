# Decisions

One entry per decision since Phase 0, newest last. **Owner** = decided by the repository owner; **default** = chosen by the agent
under the autonomy mode (D-24), reversible, and open to the owner's change. Fields: decision, context, consequences, reversible,
source. The plan ([WORK_PLAN.md](WORK_PLAN.md)) holds the full text of each phase.

---

### D-01 · 2026-12-01 · Stay on PriceIL's free plan (owner)
- **Decision:** the free plan (20 requests a minute); the rate limit stays a setting so a paid key can be dropped in.
- **Context:** a real comparison took about 12 s median, 25–60 s uncached, because of that limit.
- **Consequences:** Phase 2 built the price cache, the prioritized queue and the background refresh around it; cold areas stay slow.
- **Reversible:** yes, set `PRICEIL_API_KEY`. **Source:** WORK_PLAN, Decisions 1.

### D-02 · 2026-12-01 · Show partial baskets, always below full ones (owner)
- **Decision:** stores that carry part of the basket are listed after every full-basket store, marked "N מתוך M מוצרים לא זמינים",
  with a partial total that is never compared as a full one.
- **Consequences:** `SHOW_PARTIAL_STORES`; the ranking modes keep the full-basket-first rule.
- **Reversible:** yes (setting). **Source:** WORK_PLAN, Decisions 2.

### D-03 · 2026-12-01 · No estimated club discounts (owner)
- **Decision:** a club changes a price only where the data has club prices; otherwise the UI says "אין נתוני מועדון לרשת זו".
- **Consequences:** real mode had no club prices until Phase 10. **Reversible:** yes. **Source:** WORK_PLAN, Decisions 3.

### D-04 · 2026-12-01 · Local-only repository (owner) — superseded by D-26
- **Decision:** no GitHub remote; CI runs locally through `scripts/ci-local.sh`. **Source:** WORK_PLAN, Decisions 4.

### D-05 · 2026-12-01 · Club and promotion prices from the chains' transparency files (owner)
- **Decision:** Phase 10 reads the chains' PromoFull files (Shufersal, Rami Levy, Carrefour, Victory) for club and promotion
  prices only, after v1.0.0; replacing PriceIL entirely becomes Phase 11, gated by a spike.
- **Context:** Phase 3 showed PriceIL has no club or promotion data for any chain.
- **Reversible:** yes (`TRANSPARENCY_ENABLED`). **Source:** WORK_PLAN, Decisions 5.

### D-06 · 2026-12-01 · Data only from official sources (owner)
- **Decision:** PriceIL's API and the chains' official transparency portals (file lists and published files) only; nothing
  scraped from the chains' websites. **Reversible:** no (policy). **Source:** owner instruction.

### D-07 · 2026-12-02 · No chain logos (owner)
- **Decision:** a generic cart icon and each chain's two brand colours; logos only with written permission or legal advice.
- **Reversible:** yes, after a legal answer. **Source:** Phase 6, docs/BRAND_ASSETS.md, BACKLOG.

### D-08 · 2026-12-02 · Location asked only on the user's tap (owner, Phase 7)
- **Decision:** the device location is requested only when the user taps it; an address is the equal alternative; the last 3
  places are kept. **Source:** Phase 7 plan.

### D-09 · 2026-12-02 · NVDA pass by a person (owner)
- **Decision:** the screen-reader pass is run by the owner (checklist in docs/ACCESSIBILITY.md); fixes go on `fix/08-nvda`.
- **Source:** Phase 8, BACKLOG.

### D-10 · 2026-12-06 · Demo mode never overwrites real data (v1.0.1)
- **Decision:** demo mode refuses a database that holds real data (`DEMO_ALLOW_REAL_DB=0`); a daily backup of the database file;
  measurement scripts start their own throw-away API on `:memory:`.
- **Context:** a demo run must never replace the stores of the real database. **Reversible:** setting. **Source:** `fix/db-guard`.

### D-11 · 2026-12-06 · Victory's files enabled (owner)
- **Decision:** after reading the portal's regulations, Victory joins `TRANSPARENCY_CHAINS`; first run 2026-12-07.
- **Source:** docs/TRANSPARENCY_NOTES.md §1 (Phase 10 branch).

### D-12 · 2026-12-06 · Phase 11 redefined: partial go (owner, Revision 4)
- **Decision:** the transparency files become the regular-price source for the four adapter chains; PriceIL stays for other
  chains and as the fallback of a chain whose fitness check fails. Built in three layers (update mechanism; mapping and indexing;
  fast engine), each with a design note reviewed before code. Tag v1.2.0.
- **Context:** the PriceFull spike (docs/TRANSPARENCY_PRICES_EVAL.md on the spike branch). **Source:** WORK_PLAN, Revision 4.

### D-13 · 2026-12-06 · Drizzle for new tables (owner)
- **Decision:** drizzle-orm + drizzle-kit for every new table, alongside Kysely on the same SQLite handle; migrations 001–008 stay
  and are mirrored in a Drizzle schema; one migration runner (`schema_migrations`); drizzle-kit only generates; a backup before
  pending migrations; a drift test. Promotion tables stay on Kysely.
- **Reversible:** costly. **Source:** Revision 4; Layer 1 decisions 5 and 7.

### D-14 · 2026-12-06 · Layer 1 decisions (owner)
1. A barcode missing from a branch's file means the branch does not sell it.
2. The default fitness thresholds (F1–F3, S1, C1–C6) are accepted and listed in the README.
3. The agreement check C6 is never scheduled: it runs only when the owner says "run the agreement check" (50 pairs, about 5
   requests per chain): `pnpm prices:agreement -- --chain <key> [--pairs 50] [--dry-run]`.
4. Hourly price-change files are part of Layer 1, behind a flag, off by default.
5. See D-13.
6. One small source line on the store detail ("מחירים מקובץ הרשת, עודכן 06:30" / "מחירים מספק חיצוני"), not colour only.
7. Promotion tables stay on Kysely.
- **Source:** docs/PHASE11_LAYER1_DESIGN.md §12.

### D-15 · 2026-12-06 · Weighted items priced per 100 g (default)
- **Decision:** a weighted item's file price (per kg) is shown per 100 g as price / 10; item codes 4–14 digits, prices ₪0–5,000.
- **Source:** Layer 1 design note; `feature/11-layer1` (`price-record.ts`).

### D-16 · 2026-12-06 · Layer 2 defaults (default)
- Internal (non-barcode) codes are not merged across chains; unknown category `כללי`; 1 km area cells; `SNAPSHOT_MEMORY_MB` 256
  with builds paused at 80 % memory; no store×store distance matrix (BACKLOG). **Source:** docs/PHASE11_LAYER2_DESIGN.md.

### D-17 · 2026-12-06 · Layer 3 defaults (default)
- No pruning, only the `maxStates` bound; `FAST_ENGINE` off/shadow/on with shadow on 10 % of requests; deadline 250 ms; snapshot
  idle eviction 120 min; warm-up of the 10 most compared cells; 300 stores per area; no pinning a chain to the files.
- **Source:** docs/PHASE11_LAYER3_DESIGN.md.

### D-18 · 2026-12-06 · Mobile app decisions (owner)
- iPhone and Android; no store presence yet (TestFlight / APK); straight to Expo, no PWA step; no push notifications; no background
  location; offline = the last result and the basket; developer accounts under the owner's name when needed; generic icon.
- **Source:** WORK_PLAN Revision 4, docs/MOBILE_PLAN.md.

### D-19 · 2026-12-06 · Mobile stack (default)
- Expo SDK 58 (expo 58.1.1, expo-router 58.0.34, React Native 0.88.1), TypeScript, Expo Router; three tabs השוואה / סל / חשבון
  (native tabs if available); location and clubs as form sheets; framework-free client code shared as `@grocery/client`
  (`packages/client`), which the web app re-exports. **Source:** docs/MOBILE_PLAN.md, `feature/12-mobile-expo`.

### D-20 · 2026-12-06 · Local CI never touches a running API (default)
- `scripts/ci-local.sh` smoke-tests the build on `CI_SMOKE_PORT` (4099), refuses a busy port and stops only its own process.
- **Context:** the old lookup by port would have killed the :4010 API. **Source:** `fix/ci-local-smoke-port`.

### D-21 · 2026-12-06 · The 3-day run's API is untouchable (owner)
- Port 4010 and its database: no tests, scripts, restarts or PriceIL calls from the agent; read-only `/v1/health` and `/v1/status`
  only; demo APIs only on `:memory:`; one heavy process at a time. **Source:** owner instruction.

### D-22 · 2026-12-06 · Verification on the owner's go (owner, Revision 4) — superseded by D-24
- Nothing scheduled by the agent; every verification run, merge and tag on the owner's explicit go.

### D-23 · 2026-12-06 · Plan excluded from git — superseded by D-25
- `docs/WORK_PLAN.md` was kept in `.git/info/exclude`.

### D-24 · 2026-12-06 · Autonomy mode (owner)
- **Decision:** the agent works through the queue alone, merging into `main` (`--no-ff`, green local CI) and tagging where the plan
  says, and reports after each merge. It stops only for: owner accounts, money, legal judgement, store submissions, the GitHub
  remote; C6 and any `PRICE_FILES_MODE=on`; the NVDA pass; decisions the plan reserves for the owner. Reasonable defaults are made,
  written here and kept reversible. If memory runs out: pause at a clean point, commit, write a hand-off note.
- **Source:** owner instruction; WORK_PLAN Revision 5.

### D-25 · 2026-12-06 · Tool names allowed; plan committed (owner, Revision 5)
- Docs, the plan and commit messages may name the tools used. Kept: owner authorship, no co-author / "generated with" trailers,
  agent configuration never tracked. `docs/WORK_PLAN.md` is committed. **Source:** Revision 5.

### D-26 · 2026-12-06 · Private GitHub repository, two machines (owner, Revision 5)
- Development moves to a second machine through a private GitHub repository with hosted CI. Machine A keeps only the Phase 10
  3-day run. Hand-over docs in `docs/`; [STATUS.md](STATUS.md) is updated with every merge. **Source:** Revision 5.

### D-27 · 2026-12-06 · Repository treated as public for sensitive data (owner, Revision 5)
- **Decision:** no secrets, keys, real databases, backups, logs, session or personal data, or private portal credentials are ever
  committed; enforced by gitleaks (`.gitleaks.toml`) in a tracked pre-commit hook, in `scripts/hygiene.sh` and in the CI `secrets`
  job, plus a one-time history scan before the first push.
- **History scan, 2026-12-06:** all 141 commits (126 non-merge) on every branch: no secrets with the project config (the built-in
  rules alone flagged 3 false positives: fake test secrets and a code comment, now allowlisted with reasons); no forbidden path ever
  added except the two `.env.example` files; only made-up example e-mail addresses in content; only test passwords and Rami Levy's
  published public account. Push allowed.
- **Source:** Revision 5; [CONTRIBUTING.md](CONTRIBUTING.md#sensitive-data).

### D-28 · 2026-12-06 · No database transfer (owner)
- **Decision:** the new machine is built from the repository alone (SETUP.md, `scripts/setup-windows.bat`), starts in demo mode
  and syncs real data itself when needed (hours on the free plan). The 3-day-run data stays on machine A. Hand-over kit outside
  git: `.env` values typed by hand. (The agent's `.claude/` folder was part of the kit until D-32.)
- **Reversible:** yes. **Source:** owner, Part 2 answers.

### D-29 · 2026-12-06 · Git e-mail unchanged (owner)
- No history rewrite and no switch to the GitHub noreply address now; the owner may switch before the repository is ever public.
- **Source:** owner, Part 2 answers.

### D-30 · 2026-12-06 · Hand-over branch checked with lint, typecheck and test (owner)
- The documentation branch `docs/handover` merges after lint + typecheck + test locally; hosted CI runs the full workflow after
  the push. **Source:** owner, Part 2 answers.

### D-31 · 2026-12-06 · No separate roadmap file (default)
- [STATUS.md](STATUS.md) carries the plan at a glance with links into WORK_PLAN; a `ROADMAP.md` would duplicate both.

### D-32 · 2026-12-06 · Agent instructions in tracked Markdown (owner)
- **Decision:** `.claude/` stays untracked and is no longer copied between machines. Everything an agent needs is in tracked
  Markdown: [AGENTS.md](../AGENTS.md) (rules, autonomy mode, machines, memory, resuming, reporting) and
  [AGENT_SETUP.md](AGENT_SETUP.md) (installing the CLI, the local settings file, the Apple design plugin, a one-line local
  `CLAUDE.md` that points to `AGENTS.md`). The local hand-off files were folded into STATUS and AGENTS.md and deleted.
- **Consequences:** a fresh agent works from a clone alone; the hand-over kit outside git is only `.env`.
- **Source:** owner instruction.

### D-33 · 2026-12-06 · Setup on restricted networks and non-admin accounts: per-user routes, winget with a timeout (owner)
- **Context:** on machine B `winget install` hung with no end (download CDN blocked, or an elevation prompt that never appears)
  and the account was a member of Administrators without elevation. Node.js, pnpm and gitleaks were installed per-user by hand.
- **Decision:** `scripts/setup-windows.bat` reads the account from the SIDs in `whoami /groups` and probes `winget --version` (20 s)
  before any item. Node.js and gitleaks go through winget only when winget answers **and** the run is elevated; otherwise, and when
  a winget call fails or times out, they take the per-user routes of `scripts/setup-direct.ps1`: the portable Node.js LTS zip
  (SHA256 against `SHASUMS256.txt`) into `%LOCALAPPDATA%\nodejs`, the pinned gitleaks zip (pinned sha256 and the release checksums)
  into `%LOCALAPPDATA%\gitleaks`, each on the user PATH. Every winget call has a hard timeout (`GCMP_WINGET_TIMEOUT`, default
  600 s, ×4 for items 12 and 13) and is killed with its process tree on timeout; winget is then not called again in that run. The test
  list shows each item's route. `--no-winget` forces the per-user routes.
- **Default chosen (agent):** "not elevated" counts as non-admin even for a member of Administrators, so a normal UAC run also takes
  the per-user routes for Node.js and gitleaks: they never need a prompt and give the same tools. Items 12 and 13 (all-users, no
  per-user route) are still tried through winget for such an account and skipped for a standard user.
- **Reversible:** yes; one condition in `:PLAN_ROUTES`. **Source:** owner instruction; [SETUP.md](SETUP.md#restricted-networks-and-non-admin-accounts).

### D-34 · 2026-12-06 · Phase 12 starts with the non-UI foundation (default)
- **Decision (agent, autonomy mode):** `apps/mobile` becomes `@grocery/mobile` on Expo SDK 58 with only the platform layer: secure
  token storage, the saved state (last result and basket) in AsyncStorage in the web's format and keys, the API address from
  `EXPO_PUBLIC_API_URL`, and `createMobileServices()` over `@grocery/client`; 9 tests with in-memory fakes. No screens, no app entry
  and no `expo-location` yet: AGENTS.md requires the `apple-design` skill for UI work, and it is not installed on machine B. The app
  name in `app.json` is the neutral "Grocery Compare" until the owner names it; no bundle identifiers (they need the owner's accounts).
- **Reversible:** yes; the package is self-contained. **Source:** STATUS queue item 1, MOBILE_PLAN decisions, `apps/mobile/README.md`.

### D-35 · 2026-12-07 · A second accepted Apple design skill for UI work (owner)
- **Decision (owner):** besides `apple-design` (marketplace `tzzs/apple-design-skill`), the Anthropic directory plugin "Mobile App
  Design (iOS)" (UXKIN; skills `ios-screens`, `ios-flows`, `ios-review`) satisfies AGENTS.md's rule for UI work. Reason: the Claude
  desktop app has no `/plugin` dialog for `tzzs/apple-design-skill`, and `apple-design` is not in the plugin directory. Its optional
  UXKIN MCP server is not used. With neither skill loaded, still no UI work.
- **Update, same day:** `apple-design` was then installed on machine B from a terminal (`claude plugin marketplace add
  tzzs/apple-design-skill`, `claude plugin install apple-design@tzzs --scope user`; [AGENT_SETUP.md](AGENT_SETUP.md)) and loads,
  so the Phase 12 screens use it. "Mobile App Design (iOS)" stays an accepted fallback.
- **Reversible:** yes; one rule in AGENTS.md. **Source:** owner, in the Phase 12 screens session.

### D-36 · 2026-12-07 · The Expo app's navigation: expo-router with native tabs (default)
- **Decision (agent, autonomy mode):** the app entry is `expo-router` (`main: expo-router/entry`, routes in `apps/mobile/src/app`), the
  navigator Expo SDK 58 ships with. The three tabs (השוואה / סל / חשבון) use its `NativeTabs`: the system tab bar on iPhone (the
  current Liquid Glass control layer) and the platform bottom navigation on Android, with SF Symbols / Material Symbols. Each tab is
  a native stack with a large title; the store breakdown is pushed in the השוואה stack; location and clubs are `formSheet` routes of
  the root stack (detents 60 % / full, grabber, a "סיום" button), so any tab can open them. Packages at the versions in Expo's
  `bundledNativeModules.json`: `expo-router`, `expo-location`, `expo-localization` (its config plugin forces RTL in builds),
  `expo-symbols`, `expo-status-bar`, `expo-linking`, `expo-constants`, `react-native-screens`, `react-native-safe-area-context`.
  Chosen over React Navigation set up by hand because it is Expo's default and gives the native tab bar without extra code; the
  number D-35 that the task named for it went to the design-skill decision.
- **Reversible:** yes; the routes are thin, the screens and logic do not depend on the router beyond `router.push` and `Stack`.
  **Source:** MOBILE_PLAN section 3 (Screens), the HIG tab-bar, navigation-bar and sheet pages through the `apple-design` skill.

### D-37 · 2026-12-08 · Machine A runs only the Phase 10 3-day run; development on machine B (owner)
- **Context:** with the :4010 API running, machine A (6 GB) had about 500 MB free: too little for the test suite (about 2 GB free)
  or a typecheck (about 1.5 GB) without risking the run.
- **Decision:** machine A is dedicated to the 3-day run, its day checks and the Phase 10 finish. All Phase 11 and Phase 12 work,
  tests and builds happen on machine B. Phase 11 groundwork (code and tests on the layer branches) goes on before v1.1.0; nothing
  of it is merged into `main` before v1.1.0.
- **Reversible:** yes, after v1.1.0 is tagged. **Source:** owner instruction.

### D-38 · 2026-12-08 · Phase 10 3-day run restarted as run 2: 2026-12-08, 09, 10 (owner)
- **Context:** run 1's API was started as a background child of an agent session and stopped with it (log ends 17:57 Israel time on
  2026-12-06, no error or crash line, no crash in the Windows logs, machine asleep only from 19:01). Day 1 (2026-12-06) had
  passed; day 2 never ran.
- **Decision:** with the owner's go, the database was backed up (`backups/grocery-before-run2-20261208.db`) and the API restarted
  with the same settings, created through WMI so no session owns it ([RUNBOOK.md](RUNBOOK.md#starting-the-run-api)). The three
  days count from the restart: 2026-12-08 (passed: all four chains, Victory's first run), 09, 10. v1.1.0 follows day 3.
- **Consequences:** v1.1.0 moves from 2026-12-08 to 2026-12-10 at the earliest. Run 1's day-1 impact rows stay as a reference.
- **Source:** owner instruction.

### D-39 · 2026-12-08 · No promotion shortcut prices for weighted items in `store_prices` (default)
- **Context:** `store_prices` keeps weighted items per 100 g (the `price_cache` convention), but the Phase 10 promotion tables do not
  say per what weight a weighted item's promotion price is.
- **Decision (agent, autonomy mode):** the shortcut columns (`promo_price`, `club_price` and their ends and club) stay empty for
  weighted items; for the others they hold the best running single-unit offer (a unit price, or a percentage off the regular price,
  with no minimum quantity above 1 and no minimum purchase). The promotion tables stay authoritative for the comparison.
- **Reversible:** yes; one condition in `PriceFileRepository.recomputeShortcuts`. **Source:** design note, sections 2 and 5.

### D-40 · 2026-12-08 · `feature/11-layer1` takes `main` and `feature/10-transparency-promos` by merge, not rebase (default)
- **Context:** Layer 1 extends the Phase 10 adapters, which were not on its base (`0af6847`); rebasing a pushed branch needs a force
  push.
- **Decision (agent, autonomy mode):** `main` and then `feature/10-transparency-promos` were merged into `feature/11-layer1` (two
  merge commits, no history rewritten). Nothing is merged into `main` before v1.1.0; once v1.1.0 is merged, the Phase 10 commits are
  already on `main` and the branch merges (or rebases) without them. Nothing new was committed on `feature/10-transparency-promos`.
- **Found on the way:** `apps/e2e/scripts/ui-setup.d.mts` on `feature/10-transparency-promos` still declares `buildState` with two
  parameters while the accessibility spec passes three, so the e2e typecheck fails there; fixed on `feature/11-layer1` (`dfa9fce`),
  and the same one-line fix is needed on the Phase 10 branch before v1.1.0.
- **Reversible:** yes. **Source:** STATUS queue item 2, D-37.

### D-41 · 2026-12-08 · `PRICE_FILES_MODE` is `off` or `shadow` until the compare path exists (default)
- **Context:** the design note's flag has `off`, `shadow` and `on`; `on` makes the comparison read `store_prices` (section 7), which is
  not built, and needs the owner's agreement check (C6) first.
- **Decision (agent, autonomy mode):** the setting accepts `off` (default) and `shadow` only. Shadow needs PriceIL basket mode with the
  Phase 10 promotions on, whose target branches, store mapping and area coverage it reuses. With no eval baskets file, C3 measures 0
  and keeps every chain on PriceIL.
- **Reversible:** yes; `on` is added with section 7. **Source:** design note, sections 7 and 11.

### D-42 · 2026-12-08 · The compare path: which products a files store prices, and the response fields
- **Context:** section 7 joins basket products on `products.gtin`, but every product that enters the registry through PriceIL has no
  GTIN: PriceIL knows it by one barcode or by a group of barcodes. The response field `priceSource: 'files' | 'priceil'` has no value
  for demo data, and owner decision 6 shows the file's publish time, which the field does not carry. `/v1/status` already has a
  `prices` key (the background refresh).
- **Decision (agent, autonomy mode):**
  - A product's barcode at a files store is its GTIN, or else the one barcode PriceIL knows it by. A PriceIL group (several barcodes)
    has none and is priced through PriceIL at every store, as the note says of barcode-less products, until Layer 2 maps it.
  - A files store's lines look like exact PriceIL answers dated at the file's publish time, so ranking, staleness, promotions and
    clubs run unchanged. They are never written to `price_cache` and never queued for a PriceIL refresh.
  - Each option gets `priceSource` (`files`, `priceil`, or `null` for demo data) and `pricesPublishedAt`, with defaults; the web
    result version is 10. The store-detail page shows the one line of decision 6, and nothing else changes in the UI.
  - `/v1/health` gets `prices` as the note says; `/v1/status` calls the same block `priceFiles`. Both show, per chain, the source the
    checks give it, the failing checks, the newest C6 result, the stores and newest files, and the shadow differences: file price
    against the exact PriceIL price already in `price_cache` for the same store and barcode, with no PriceIL call. Health is degraded
    only when `PRICE_FILES_MODE=on` and a chain cleared by C6 and not pinned is on PriceIL.
  - The compare path is wired into the app but not into `main.ts`: it is used only with `on`, which stays unavailable (D-41).
- **Reversible:** yes. **Source:** design note, sections 7, 10, 11 and 12 (decisions 1 and 6).

### D-43 · 2026-12-08 · `pnpm prices:agreement`: what it reads and what a result changes
- **Context:** section 12 gives the command and says C6 gates a chain's first switch only.
- **Decision (agent, autonomy mode):** the command reads the database at `DATABASE_PATH` and never migrates it. It takes up to
  `--pairs` (store, barcode) pairs that PriceIL priced as exact and the store's file lists, from as few stores as possible so the
  request count stays small, and asks PriceIL once per store through its own rate-limited client (run it while the API is quiet).
  A pair counts only if PriceIL again prices it as exact under the same barcode. A pass records the C6 row and sets
  `agreement_passed_at` once; the chain's source then moves only through the daily pass and its green streak. A fail records the row
  and changes nothing else. `--dry-run` sends nothing and writes nothing; it is the only mode run by an agent.
- **Reversible:** yes. **Source:** design note, sections 6 and 12 (decision 3).

### D-44 · 2026-12-08 · Layer 2 groundwork on `feature/11-layer2`: the choices the note left open
- **Context:** the Layer 2 note (sections 1–8) on a branch from `feature/11-layer1`, before v1.1.0, with Layer 3 not built yet.
- **Decision (agent, autonomy mode):**
  - **Product index** = the canonical product's SQLite rowid: it only grows (products are never deleted), and a merged product
    maps to the product it was merged into.
  - **Learning:** products PriceIL brought in have no GTIN, so a chain's barcode is first looked up as a GTIN, then as an alias of
    the chain, then as PriceIL's `b:<barcode>` alias. A product found that way gets the chain's alias and keeps its name; its GTIN
    stays empty. The learner runs after every Layer 1 pass that applied a file (shadow mode), for the chains that applied one.
  - **Search normalization** applies to every product and query now, not only behind the flags: `search_text` is rebuilt once per
    normalization version at start (a few thousand rows). Section 9 gates only learning, segments and the area ranking.
  - **File-store map:** at every start the JSON seeds the table: each chain listed gets its `auto` pairs replaced, `manual` pairs
    win for their file store, and a broken or empty JSON keeps the last map. The promotions ingest and the price-file ingest read
    the map through the table.
  - **Segments** hold no `promotions` yet: the engine still reads promotions per request as today, and Layer 3 decides where the
    engine-ready form lives. The promotion and club flags come from Layer 1's shortcut columns.
  - **Events:** `SegmentIndex` handles the section 5 events and is tested, but nothing emits them in the running API yet: snapshots
    exist only once Layer 3's `FAST_ENGINE` is on (section 9).
  - **`pnpm prices:eval-overlap`** reads a database a shadow run filled from the portals instead of downloading files itself:
    no network and no second download path.
- **Reversible:** yes. **Source:** docs/PHASE11_LAYER2_DESIGN.md, sections 1–9.

### D-45 · 2026-12-08 · Layer 3 stage A on `feature/11-layer3`: the fast path, its pack sizes and its golden tests
- **Context:** the Layer 3 note asks for a fast path proven identical to the classic one (R5) before any speed work. Three choices
  were open; the owner accepted the recommended defaults on 2026-12-08.
- **Decision (owner, defaults accepted):**
  - **One store set.** The golden tests and the shadow comparison use the same bounded store set on both paths (`areaStores`,
    `REFRESH_STORES_PER_AREA`, 40 by default). 300 stores is a speed measurement (R1), not a golden setting.
  - **Pack sizes from local data.** A name-matched item's pack size is read from `pack_sizes` (PriceIL product-details answers,
    kept), then from the chains' files (`chain_items`, never a weighted item or an internal code), then from the name. The classic
    path asks PriceIL only for what is still missing and keeps the answer; the fast path never asks on the request path and looks
    the missing ones up in the background, at background priority.
  - **Three stages** on `feature/11-layer3`, `FAST_ENGINE=off` by default, with a check-in with the owner after stage A: A proves
    the results match; B builds the snapshot and slice reads and the speed rows; C adds shadow mode, per-chain control and status.
- **Decision (agent, stage A):**
  - **The fast path is the classic gathering code in local mode**, not a second implementation: no basket compare call, no
    per-store fetch, no product-details call. A store the cache does not fully know is pending and queued for the refresh at
    priority 0, so the answer is partial (R3). The engine inputs are then the same by construction, and the golden corpus checks the
    rest.
  - **Fallback:** any error, or an answer later than `FAST_ENGINE_DEADLINE_MS`, sends the request to the classic path. The service
    counts fast answers and fallbacks (`fastStats`); reporting them in health waits for stage C.
  - **`FAST_ENGINE` is `off` or `on`** in stage A; `shadow` and `FAST_ENGINE_CHAINS` come with stage C.
  - **The golden corpus** is generated by a seeded function in the test, not a checked-in file: 300 cases over basket sizes 1, 3,
    25 and 50, the three ranking modes, clubs on and off, radii of 1, 3, 5 and 10 km and four times (now, before and after the
    promotions, past the 36 h file age). The promotion search is bounded by states only in it (section 3).
- **Reversible:** yes (`FAST_ENGINE=off`). **Source:** docs/PHASE11_LAYER3_DESIGN.md, sections 1, 5, 8 and 9.

### D-46 · 2026-12-08 · Layer 3 stage B on `feature/11-layer3`: area snapshots, the search bound, the speed rows
- **Context:** the owner approved stage A and asked for stage B (snapshot and slice reads, the deterministic search bound, the R1–R2
  speed rows) on 2026-12-08. Stage C (`shadow`, `FAST_ENGINE_CHAINS`, health and status) is not started.
- **Decision (agent, stage B):**
  - **Snapshots hold exact rows, not Layer 2's segments.** `AreaSnapshots` (`apps/api/src/compare/snapshots.ts`) keeps, per store,
    the `price_cache` rows and file prices the fast path read for it, as read. Layer 2's float32 segments lose precision (float32
    prices, times in seconds, no item codes), so the engine inputs would differ from the classic path's and the golden corpus could
    not be exact. Segments stay for memory-bound uses later.
  - **Read-through, keyed by area.** An area is the 0.01° cell plus the radius (`areaKey`); stores are shared between areas. What
    is not held is read in one prepared `json_each` query per table and kept; a repeat comparison reads no database
    (`meta.snapshotAgeMs` is the area's age then, null when anything was read). Areas are dropped when idle past
    `SNAPSHOT_IDLE_MINUTES` (120) and least recently used first above `SNAPSHOT_MEMORY_MB` (256, estimated at 220 bytes per row);
    the area in use is never dropped, and a store's rows go with the last area holding it.
  - **Invalidation by events.** `price_cache` writes, file applies (full and delta) and file cleanup emit "these stores' prices
    changed" (`apps/api/src/prices/change-events.ts`); the snapshots drop those stores. A read in flight when its store changes keeps
    nothing and is answered from a fresh read (generation counters).
  - **More stores on the fast path: `FAST_ENGINE_STORES` (default 300).** The nearest `REFRESH_STORES_PER_AREA` (40) behave as in
    stage A; stores 41–300 are counted only when fully known locally, and are never pending, queued or refreshed, so they add no
    PriceIL load. The golden corpus sets `FAST_ENGINE_STORES=40`, so both paths see the same store set (D-45). **For the owner:** with
    the default 300, `FAST_ENGINE=on` can list a store further out that the classic path does not look at; the stage C shadow
    comparison must run with 40 (or compare only the shared stores).
  - **Two-step evaluation.** The engine's `evaluateStore` is split into `priceStore` (totals, promotions, score) and the detail;
    in fast mode every store is priced and only the stores the ranking shows or compares against (`storesToDetail`: top N full, top
    N partial, the cheapest, the nearest precise store) get the per-line detail. Same list, checked by a property test.
  - **The search bound is states only on the fast path** (`PROMO_MAX_STATES`, no `PROMO_MAX_MILLIS`): the same answer on every
    machine (design section 3). When the bound is hit the store's `optimal` is false, as on the classic path, and a warning is logged.
  - **Stream (R2):** the fast path first prices every store, sends the most promising full store as a `progress` event, yields one
    event-loop turn so it is written, then builds the whole answer (`done`).
  - **Preparation:** `POST /v1/areas/prepare` (existing route) now also builds the area's snapshot in the background; at start-up the
    10 areas compared most in the last 7 days (`compare_log`) are prepared. Both do nothing with `FAST_ENGINE=off`.
  - **Also:** `canonicalize` reads all ids in one query; the median of borrowed prices is computed once per product; the cache-path
    line building uses maps. The classic path's answers are unchanged (the golden corpus and the full API tests pass).
  - **Measurement in process:** `pnpm --filter @grocery/api engine:measure` builds the synthetic area in its own process instead of
    `measure.mjs --synthetic-area` (design section 6): the fast path needs a PriceIL-shaped basket source with a filled cache, which
    the mock demo provider does not have. No network, `:memory:` only.
  - **Promotions are not held in the snapshot** (yet): the classic path reads them with SQL whose row order is not fixed, and a
    different order could change the optimiser's tie-breaks. They cost about 7.5 ms per warm request.
- **Issues met (fixed):** the golden run first hung, because the PriceIL client's keyless limit (18 per minute) spun with the
  tests' no-op sleep (the synthetic area now passes a high limit); a memory-cap expiry dropped the area being used (now never);
  the stream's first event arrived with the whole answer until the first pass and the event-loop yield were added.
- **Measured** (development machine, not A: 12 logical CPUs, Node 26.14, Windows 11, idle, alone; 50 items × 300 stores unless
  stated; p50 / p95 ms, n = 40–60):
  - fast, warm snapshot: 41.9 / 49.4 — **R1 met**;
  - fast, cold (slice read): 73.8–77.4 / 96.5–108.1 over three runs — **R1 at the limit, not reliably met**;
  - classic, 40 stores: 19 / 22.1; fast 3 items warm: 9.5 / 11.8; classic 3 items: 5 / 7.4;
  - stream first store: 41.8 / 56.4, whole answer 45.9 / 63.8 — **R2 (first store ≤ 30 ms) not met**;
  - snapshot memory 4.5 MB for 300 stores × 60 products; building the synthetic area about 2.4 s.
  Progression for the 50 × 300 fast p50 / p95: 124 / 137 (stage A code) → 99 / 125 (median once) → 85 / 112 (detail only what is
  shown) → 51 / 60 (warm snapshot) → 41 / 50 (one-query `canonicalize`, map-based line building).
- **Not done / next:** R2 needs about 12 ms less before the first store; the largest remaining costs per warm request are the
  promotion read (~7.5 ms) and building the cache lines (~8 ms). Proposed: hold promotions in the snapshot in a fixed order, and
  check the golden corpus still passes (the order question above). The cold p95 would gain from the same. Stage C is not started.
- **Reversible:** yes (`FAST_ENGINE=off`; with it off the snapshots are not created). **Source:** docs/PHASE11_LAYER3_DESIGN.md,
  sections 3, 4 and 6.

### D-47 · 2026-12-08 · Layer 3 stage C on `feature/11-layer3`: shadow mode, per-chain control, health and status
- **Context:** the owner asked for stage C on 2026-12-08, and for a separate findings file with the test environment
  (docs/PHASE11_LAYER3_FINDINGS.md). The two stage B questions (the R2 gap, `FAST_ENGINE_STORES` = 300) were not answered, so stage
  C takes the choices below, which work either way.
- **Decision (agent, stage C):**
  - **`FAST_ENGINE=shadow`.** The classic path answers every request. For a sample (`FAST_ENGINE_SHADOW_RATE`, 0.1), the fast path
    runs after the answer is ready, from local data only, with **no side effect**: no `compare_log` row, no fetch job, no background
    pack-size lookup, no PriceIL call. It runs on **the classic path's store set** (the nearest `REFRESH_STORES_PER_AREA`, whatever
    `FAST_ENGINE_STORES` says) and on every chain, so the two answers can be compared whole, as the golden corpus does. At most one
    shadow run at a time; a sample taken while one runs is counted as skipped.
  - **Verdicts:** same, different, skipped (either answer partial, or a price changed between the two runs) or error. A difference
    is logged as a warning with the path of the first difference (`$.options.0.finalTotal`, never the values), the 0.01° cell and
    radius (not the location sent), the product ids and quantities, the mode, `topN`, the number of clubs, the time, and whether
    either answer hit the promotion search bound. Counted in `/v1/health` (`snapshots.shadowDifferences`). Any difference blocks
    moving to `on` (design section 5).
  - **`FAST_ENGINE_CHAINS`** (`all`, or chain keys / chain ids): the fast path answers the named chains' stores from local data;
    other chains' stores in the same comparison are gathered as on the classic path (fetched from PriceIL when not cached, within
    the compare budget), and the results are ranked together. With a subset the fast deadline is `FAST_ENGINE_DEADLINE_MS +
    COMPARE_BUDGET_MS`, since PriceIL may be waited for. With every store known locally a subset gives the classic answer (tested).
  - **`pnpm prices:pin -- --chain <key> --source priceil|auto`** (design section 8): `priceil` pins the chain to PriceIL (the daily
    checks no longer move it), `auto` hands it back to the checks. The compare paths read the chain's source per comparison, so a pin
    takes effect at the next one, with no restart. Pinning to files is not offered. It writes the real database only when the
    owner runs it; it was run here only for its usage message.
  - **Health (`/v1/health` → `snapshots`, null with `off`):** engine, chains, areas, stores, size and cap, paused and for how long,
    the oldest area's age, the hit rate, fast answers, fallbacks and the last fallback's kind (`deadline` or `error`, never the error
    text), the shadow rate and counts. **Degraded** when the snapshots have been paused for more than 10 minutes; never because
    they are cold.
  - **Pause:** while the V8 heap is above 80 % of its limit, the snapshots keep nothing new (reads still answer, from SQLite as
    the classic path does). Layer 2 has no memory-pressure guard to reuse, so it is the heap statistics.
  - **`/v1/status` → `fastEngine`:** the health block plus the areas held, most recently used first, each with an **opaque id**
    (a hash of the area key), radius, stores, rows, age and idle time. The design note lists "key"; the key is a 0.01° cell of a
    user's location on a public endpoint, so it is not shown. **For the owner:** say if the key itself is wanted.
  - **Not done from the design note, on purpose:** invalidating snapshots on a chain source change or a registry merge. The
    snapshots hold rows per store and source, and the source and the canonical product ids are decided per comparison, so neither
    change can serve a wrong row.
- **Issues and edge cases met:** a fast answer given before the classic path ever ran in an area, or right after a pin brought
  PriceIL name matches into a chain, can differ from the classic answer until the background pack-size lookup lands (D-45: the
  fast path never asks PriceIL while answering). Shadow runs after the classic answer, so it does not see this. Two tests first
  failed for this reason and were reordered (findings section 4).
- **Measured:** the speed rows after stage C are unchanged within noise (warm p95 52.8 ms, cold 96.1 ms, stream first store p95
  59.1 ms; findings section 4).
- **Reversible:** yes (`FAST_ENGINE=off`; `prices:pin --source auto`). **Source:** docs/PHASE11_LAYER3_DESIGN.md, sections 5, 7, 8
  and 9.

### D-48 · 2026-12-08 · Layer 3: the owner's answers after stage C, promotions in the snapshot, R2
- **Decision (owner, 2026-12-08):**
  1. Close the R2 gap by holding promotions in memory, with an order that cannot drift from the classic path; re-run the
     measurements and the findings.
  2. `FAST_ENGINE_STORES` stays at 300.
  3. `/v1/status` keeps the hash of the area key (no user location on a public endpoint).
  4. Rollout approved: `FAST_ENGINE=shadow` on the real API for 7 days with zero differences, then `on`. It needs Layer 3 merged
     and deployed (after v1.1.0, D-40). The switch is a configuration change on the real API, which the agent does not touch.
- **Decision (agent):**
  - **One fixed promotion order on both paths.** The classic query (`PromotionRepository.forStores`) now has `ORDER BY store,
    promotion key, barcode`; before, the order came from SQLite's plan. The snapshot builds the same order in memory (keys and
    barcodes are ASCII, so a plain sort is SQLite's binary order). The golden corpus passes on the new order.
  - **Promotions in the snapshot:** per store, the promotion file's publish time and, per asked barcode, the promotions listing it,
    whatever their dates. Each comparison filters dates and file age in memory, with the same text comparison as the SQL. A store's
    promotions are dropped when its promotion file is replaced or fails (`replaceStoreFile`, `recordFailure` now emit the change
    event). Area preparation and warm-up load them too.
  - **The first streamed store when no store carries the whole basket:** before, nothing was sent early, and the client waited for
    the whole answer. Now the partial store the list would lead with is sent (fewest missing items, then the mode's estimate).
  - **The fast path waits for the first event to leave** (the write callback, at most 20 ms) before pricing the rest. A 30–40 KB
    event could otherwise leave together with the whole answer.
  - **Same results, less work:** `branchKey` memoized; `toEnginePromos` finds products by barcode instead of scanning each
    product's barcodes for each promotion (same order); `cleanName` and `parseSize` memoized per item name within a comparison.
  - **Measurement fix:** the stream row's client now runs in a worker thread. On the API's own event loop it could read the first
    event only after the server finished the whole answer, which overstated the stage B and C first-store times by about 14 ms.
- **Measured** (3 runs; details in the findings, section 5): first store p50 18.5–20.2 / p95 22.4–24.5 ms (**R2 met**); fast warm
  p95 43.6–44.3 ms (R1 met); fast cold p95 100.6–102.3 ms (**R1 cold just over**: the cold read now includes promotions);
  snapshot 5.9 MB for 300 stores.
- **Reversible:** yes (`FAST_ENGINE=off`). The classic query's `ORDER BY` stays: it only fixes an order that was unspecified.

### D-49 · 2026-12-08 · The app's map behind a map provider; OpenStreetMap the default, Google Maps when keyed (owner)
- **Context:** the phone app's results map used `react-native-maps` directly: Apple Maps on iOS, Google Maps on Android, so an
  Android development or store build needed a Google Maps key the owner does not have yet. The owner asked for the map to sit
  behind an abstract provider with Google Maps and OpenStreetMap implementations, OpenStreetMap active by default so it works
  without a key, Google Maps kept selectable. (Numbered D-49 because D-39 to D-48 are taken on the Phase 11 layer branches.)
- **Decision:** `apps/mobile/src/maps/`: an abstract `MapProvider` class (initialization through `availability(env)`; rendering,
  markers and camera through its `Surface` component, a controlled `region` plus `markers` drawn by the caller's `renderMarker`;
  the shared `regionAround()` camera fit; lifecycle through `dispose()` and unmount). `OpenStreetMapProvider` draws the
  tile.openstreetmap.org tiles as React Native images with Web Mercator maths of our own, so it needs no SDK and no key and works in
  Expo Go; it shows "© OpenStreetMap contributors" and sends a User-Agent naming the app (the tile policy). `GoogleMapsProvider`
  uses `react-native-maps` with `PROVIDER_GOOGLE` and is available only with a key for the platform in the build (never in Expo
  Go, where a development build cannot be told apart). `MAP_PROVIDER` (default `osm`) chooses; an unknown value or an unavailable
  Google Maps falls back to OpenStreetMap with the reason logged once. The keys (`GOOGLE_MAPS_ANDROID_API_KEY`,
  `GOOGLE_MAPS_IOS_API_KEY`) come from the environment at build time and are passed to `react-native-maps`' config plugin by
  `app.config.ts` itself, not through the public `plugins` list, so they reach only the native project (checked: 0 occurrences of
  a test key in `expo config --type public` and `--type prebuild`). Scope is the phone app: the web's map
  (`apps/web/src/components/ResultsMap.tsx`) already draws OpenStreetMap tiles with Leaflet and needs no key.
- **Consequences:** iOS no longer draws Apple Maps (not one of the providers; it could be a third). tile.openstreetmap.org suits
  development and light use only: before a store release with many users, `MAP_OSM_TILE_URL` should point at a tile provider of the
  owner's choosing, or the app switches to Google Maps. A Google Maps key in a mobile app can be read out of the binary; it must be
  restricted in Google Cloud to the app id. The two surfaces are not yet seen on a phone (the owner's phone run).
- **Checks (2026-12-08, machine B):** 24 new tests in `apps/mobile/src/maps/` (10 provider and settings, 5 tile maths, 4
  `app.config.ts`, 5 integration from the build settings to where each marker falls on the tiles, including a check that only
  `google-surface.tsx` imports `react-native-maps`); mobile 69 tests, typecheck, Metro bundles for iOS and Android, `expo config`
  with a test key, local CI lint / typecheck / test and hygiene all passed. Found on the way: listing the plugin in `plugins` put
  the key into the public config embedded in the app, hence the direct call; `extra.maps.osmTileUrl: null` came out of `expo config`
  as `{}`, so an unset value is now left out. Not run: the surfaces on a phone, `expo prebuild` or an EAS build with a real key
  (no key yet), and the web (unchanged).
- **Reversible:** yes; one setting (`MAP_PROVIDER`), and the screen does not depend on either provider.
  **Source:** owner instruction (2026-12-08); `react-native-maps` 1.29.11's config plugin; Expo's public-config filter in
  `@expo/config` 58 (removes `mods`, `_internal`, `ios.config`, `android.config`).
