# Phase 13 design: prices, promotions and club prices for Yohananof and Tiv Taam

Status: design note, 2026-12-22, third revision. Every statement about the code refers to `main` at commit `2434cc3`. No code, data
or other document was changed for this plan. **Implementation has not been approved yet.**

How to read it:
- **[FIXED]** marks a line that corrects or sharpens the plan's first version. **[NEW]** marks something the first version did not have.
- §1 holds facts only, each with its source. Anything uncertain is in §4, with a way to verify it.
- "Step 0" to "Step 9" are this plan's steps. They were called phases in the first version and are renamed because the
  repository already uses Phase 10, 11 and 12 for other work.

## 0. What changed since the first version

| # | Change | Where |
|---|---|---|
| 1 | The app's own parser was run on a real Yohananof branch. It keeps 1,294 of 1,407 promotions and 13 of the 14 club deals. | §1.3 |
| 2 | Yohananof's loose produce has item codes shorter than 4 digits. The app drops those items today, and a smaller branch could have its whole price file rejected. A tested fix is in the plan. | §1.3, Step 5 |
| 3 | Turning a chain on applies its **public** promotions at once, because a missing `promo_on_top` counts as "yes". Both chains now start with `promo_on_top: false`. | §1.4, Step 2 |
| 4 | One failing chain makes the daily run repeat every hour for **all** chains. | §1.4, Step 1 |
| 5 | An HTML page returned instead of a file would be stored as "no promotions" without an error. A guard is added. | §1.4, Step 1 |
| 6 | The Docker image does not contain the store mapping file, so a container reads no promotions for any chain. | §1.4, Step 9 |
| 7 | Files that the first version missed: `CHAIN_WORDS`, the match-rate test, and a test that lists the hourly chains. | §1.4, Steps 1–3 |
| 8 | Every step now has exact files, acceptance checks and a rollback. | §2 |
| 9 | Two steps need the owner in person: the PriceIL agreement check, and any switch to file prices, which does not exist in the code yet. | Step 5 |
| 10 | The chain key is `yochananof`, matching the name the app already uses. | Step 2 |
| 11 | A separate step updates every project document this work affects, including the ones that still call the repository private. | Step 8 |
| 12 | A step removes every chain without club support, from the whole app and the API. | Step 6, §1.7 |
| 13 | A step goes over all the code and deletes dead code. | Step 7 |
| 14 | R5, R6, R12 and R14 are narrowed or answered. R15–R37 are new. | §4 |

---

## 1. Verified facts

### 1.1 Where and how the two chains publish

| Fact | Yohananof | Tiv Taam | Source |
|---|---|---|---|
| Legal name in the official list | מ. יוחננוף ובניו (1988) בע"מ | טיב טעם רשתות בע"מ | Consumer Protection Authority list, gov.il page `cpfta_prices_regulations` (updated 22.12.2026) |
| Portal | `url.publishedprices.co.il` (NCR "Cerberus"), the same portal as Rami Levy | same | same list |
| Public user name | `yohananof` (lower case) | `TivTaam` | same list |
| Password | none (leave the field empty) | none | same list |
| Chain id | `7290803800003` | `7290873255550` | file names on the portal (seen 2026-12-22) |
| Sign-in works with these users | yes | yes | signed in and out in a browser, 2026-12-22 |
| File name pattern | `<Kind>7290803800003-000-<3-digit store>-YYYYMMDD-HHMMSS.gz` | `<Kind>7290873255550-000-<3-digit store>-YYYYMMDD-HHMMSS.gz` | portal file lists, 2026-12-22 |
| Sub-chain in file names | `000` | `000` | same |
| Files in the account's list | 4,026 | 1,558 | same |
| Example PromoFull that day | branch 001, published 00:41, 106 KB | branch 002, published 00:40, 352 KB | same |
| Hourly `Price` files exist | yes | yes | same |
| Branches in PriceIL's list **[NEW]** | 50 | 53 | repository, `docs/CLUBS_DATA.md` |

### 1.2 Yohananof file contents (raw files opened)

Source: `PromoFull7290803800003-000-020-20261213-004033.gz` and `PriceFull7290803800003-000-020-20261213-004033.gz` (branch 020,
2026-12-13), from the public GitHub repository `danielrosehill/Jerusalem-Supermarket-Prices-Snapshot-1226`.

**PromoFull**
- UTF-8 with BOM, root element `Root`, 1,407 promotions.
- Promotion fields: `PromotionUpdateTime`, `AllowMultipleDiscounts`, `PromotionID`, `PromotionDescription`,
  `PromotionStartDateTime`, `PromotionEndDateTime`, `PromotionStartHour`, `PromotionEndHour`, `PromotionDays`, `RedemptionLimit`,
  `MinNoOfItemOffered`, `ClubID`, `IsGiftItem`, `AdditionalIsCoupon`, `AdditionalRestrictions`, `Remarks`, `Groups`.
- Structure: `Groups/Group` (`GroupID`, `MinPurchaseAmount`, `DiscountType`) → `PromotionItems/PromotionItem`.
- Item fields: `ItemCode`, `ItemType`, `RewardType`, `MinQty`, `MaxQty`, `DiscountRate`, `DiscountedPrice`,
  `DiscountedPricePerMida`, `bIsWeighted`.
- `ClubID`: `0 - כלל הלקוחות` × 1,393 and `1 - מועדון עובדים` × 14. No `&` or `|` conditions like Rami Levy's.
- The 14 code-1 promotions are described as club deals ("מבצע מועדון …"), valid 2026-12-01 to 2027-01-02, none a coupon.
- **[NEW]** The hour and day fields are empty in all 1,407 promotions, and no `PromotionID` repeats.

**PriceFull**
- UTF-8 with BOM. Header: `ChainID`, `SubChainID` = `000`, `StoreID` = `020`, `BikoretNo`.
- `Items/Item`: `PriceUpdateTime`, `ItemCode`, `LastSaleDateTime`, `ItemType`, `ItemName`, `ManufactureName`,
  `ManufactureCountry`, `ManufactureItemDescription`, `UnitQty`, `Quantity`, `UnitOfMeasure`, `bIsWeighted`, `QtyInPackage`,
  `ItemPrice`, `UnitOfMeasurePrice`, `AllowDiscount`, `ItemStatus`.
