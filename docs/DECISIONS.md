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