- 11,750 items, with no repeated code.
- **[NEW]** `ItemType` is 1 on 11,159 items, all with codes of 8 digits or more, and 0 on 591 internal items.
- **[NEW]** 837 items are weighted. On every one `ItemPrice` equals `UnitOfMeasurePrice` with unit "1 kilogram", so the published price
  is per kg, as the app already assumes.

### 1.3 [NEW] The app's own code run on that branch

The parsers of `main` were run locally on the two Yohananof files, and on Rami Levy branch 001 files of the same day as a reference.
The evaluation time was set to 2026-12-13 10:00 Israel time.

**Promotions (`parsePromoFull`, unchanged)**

| | Yohananof 020 | Rami Levy 001 |
|---|---|---|
| Promotions in the file | 1,407 | 2,521 |
| Kept | 1,294 (92 %) | 1,999 (79 %) |
| Skipped: coupon | 23 | 338 |
| Skipped: more than one group | 57 | 49 |
| Skipped: weighted bundle | 33 | 127 |
| Skipped: club condition | 0 | 8 |
| Club promotions kept | 13 of 14 | 7 of 19 |

- The one Yohananof club deal that is skipped has two groups ("over ₪100, for club members").
- All 57 Yohananof promotions with reward type 0 are the 57 multi-group ones, so type 0 costs nothing extra.

**Prices (`parsePrices`, `toPriceRecord`, `fileChecks`)**

| | Yohananof 020 | Limit in `fitness.ts` |
|---|---|---|
| Valid items | 11,675 of 11,750 = **99.36 %** | F1: at least 99 %, or the file is rejected |
| Eval-basket barcodes found | 90.2 % of 122 | C3: at least 75 % |
| Median price ratio to Rami Levy 001 (6,090 shared barcodes) | 1.00 | C4: 0.7 to 1.4 |

- All 75 invalid items have codes of 1–3 digits, which `ITEM_LIMITS.codeDigits` (4–14) refuses. 68 of them are weighted, mostly loose
  produce: carrots `343`, red potatoes `344`, courgettes `473`.
- The promotion parser refuses such codes too (`itemOf` in `parse.ts`). In this file that affects 1 of 4,339 promotion item rows.
- Padding internal codes to 4 digits through the existing `normalizeItem` hook makes all 11,750 items valid, with no two codes
  colliding. This was tested on this file only.

### 1.4 The app today (repository facts, `main` at `2434cc3`)

**What already works for any chain**
- Club prices are supported for Shufersal, Rami Levy, Carrefour and Victory (`data/clubs.json`, `docs/CLUBS_DATA.md`). Both new
  chains are already listed there under the same chain ids, with `has_club_data: false`.
- `parseClub` (`parse.ts`) turns `"<code> - <label>"` into club `<code>`. The parser reads `PromotionItem`, falling back to `Item`.
- What the parser skips and counts **[FIXED: complete list]**: coupon, gift (100 % off), more than one group, a real time window,
  weighted bundle, unsupported or empty reward type, a club condition it cannot check (`&`, code 3, or several different club
  codes), ended, invalid.
- The reader handles gzip or plain, UTF-8 with or without BOM, UTF-16 and windows-1255 (`xml.ts`).
- Brand colours and names for both chains exist in `data/chains.json`. The clubs screens in the web and mobile apps are filled from
  `GET /v1/clubs`. Promotions, prices and store maps are stored by chain id, so **no database migration is needed**.

**Where the four chains are hard-coded**

| File | What |
|---|---|
| `apps/api/src/transparency/adapters.ts` | `ChainKey`, `CAPABILITIES`, `CHAIN_IDS`, `createAdapter`; in `RamiLevyAdapter`, the user `RamiLevi` and the search `${kind}${chainId}-001-<store>` |
| `apps/api/src/transparency/stores.ts` **[NEW]** | `CHAIN_WORDS`: the chain's own name, removed before branch names are compared |
| `apps/api/src/transparency/stores.test.ts` **[NEW]** | `SPIKE_RATE`: the lowest allowed store-match rate per chain |
| `apps/api/src/transparency/adapters.test.ts` **[NEW]** | one test expects exactly `rami_levy` and `victory` to have hourly price files |
| `apps/api/scripts/transparency-stores.ts` | `CHAINS` (id → name) |
| `apps/api/scripts/transparency-impact.ts` | `CHAIN_NAMES` |
| `apps/api/scripts/prices-agreement.ts`, `prices-pin.ts` **[FIXED]** | usage text only; they already accept every key in `CHAIN_IDS` |
| `apps/api/src/config/env.ts`, `.env.example`, `README.md` | defaults and descriptions of `TRANSPARENCY_CHAINS`, `PRICE_FILES_CHAINS`, `FAST_ENGINE_CHAINS` |

**Behaviour that matters when a chain is added [NEW]**
1. **Public promotions start with the env switch.** `ClubCatalog.promoOnTop` returns "yes" unless `clubs.json` says
   `promo_on_top: false`. A chain added to `TRANSPARENCY_CHAINS` therefore gets its public promotions applied, whatever
   `has_club_data` says. `has_club_data` controls club prices only.
2. **`promo_on_top: false` works as a dry run.** Files are downloaded, parsed, stored and reported, but `applyClubPricing` applies none
   of the chain's promotions. Prices do not change, but a branch with no
   current file shows the "מבצעים לא עדכניים" badge, so do the dry run on a test instance.
3. **`has_club_data: true` without the env switch is harmless.** It is ignored with a warning in the log.
4. **One failed chain repeats the run for all.** `TransparencyScheduler.tick` saves the day only when every chain succeeded. Otherwise
   the whole run, all chains included, starts again after an hour. `lastRunDay` in `/v1/health` stays on the old day meanwhile. The price-file
   scheduler does the same when a chain's file list cannot be read.
5. **A wrong file search looks like that failure.** If the search finds nothing, every branch counts as failed and so does the chain.
6. **A missing store mapping looks like success.** With no mapped branch the chain reports `ok: true` with `stores: 0`.
7. **A web page instead of a file looks like an empty file.** `parsePromoFull` returns zero promotions and no error for an HTML page
   (tested), and `runChain` then replaces the branch's stored promotions with nothing. Price files are safe, because F1 rejects them.
8. **Sessions are not shared.** Each adapter object signs in for itself and reuses its session for 20 minutes. `main.ts` creates
   separate adapters for promotions and for prices, and chains run in parallel. Three chains on this portal mean three parallel
   sessions, and six separate sign-ins a day once price files are on.
9. **Files are read once, at start:** `clubs.json`, `transparency-stores.json` and the env. A change to any of them needs a restart.
10. **An unknown key in `TRANSPARENCY_CHAINS` is ignored**, with only a log warning.
11. **Docker:** `apps/api/Dockerfile` copies only `clubs.json` and `popular-baskets.json` into the image. The mapping's default path then
    points at a file that is not there, and the code's answer to that is "no promotions are fetched", for all chains. The same is true
    of `eval-baskets.json`, which check C3 needs.

**Prices and the price source**
- `PRICE_FILES_MODE` accepts only `off` and `shadow` **[FIXED]**. Comparing on file prices (`on`) is not offered in `main`.
- The agreement check C6 (`pnpm prices:agreement`) is reserved for the owner (`AGENTS.md`), calls PriceIL, and needs at least 30
  comparable pairs.
- Phase 10's "step 0" (`docs/TRANSPARENCY_NOTES.md` §6) checked that PriceIL shows the regular price. For Rami Levy the evidence is
  thin (3 priced items), as the document itself says.

**Project rules that apply** (`AGENTS.md`, `docs/CONTRIBUTING.md`) **[NEW]**
- One branch per unit of work, files added by name, no `Co-Authored-By` or "Generated with" lines.
- Data comes only from PriceIL and the official transparency portals, never from the chains' own websites.
- `docs/CONTRIBUTING.md` names Rami Levy's public account as the only portal login allowed in the repository. That line has to be
  extended before the two new user names are used in code. Both are
  public accounts from the ministry's list, with no password.

### 1.5 [NEW] Published findings of others (read, not reproduced)

These are other people's public reports. They agree with each other, but nobody here opened the raw files behind them.

| Finding | Source |
|---|---|
| Tiv Taam, branch 14: 2,729 promotions. `1 - המועדון החדש` × 1,681, `0 - כלל הלקוחות` × 1,048 | `almog520/SuperFreeTracker`, `docs/generated/explore-promos.md`, 2026-12-13 |
| Tiv Taam, a Bat Yam branch: 1,387 of 2,259 promotions are club-only | same repository, `explore-day.md`, 2026-12-14 |
| Tiv Taam, branch 14: 25,428 of 33,633 item rows have **no reward type**. The largest samples are managed coupons over 11,564 items each. Some are real club deals such as "second at 60 %" | `explore-promos.md` |
| Yohananof, branch 73: 1,482 promotions, 14 with code 1 and the same label as branch 20 | `explore-promos.md` |
| Yohananof, branch 015 (2026-11-15): only 7,235 items | `Ymerkin/Grocery-Blueprint`, `data/stores/yochananof--015.json` |
| Store lists: Tiv Taam 54, Yohananof 52. **Both show sub-chain `001` for every store**, while the file names use `000` | same repository, `data/directories/` |
| Yohananof's store list: the city is `0` for all 52 and the address is missing or "unknown" for 27 | same |
| Pick-up and picking sites listed as stores: Yohananof 146, 150, 152; Tiv Taam 502–523 (7 sites) | same |

### 1.6 Limits of this research (2026-12-22)

- The research machine could not reach `url.publishedprices.co.il` from its command line. A browser
  could sign in and list files, but not read a downloaded file.
- **No raw Tiv Taam file was opened.** The repository's test suite was not run either, because that needs its packages installed.

### 1.7 [NEW] Chains without club support (repository facts)

- `data/clubs.json` lists 31 real chains. Four have club data today. With Yohananof and Tiv Taam there are 6, so **25 chains are
  removed**.
- By the branch counts in `docs/CLUBS_DATA.md`, that is 1,038 of 1,968 branches (53 %). The 6 that stay have 930.
- Among the 25: Super-Pharm 311 branches, Netiv HaHesed 91, Good Pharm 86, Super Sapir 81, Machsanei HaShuk 72, City Market 71, Osher
  Ad 24, Hazi Hinam 12.
- **Every store enters through one place:** `PriceIlProvider.fetchSnapshot` reads all chains and stores from PriceIL, `StoreSync` writes
  them to the `stores` table, and every other part reads that table. `StoreSync` also deletes stores that are no longer in the list
  (`pruneExcept`).
- **The city lookup learns from all stores.** `CityResolver` is built from the full PriceIL list, so the filter has to come after it.
- **Old stores can survive.** With `STORE_SYNC_ENABLED=false` nothing is pruned, and otherwise the next sync may be up to 24 hours away,
  unless `STORE_SYNC_LOGIC_VERSION` is raised.
- **Leftover rows:** `price_cache` and `fetch_jobs` have no link to `stores`, so rows of deleted stores stay there.
- **PriceIL cannot be asked for some chains only.** `/basket/compare` answers for the whole country. The app uses that answer only to
  order branches it already chose, so other chains in it do no harm.
- **Product search is not by chain.** With PriceIL it returns products, with no chain attached. A product sold only at a removed chain
  can still be found.
- **`clubData` in the API is not a safe filter.** It turns `false` whenever a chain's last daily run failed.

---

## 2. Ordered steps

Order: 0 → 1 → 2 → 3 → 4 → 6 → 7 → 8 → 9. Step 5 (file prices) is independent after Step 3 and can ship later. Each
step is its own branch, ends with `bash scripts/ci-local.sh` green, and waits for the owner's go.

**Rollback at a glance [NEW]**

| Need | Do this | Effect |
|---|---|---|
| Stop everything for one chain | remove its key from `TRANSPARENCY_CHAINS`, restart | the chain is back to PriceIL's regular prices; the other chains are untouched |
| Keep reading files, change no price | `promo_on_top: false` for the chain in `clubs.json`, restart | dry run |
| Hide only the club | `has_club_data: false`, restart | public promotions stay |
| Bring back the chains that Step 6 removed | `CHAIN_SCOPE=all`, restart with store sync on | the next store sync adds their branches again |
| Stop price-file reading for one chain | remove its key from `PRICE_FILES_CHAINS`, restart | promotions stay |

### Step 0: Discovery (no code changes)

1. From a machine that reaches the portal, sign in as `yohananof` and as `TivTaam`. The machine that already reads Rami Levy's files
   qualifies. Per chain, download:
   - the newest `Stores` file, noting its exact name;
   - one `PriceFull`, `Price`, `PromoFull` and `Promo` from 3 branches.
2. **[FIXED]** Choose the branches on purpose: one large, one small (for Yohananof, 015), and one in an area the app compares.
3. Record per file: encoding, element names, header fields, sub-chain and store number format, item count.
4. Record from each PromoFull: every `ClubID` with its count, the count per `RewardType` including empty, coupons, multi-group
   promotions, real hour windows, weighted bundles, and repeated `PromotionID`s.
5. **[NEW]** Run the app's own parsers on every file, as in §1.3, and record kept, skipped by reason, F1, C3 and C4. This matters most
   for Tiv Taam: how many club deals are lost because they have no reward type?
6. Record publication times over 2 days for `PromoFull`, `PriceFull`, `Stores`, `Price` and `Promo`.
7. **[NEW]** Time one search for `PromoFull<chain id>-` and note its size (R13). Note what the portal answers when a session has
   expired (R17).
8. Write the findings as a new section of `docs/TRANSPARENCY_NOTES.md` with a go or no-go per chain.

**Done when:** every row of §4 marked "Step 0" has an answer, and each chain has a written go or no-go.

### Step 1: Shared code and safety guards (design in §3)

**1a. Registry and Cerberus adapter, no behaviour change**
1. Add `apps/api/src/transparency/chains.ts` with one profile per chain, including `nameHe` and `nameWords` (replacing `CHAIN_WORDS`).
2. Derive `ChainKey`, `CHAIN_IDS`, `CAPABILITIES` and `createAdapter` from it. **[FIXED]** Keep exporting these names from
   `adapters.ts`, because tests, `ingest.ts`, `compare/service.ts` and the scripts import them from there.
3. Turn `RamiLevyAdapter` into `CerberusAdapter`, which takes a profile. **[FIXED]** Keep `RamiLevyAdapter` as a one-line subclass
   that passes Rami Levy's profile, so the existing tests run without edits.
4. Read chain names from the registry in `transparency-stores.ts` and `transparency-impact.ts`, and build the usage text of
   `prices-agreement.ts` and `prices-pin.ts` from its keys.

**1b. Guards, as separate commits [NEW]**
1. **Not a price file:** in `parsePromoFull` or `runChain`, fail when the file has no `Promotions` or `Promotion` element at all. The
   branch then keeps its previous promotions through the existing `recordFailure` path. An empty but valid file must still pass.
2. **Retry only what failed:** let `TransparencyScheduler` and `PriceFileScheduler` repeat only the failed chains, or save the finished day per chain. Do this
   before any new chain is turned on.
3. **Zero branches is not success:** log a warning and show it in the status when an enabled chain has no mapped branch.
4. **One queue for the portal:** share one request queue among adapters on the same host, so three chains do not triple the load.

**Tests**
- 1a: the existing adapter, ingest, parser, store and script tests pass with no edits.
- 1b: an HTML page as PromoFull is a failure and keeps the old promotions; a valid file with zero promotions is stored; one failing
  chain does not re-download the others; two adapters on one host never have two requests open.

**Done when:** a daily run on a test database gives the same `kept` and `skipped` counts for the four chains before and after 1a, on
the same files.
**Rollback:** revert the branch. There is no data change.

### Step 2: Register the two chains, switched off

1. Add the two profiles:

   | | Yohananof | Tiv Taam |
   |---|---|---|
   | `key` | `yochananof` **[FIXED]** | `tiv_taam` |
   | `chainId` | `7290803800003` | `7290873255550` |
   | `portal` / `user` | `cerberus` / `yohananof` | `cerberus` / `TivTaam` |
   | `subChain` | `000` | `000` |
   | `nameWords` | `יוחננוף` | `טיב טעם` |
   | `priceDeltas` | from Step 0; `none` until then | same |

   The key follows the app's own spelling: `data/chains.json` calls the chain "Yochananof" and its demo chain is `yochananof`. The
   portal's user name keeps the portal's spelling, `yohananof`. The two must not be mixed up.
2. **[NEW]** In `data/clubs.json`, set `promo_on_top: false` for both chains and leave `has_club_data: false`.
3. Leave all env defaults unchanged. Update only the lists of allowed keys in `env.ts` comments, `.env.example` and `README.md`.
4. **[NEW]** Extend the allowed-accounts line in `docs/CONTRIBUTING.md`, and add a `docs/DECISIONS.md` entry for the two chains and the
   key spelling.

**Tests**
- Sign-in sends the right user per chain, and the search is `<Kind><chain id>-000-<store>`.
- The newest file per branch is chosen, and one chain's files are never taken for another's.
- The test that lists the hourly chains is updated only if Step 0 shows hourly files.

**Done when:** with default settings, the API's behaviour and `/v1/health` are identical to before.
**Rollback:** nothing to undo while the env is unchanged.

### Step 3: Store mapping

1. **[FIXED]** Run `pnpm --filter @grocery/api transparency:stores --db <copy of the database> --dir <folder>`. Put only the two new
   chains' Stores files in the folder, so the script keeps the four existing chains as they are.
2. Expect more manual pairs for Yohananof than for other chains, because addresses are the fallback and about half are missing (§1.5).
3. **[NEW]** Do not map pick-up and picking sites to ordinary branches (R20).
4. **[NEW]** Check by hand names that look alike: Yohananof's נתיבות and נתיבות מנהטן, its two אור יהודה branches, אחד העם and
   ת"א - אחד העם, and Tiv Taam's two בן יהודה branches.
5. Add both chains to `SPIKE_RATE` in `stores.test.ts` with the agreed rate. **[FIXED]** Aim for at least 90 % of PriceIL's branches,
   because check C2 requires 90 % in the compared areas.
6. Commit the updated `data/transparency-stores.json`.

**Done when:** the match rate is at or above the agreed value, every unmatched branch has a written reason, and the diff of the file
touches only the two new chains (and the date).
**Rollback:** revert the JSON file. The pairs are only read for chains that are enabled.

### Step 4: Promotions and club prices

1. **Fixtures and parser tests.** **[FIXED]** Add `promofull-yochananof.xml` and `promofull-tiv-taam.xml` in the style of the existing
   ones: snippets of real promotions with replaced barcodes. Cover per chain:
   - a public deal, a club deal with the chain's label, a coupon, and a multi-group promotion;
   - for Tiv Taam, also an empty reward type and type 6, both skipped and counted.
2. **Dry run.** Set `TRANSPARENCY_CHAINS=shufersal,rami_levy,carrefour,victory,yochananof,tiv_taam` on a test instance, with
   `promo_on_top` still `false`. Let the daily job run unattended for 3 days, as Phase 10 did.
3. **Double-discount check**, by the method of `TRANSPARENCY_NOTES.md` §6. **[FIXED]** Aim for at least 15 promoted items per chain for
   which PriceIL has a price, at a branch that Step 3 mapped with certainty. This uses a few PriceIL requests from the free quota, so
   it needs the owner's go.
4. **Turn public promotions on:** set `promo_on_top: true` per chain, only if its check passed.
5. **Turn clubs on:** set `has_club_data: true` with a `clubs` entry of code `1`, only after the club's identity is settled (R1–R3).
6. **Measure:** run `pnpm --filter @grocery/api transparency:impact` with the 9 eval baskets for one branch per chain. **[NEW]** Add one
   small club basket per chain to `data/eval-club-check.json`, as the other four have.

**Done when**, on 3 days in a row, `/v1/health` shows for both chains:
- `lastRun.ok: true` and `current: true`;
- **[NEW]** `stores` above 0 and equal to `stored + unchanged`, allowing a noted single failure;
- **[NEW]** `kept` near the Step 0 numbers, and no skip reason that jumped;
- the four existing chains with the same results as before;
- a non-member never gets a club price, checked with the club basket.

**Rollback:** the first three lines of the rollback table.

### Step 5: Regular prices from the files, in shadow only

1. **[NEW]** Fix the short codes: pad `ItemType` 0 codes of 1–3 digits to 4 digits with leading zeros, in Yohananof's `normalizeItem`.
   Apply the same rule to promotion items in `parse.ts`, which has no such hook today, so both sides use the same code. Decide from
   Step 0 whether Tiv Taam needs it.
2. Add `yochananof-pricefull.xml` and `tiv_taam-pricefull.xml` fixtures and add both keys to the chain lists in
   `parse-prices.test.ts` and `price-record.test.ts`. Include a 3-digit weighted item.
3. Add both chains to `PRICE_FILES_CHAINS` with `PRICE_FILES_MODE=shadow` on the test instance. They must also be in
   `TRANSPARENCY_CHAINS`.
4. Leave `PRICE_FILES_DELTAS` off until Step 0 shows regular hourly files.
5. **[FIXED]** The agreement check (`pnpm prices:agreement`) is run by the owner only, first with `--dry-run`. Comparing on file prices
   is outside this plan, because the code does not offer it yet.

**Done when:** F1–F3 pass for every target branch and C1–C4 pass for both chains on 3 days in a row, with at least one small branch
among them.
**Rollback:** remove the keys from `PRICE_FILES_CHAINS`. Shadow never changes what users see.

### Step 6: Remove every chain without club support [NEW]

Goal, set by the owner: chains whose club prices the app does not support appear nowhere, not in search, not in results, not in the API.

**What stays:** Shufersal, Rami Levy, Carrefour, Victory, Yohananof and Tiv Taam.

**When:** after Step 4 is finished for both new chains. Earlier, their `has_club_data` is still `false`.

**6a. One list of supported chains**
1. A chain is supported when it has a profile in `chains.ts` (Step 1). Do not use the `clubData` value from the API: it turns `false`
   after a failed run, and a supported chain would disappear for a day.
2. Add a setting `CHAIN_SCOPE` with `all` or `supported`. Start with `all`, switch in Step 9. It is the rollback, and it is removed
   once the release has proved itself (R35).

**6b. Where to change the code**

| Place | Change |
|---|---|
| `providers/priceil/priceil-provider.ts`, `fetchSnapshot` | with `supported`, return only supported chains and stores. Filter **after** `CityResolver` has read all stores |
| `sync/store-sync.ts` | raise `STORE_SYNC_LOGIC_VERSION`, and also re-sync when the scope changes, so the next start prunes the other stores |
| `repos/stores.ts` | also apply the scope when reading (`near`, `unlocatedOfChains`, `chainsWithStores`, `coverage`, `allStores`, the counts). This covers an API with store sync off and the time before the first sync |
| `data/clubs.json` | from 31 entries to 6 |
| `data/chains.json` | from 31 real entries to 6 (colours, names, aliases) |
| `priceil-provider.ts`, `KNOWN_CHAIN_NAMES`, `KNOWN_STORE_ADDRESSES` | delete the entries of removed chains: Hazi Hinam and H. Cohen |
| `providers/mock/mock-provider.ts` | the demo chains Osher Ad and Mega: see R32 |
| a database cleanup | delete `price_cache` and `fetch_jobs` rows of stores that no longer exist, after a backup |

**6c. What has to follow in the API and the apps.** These read the `stores` table, so they need a test, not new filtering:
- `POST /v1/baskets/compare` and `GET /v1/compare/stream`: stores, `meta.clubs.chains`, stores with no known location, and the "nearest
  store" and city list shown when nothing is in range;
- `GET /v1/stores/near`, `GET /v1/clubs`, `POST /v1/areas/prepare`, and the store counts in `/v1/health` and `/v1/status`;
- the background price refresh, which then spends PriceIL's free quota on supported chains only;
- the clubs screens' list "chains without club data". Keep it: a supported chain shows there after a failed daily run.

**6d. Tests to update:** `chains.test.ts` (expects 37 chains and names Osher Ad, Hazi Hinam, Machsanei HaShuk and Keshet Teamim), the
PriceIL provider and city tests that count chains or stores, the demo club tests, and the browser tests that expect a chain without
club data.

**New tests**
- With `supported`, a PriceIL list of all 31 chains gives stores of the 6 only, and the same cities for those stores as with `all`.
- Each endpoint in 6c returns no removed chain id, also on an old database with store sync off.
- A supported chain whose daily run failed still appears, with regular prices.
- Going from `all` to `supported` and back restores the same stores and positions.

**Done when:** on a copy of the real database, no response of any endpoint contains one of the 25 chain ids; the four existing chains
give the same prices as before for the 9 eval baskets; and a table shows, for the four popular-basket areas, how many stores are left.
**Rollback:** `CHAIN_SCOPE=all` and a store sync. Keep the removed entries of the two JSON files in git history; no copy in the code.

### Step 7: Find and delete dead code [NEW]

Goal, set by the owner: go over all the program's code, check that nothing in it is unused, and delete what is. It comes after Step 6,
because removing chains leaves more unused code behind.

**Method**
1. **Compiler:** run `tsc --noEmit --noUnusedLocals --noUnusedParameters` in every package. Neither flag is on today. Turn both on in
   `tsconfig.base.json` when the result is clean.
2. **Whole project:** run `knip` over the monorepo for unused files, exports and dependencies. Configure its entry points first: `main.ts`,
   `apps/api/scripts/*`, the Next.js pages, the Expo routes, `drizzle.config.ts` and the tests.
3. **Used only by tests:** run it again in production mode. Code that only a test calls is dead, together with that test.
4. **Data and settings:** check each env setting, each script in `package.json`, each fixture and each `data/*.json` file for a reader.
5. **API and database:** list endpoints that neither app calls, and tables or columns that nothing reads.
6. **Check every finding by hand** before deleting. Search for the name as text too, because some code is loaded by name.

**Starting list.** A read-only text scan of `main` found these. It is not the full review:

| Finding | Status |
|---|---|
| `usableCity` and `inferCity` (`priceil-provider.ts`), `addVat` (`canonical.ts`) | called only by tests; safe to delete with their tests |
| `resetMapProvider` (`apps/mobile/src/maps/index.ts`), `MAP_PROVIDER_IDS` (`maps/provider.ts`) | no caller found |
| `updateBasket` in the shared API client; `GET /v1/stores/near`; `GET` and `PUT /v1/baskets/:id` | neither app calls them. They are part of the public API, so the owner decides (R34) |
| Code made unused by Step 6 | names, addresses, fixtures and tests of removed chains |

**What looks unused but must stay unless the owner says otherwise**
- `filePriceSource` and `SegmentIndex`: written for Phase 11 and not connected yet (R33).
- Drizzle table definitions: they describe the database for its migration tool.
- Migrations, including old ones: they are needed to open an older database.
- Packages that Expo or React Native load without an import, such as `react-native-screens` and `react-native-worklets`.
- Exports used only inside their own file: remove the word `export`, not the code.

**How to delete:** a separate branch, one commit per area (API, web, mobile, shared packages, data, dependencies), and no behaviour
change mixed in.

**Done when:** `knip` and `tsc` report nothing, or every exception is listed in the `knip` configuration with a reason; the whole local
CI passes; the eval baskets give the same prices; and CI runs `knip` from then on, so dead code does not return.
**Rollback:** revert the commit of that area.

### Step 8: Update all project documents [NEW]

Documents describe what was built and measured, so this step comes after all code changes and before the release. Small facts are still
written in the step that creates them, as Steps 0 and 2 say; this step makes sure nothing is left behind.

1. **Correct "private repository".** The repository was private when these lines were written and is public now:
   - `docs/STATUS.md`: the line that gives the GitHub address and calls it private;
   - `docs/CONTRIBUTING.md`, "Sensitive data", and `README.md`, the same sentence: say it is public. The rule itself stays, and now
     protects against real exposure;
   - `docs/DECISIONS.md`: keep D-26 as history, and add a new decision that the repository became public, with the date from the owner;
   - `docs/WORK_PLAN.md`: leave the old text and add a short note that points to the new decision.
2. **Update the documents this work changes:**

   | Document | What to write |
   |---|---|
   | `docs/README.md` (index) | a line for this design note, and one for `ADDING_A_CHAIN.md` if it is written (R24) |
   | `docs/STATUS.md` | "Last updated", versions, the branch table, the queue, what waits on the owner |
   | `docs/TRANSPARENCY_NOTES.md` | both chains: portal, file format, club codes, the double-discount result, 3-day run, impact |
   | `docs/CLUBS_DATA.md` | the table of chains that are read, the club names, and the per-chain "club data" column |
   | `README.md` | supported chains, settings, data sources and the feature table |
   | `docs/DECISIONS.md` | one entry each for the chain key, the class-per-portal design, the short-code fix and the order of the chains |
   | `docs/RUNBOOK.md` | the daily job's chains, the dry run, the rollback table of this plan, re-running the store mapping |
   | `docs/ARCHITECTURE.md`, `docs/TECHNICAL.md` | the chain registry and the Cerberus adapter, wherever adapters or settings are described |
   | `docs/PHASE11_LAYER1_DESIGN.md` | a note that two chains joined, with their price-file results; the design text stays |
   | `docs/GLOSSARY.md` | the "Portal" entry, which lists the chains; add "Cerberus" and "sub-chain" if missing |
   | `docs/WORK_PLAN.md` | this work as Phase 13 |
   | `docs/BACKLOG.md` | what was left out: more chains (R23), "second at X %" deals (R4), the produce map (R28) |
   | `docs/CONTRIBUTING.md` | the allowed public portal accounts, if Step 2 did not already do it |
   | `README.md`, `docs/TECHNICAL.md`, `docs/API.md`, `docs/BRAND_ASSETS.md`, `docs/CLUBS_DATA.md` | which chains the app covers after Step 6: the 31- and 37-chain texts and the number of branches; `CHAIN_SCOPE` |
   | `docs/CONTRIBUTING.md` | the dead-code check as part of the merge checks |
   | `CHANGELOG.md` | the release entry, with the removed chains named |

3. **Check, do not assume.** Search all Markdown files for the four old chain names, for "four chains" and for "private". Every hit is
   updated, or left on purpose because it is history. `docs/history/` and dated measurements are not rewritten.
4. Update `docs/openapi.json` and `docs/API.md` only if a response changed. This plan does not expect that, apart from the status
   warning in Step 1.
5. Mark this note as implemented, with what differed from the plan.

**Done when:** the search in point 3 has no unexplained hit, every link in the changed files opens, and
`bash scripts/hygiene.sh <branch>` shows no FAIL.
**Rollback:** revert the documentation commit. It has no effect on the app.

### Step 9: Release

1. **[NEW]** Fix the Docker image first: copy `transparency-stores.json` and `eval-baskets.json` into `config/`, set
   `TRANSPARENCY_STORES_FILE` and `PRICE_FILES_EVAL_FILE` in the Dockerfile and in `docker-compose.yml`, and add a CI check that the
   container finds the mapping. This matters only if production runs in Docker, and it affects the four existing chains too.
2. Check the clubs screen in the web and mobile apps: both new clubs appear with the right names, and ticking one changes a price.
3. Back up the database, then release in this order, with a day between them:
   - Tiv Taam or Yohananof alone, public promotions only;
   - that chain's club;
   - the second chain, the same way;
   - **[NEW]** last and on its own, `CHAIN_SCOPE=supported`, so its effect on results can be told apart from the new chains.
4. Change the defaults in `env.ts` only after a week in production without a failed day.

---

## 3. Design: one shared format, per-chain differences as data

The owner's idea is inheritance: a base that parses the common file, and one subclass per chain with its own numbers. The idea is
right, and half of it already exists.

### What the code already does (facts)

- **Download:** the abstract `BaseAdapter` holds the shared parts, with one subclass per chain. Each overrides `listFiles`, and Rami
  Levy also overrides `download` and `downloadInit` for its session.
- **File names:** `parseFileName` accepts any sub-chain, so `000` and `001` both parse.
- **File contents:** one parser for all chains, `parse.ts` for promotions and `parse-prices.ts` for prices. §1.3 shows it reads
  Yohananof's promotions unchanged.
- **Tied to one chain:** the `-001-` search and the user name inside `RamiLevyAdapter`.

### Recommendation: a class per portal, a profile per chain

| Layer | Approach | Why |
|---|---|---|
| Content parsing | One shared parser, no subclasses | the differences between chains are values, not behaviour |
| Portal access | Inheritance: `BaseAdapter` → `ShufersalAdapter`, `CarrefourAdapter`, `VictoryAdapter` (Laib catalog), `CerberusAdapter` | portals behave differently |
| Chain numbers | One `ChainProfile` object per chain | a new chain is one object |
| A real quirk of one chain | An optional hook on the profile | only code that differs is written |

**[NEW] This keeps the owner's inheritance where it helps.** A chain can still have its own class, `class X extends CerberusAdapter`,
the day it needs different behaviour. Until then a subclass would hold only numbers.

**[NEW] Sketch**

```ts
interface ChainProfile {
  key: string;                       // 'yochananof'
  chainId: string;                   // '7290803800003'
  nameHe: string;                    // shown in script output
  nameWords: readonly string[];      // removed before branch names are compared
  portal:
    | { type: 'cerberus'; user: string; subChain: string }   // the public password is always empty
    | { type: 'shufersal' | 'carrefour' | 'laib' };
  priceDeltas: 'none' | 'hourly';
  normalizeItem?: (item: PriceRecord) => PriceRecord;
}
```

`ChainKey` is derived from the registry with `as const satisfies`, so a typo in a key fails the type check.

**[NEW] What stays out of the profile:** `promo_on_top`, club codes and club names stay in `data/clubs.json`, and store pairs stay in
`data/transparency-stores.json`. **[FIXED]** Changing them needs no code change, but it does need a restart, and in Docker a new image
or a mounted file.

### Sub-chain 000 vs 001

- Rami Levy's files are named `…-001-<store>-…`. Both new chains use `…-000-<store>-…`.
- Reusing `RamiLevyAdapter` with only a new user name would find no files, fail the chain, and trigger the hourly repeat for all
  chains (§1.4).
- **[NEW]** Never take the sub-chain from the Stores file. Public copies of both lists say `001` while the file names say `000` (§1.5).
- **Option:** search by `<Kind><chain id>-` once per kind and filter branches locally. That removes the difference altogether. Choose
  after the measurement in Step 0 (R13).

---

## 4. Recommendations and items to verify

**Before turning anything on**

| # | Item | Why it is not certain | Recommendation and how to verify |
|---|---|---|---|
| R1 | Tiv Taam's club code | Two public samples agree on code 1 (§1.5). No raw file was opened here. | Treat as likely. Confirm on 3 branches. Step 0 |
| R2 | What Yohananof's code 1 is | The file calls it "מועדון עובדים" (employees' club), yet the deals read as customer-club deals. Three branches show the same label. A web search on 2026-12-22 found no official club terms. | Ask at a branch or read the club's terms by hand. If it is for employees only, do not offer it. Otherwise show a name like "מועדון הלקוחות של יוחננוף". Step 4 |
| R3 | Tiv Taam's club name | The file says "המועדון החדש". Press reports say TivClub, with 3 % back in TivCoins. | Use the name members see, after checking the club's terms by hand. Do not model the 3 % back; it is not a shelf price. Step 4 |
| R4 | Promotions the app cannot use | Yohananof loses 8 % of promotions, known in detail (§1.3). For Tiv Taam most item rows have no reward type, and the lost club deals were not counted. | Keep skipping and counting, never guess. If many real "second at X %" deals are lost, plan support for them as separate work. Step 0 |
| R9 | Is PriceIL's price the regular one? | Not checked for either chain. | `promo_on_top` stays `false` until the check passes. Step 4 |
| R15 **[NEW]** | Personal offers that are not marked as coupons | The public Tiv Taam report shows "הנחה DM 10%" and "קופון 25 ש"ח הנחה אלטמן" with the coupon flag off. | List kept promotions whose text contains "קופון", "DM" or "אישי". If any would change a price, add a skip rule. Step 0 |
| R16 **[NEW]** | Small branches and check F1 | If branch 015 (7,235 items) has the same 75 short codes, it passes only 98.96 % and its price file is rejected. | Do the short-code fix before shadow mode and test it on branch 015. Step 5 |
| R17 **[NEW]** | What the portal sends when a session expires | The code assumes 20 minutes. The portal's real limit is unknown. | Observe it once. Then sign in again and retry once when the answer is not a file. Steps 0–1 |

**Running it**

| # | Item | Why it is not certain | Recommendation and how to verify |
|---|---|---|---|
| R5 **[FIXED]** | Does a download need an Israeli address? | The machine of the Phase 10 run already downloads Rami Levy's files from this portal, so it is not a question there. It is open for any other host. | Test one download from the real production host. Step 0 |
| R7 | Are `Price` files really hourly? | They were seen in the list. Regularity was not checked. | Decide `priceDeltas` from 2 days of file times. Step 0 |
| R13 | One search per kind instead of per branch | Response size and speed are unknown. | Measure. Choose it if the answer stays under about 2 seconds. Step 0 |
| R18 **[NEW]** | Load on the shared portal | No rate limit is published (`TRANSPARENCY_NOTES.md` §1). Three chains would triple today's parallel use. | One request at a time per portal, one sign-in per chain and run, and a pause after an HTTP 429 or 503. Step 1 |
| R19 **[NEW]** | Noticing quiet failures | Counters exist per run, but nothing compares them with the day before. | Warn when a chain has 0 branches, when `kept` drops by more than half, when one skip reason doubles, or when a club label never seen before appears. Step 4 |
| R21 **[NEW]** | New and closed branches | The daily job never reads the Stores files. The mapping changes only when someone runs the script. | Re-run it monthly, or have the app compare the Stores file weekly and report new branch numbers. After release |
| R22 **[NEW]** | Few or no compared branches | The app reads only branches inside areas users compared or the four popular-basket areas. A chain may have none there. | Before the 3-day run, compare once near a mapped branch of each chain. Step 4 |

**Stores, items and names**

| # | Item | Why it is not certain | Recommendation and how to verify |
|---|---|---|---|
| R6 **[FIXED]** | Stores file format | Not opened for either chain. The reader already handles UTF-8 and UTF-16. | Check only the exact file name and the fields. One public tool also asks for `StoresFull`, which `parseFileName` does not know. Step 0 |
| R8 | Store match rate | Unknown until the script runs. | Measure. Expect manual pairs, mostly at Yohananof. Step 3 |
| R10 **[FIXED]** | Internal item codes | Settled for Yohananof branch 020 (§1.2). Open for Tiv Taam. | Check Tiv Taam. Internal codes stay inside their chain and are not compared across chains. Step 0 |
| R14 **[FIXED]** | Is a chain-specific fix needed? | Yes for Yohananof's short codes. None is known for Tiv Taam. | Add only that one hook. Step 5 |
| R20 **[NEW]** | Pick-up and picking sites | Ten such sites are in public copies of the lists. The app already skips PriceIL's records of this kind (`isNonPhysicalStore` names "ליקוט נתניה" and "הדרים פיקאפ"). | They should stay unmatched by themselves. Check that none was paired with an ordinary branch by address. Step 3 |

**Scope and value**

| # | Item | Why it is not certain | Recommendation and how to verify |
|---|---|---|---|
| R11 **[FIXED]** | Which chain first | Yohananof: about 1,300 usable promotions but only 13 club deals. Tiv Taam: a majority of club deals, but no raw file opened and more unusable rows. | For a low-risk start, Yohananof's public promotions first. For club value, Tiv Taam first, after Step 0. The owner decides. |
| R12 **[FIXED]** | Terms of the portal | The project already found that none of its four portals, this one included, restricts automated downloads or publishes a limit (`TRANSPARENCY_NOTES.md` §1). That check was for Rami Levy's use. | Look once more at each new account's pages for a notice after sign-in. Whether anything there needs legal advice is for the owner. Step 0 |
| R23 **[NEW]** | More chains on this portal | The ministry list also shows Osher Ad (`osherad`), Keshet Teamim (`Keshet`), Stop Market (`Stop_Market`), Politzer (`politzer`) and Dor Alon (`doralon`). Four of them are already in `clubs.json`; Dor Alon is not. | Not in this plan. Afterwards each is one profile, one store mapping and one 3-day run. Step 6 removes them until then. Osher Ad looks like the natural next one. |
| R24 **[NEW]** | One checklist per chain | Adding a chain touches a registry, two JSON files, two tests and several documents. | Write `docs/ADDING_A_CHAIN.md` from Steps 2–4 while doing this work. |
| R25 **[NEW]** | A test that keeps the registry complete | A chain could be added without fixtures, a match rate or a `promo_on_top` value. | One test over all profiles: unique key and chain id, a `clubs.json` entry with an explicit `promo_on_top`, a fixture and a match rate. Step 2 |
| R26 **[NEW]** | A daily check against the live portal | Fixtures do not notice when the portal changes. | A manual script, kept out of CI, that signs in per Cerberus chain, lists one branch and parses one file. Step 1 |
| R27 **[NEW]** | Reuse of public sample files | The Yohananof sample is published under CC BY 4.0. | Do not copy third-party files into the repository. Build fixtures from the chain's own files. Step 4 |
| R28 **[NEW]** | Loose produce across chains | Internal codes differ between chains, so carrots at Yohananof cannot be compared with carrots elsewhere by code. The backlog already has a "produce map" item. | Keep it out of this plan and tell users nothing new about produce. |
| R29 **[NEW]** | Users who ticked a club that is later turned off | Not tested here. | Test that a saved club of a disabled chain changes no price and causes no error. Step 4 |
| R30 **[NEW]** | What users lose in Step 6 | 53 % of branches disappear, among them discount chains such as Osher Ad and Machsanei HaShuk. The real cheapest store near a user may no longer be shown. | Before switching, compare the 9 eval baskets in the four popular-basket areas with both scopes: how often does the cheapest store change, and by how much? Say in the app which chains are compared. Step 6 |
| R31 **[NEW]** | A new chain that turns out to have no usable club | If Yohananof's code 1 is for employees only (R2), or Tiv Taam gets a no-go in Step 0, the rule of Step 6 would remove that chain too. | Recommendation: keep a chain whose public promotions are supported. The owner decides. Before Step 6 |
| R32 **[NEW]** | Demo mode | The demo data has Osher Ad (no club) and Mega (a made-up club), and many tests use them to show a chain without club data. | Recommendation: remove Osher Ad from the demo, keep one clearly made-up chain without a club for the tests, and hide nothing else. Step 6 |
| R33 **[NEW]** | Parked Phase 11 code | It is unused today but was written on purpose for comparing on file prices. | Recommendation: keep it and list it in the `knip` configuration with the reason. Delete it only if the owner drops that plan. Step 7 |
| R34 **[NEW]** | Endpoints no app calls | The repository is public now, so someone else could use them. That was not checked. | Recommendation: remove them in a release that says so in the changelog, or keep them on purpose. Step 7 |
| R35 **[NEW]** | How long `CHAIN_SCOPE` stays | A switch that nobody uses becomes dead code itself. | Remove it, and the `all` path, after two weeks in production with no return to `all`. |
| R36 **[NEW]** | Fewer stores to compare with | A borrowed price is checked against at least 2 other stores' own prices (`dropImplausibleBorrowed`). With fewer stores the check is skipped more often. | Count skipped checks with both scopes. If they rise, also compare with the chain's own file price. Step 6 |
| R37 **[NEW]** | Products sold only at removed chains | Search still finds them, and the comparison then has no store for them. | Measure how often this happens. If often, mark such a product as unavailable instead of hiding it. Step 6 |

## 5. Decisions that are the owner's

1. Go for Step 0, and from which machine.
2. Which chain goes first (R11).
3. Whether Yohananof's code 1 is offered as a customer club (R2).
4. The few PriceIL requests for the double-discount check (Step 4), and the agreement check (Step 5).
5. Whether a new chain without a usable club still stays in the app (R31).
6. Going live with 6 chains, after seeing the comparison of R30.
7. The API endpoints that no app calls, and the parked Phase 11 code (R33, R34).
