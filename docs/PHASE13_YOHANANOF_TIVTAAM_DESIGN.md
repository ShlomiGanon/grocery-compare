# Phase 13 design: promotions and club prices for Yohananof, Tiv Taam and Machsanei HaShuk, and promotions for Osher Ad

Status: design note, 2026-12-22, sixth revision. Every statement about the code refers to `main` at commit `2434cc3`. No code, data
or other document was changed for this plan. **Implementation has not been approved yet.**

How to read it:
- **[FIXED]** marks a line that corrects or sharpens the plan's first version. **[NEW]** marks something the first version did not have.
- **[REV5]** marks what the fifth revision changed: Machsanei HaShuk gets promotions and club prices.
- **[REV6]** marks what the sixth revision changed: Osher Ad stays, with its promotions that are open to everyone and no club.
- **After this plan the app supports 8 chains:** 7 with promotions and club prices (Shufersal, Rami Levy, Carrefour, Victory, Yohananof,
  Tiv Taam, Machsanei HaShuk), and Osher Ad with promotions only. Three of the 7 clubs still have to be confirmed (R44).
- "Both chains" and "the two chains" without a name mean Yohananof and Tiv Taam. Machsanei HaShuk and Osher Ad are
  always named. "The new chains" means all four.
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
| 12 | A step removes the chains without club support from the whole app and the API. **[REV6]** Osher Ad stays without one. | Step 6, §1.7 |
| 13 | A step goes over all the code and deletes dead code. | Step 7 |
| 14 | R5, R6, R12 and R14 are narrowed or answered. R15–R46 are new. | §4 |
| 15 | **[REV5]** Machsanei HaShuk joins as a third new chain, with promotions and card prices, after the owner asked that every chain that stays has a club. | §1.8, Steps 0–4 and 6–9 |
| 16 | **[REV6]** Osher Ad apparently has no club. The owner decided on 2026-12-22 to keep it, with the promotions that are open to everyone. It joins as the fourth new chain. | §1.9, Steps 0–4 and 6–9 |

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
   separate adapters for promotions and for prices, and chains run in parallel. Four chains on this portal **[REV6]** mean four
   parallel sessions, and seven separate sign-ins a day once price files are on for the three that use them.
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
  extended before the three new user names **[REV6]** are used in code. All are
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

- `data/clubs.json` lists 31 real chains. Four have club data today, and 7 will with Yohananof, Tiv Taam and Machsanei HaShuk **[REV5]**.
- **The owner's decisions (2026-12-22) [REV6]:** first, every chain that stays has a club. Seven chains can meet that. Osher Ad
  (`7290103152017`) apparently has no club (§1.9), and the owner then decided to keep it with its public promotions.
  So **8 chains stay and 23 are removed**.
- By the branch counts in `docs/CLUBS_DATA.md`:

  | | Chains | Branches |
  |---|---|---|
  | With club support, after Step 4 **[REV5]** | 7 | 1,002 (Machsanei HaShuk 72 of them) |
  | With public promotions and no club, after Step 4 **[REV6]** | 1 | 24 (Osher Ad) |
  | **Stay** | **8** | **1,026** |
  | **Removed** | **23** | **942 of 1,968 (48 %)** |

- Among the 23: Super-Pharm 311 branches, Netiv HaHesed 91, Good Pharm 86, Super Sapir 81, City Market 71, Hazi Hinam 12.
- **What the app shows for Osher Ad and Machsanei HaShuk today** (Step 4 changes it for both):
  - regular prices from PriceIL, like every chain;
  - no promotions and no club prices, because nobody reads their transparency files. Their promotion state in the API is `none`;
  - on the clubs screen, the chain's name with "אין נתוני מועדון לרשת זו";
  - no note in the results that promotions are missing. The badge "מבצעים לא עדכניים" appears only for the state `not_current`, which is
    for chains whose files are read. The mobile app does not use the promotion state at all.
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

### 1.8 [REV5] Machsanei HaShuk: club and files

**No original file was opened, and the owner asked not to read the files now (2026-12-22).** The deal facts below come from a public daily
copy of the chain's files at `over.org.il`, read before that request. Checking an original file is the first task for this chain in Step 0.

| Fact | Value | Source |
|---|---|---|
| Legal name in the official list | כ.נ מחסני השוק בע"מ | Consumer Protection Authority list, gov.il, updated 22.12.2026 |
| Portal | `laibcatalog.co.il`, the portal Victory uses. The list gives no user name | same list |
| Chain id | `7290661400001` | `data/clubs.json` and the public copy |
| Branches | 72 in PriceIL's list; 72 in the public copy with this month's card deals | `docs/CLUBS_DATA.md`; public copy, 2026-12-22 |
| Sub-chains | 4 (`1` to `4`) | public copy |
| Card deals | descriptions start with "W CARD": 40 product deals at branch 1, 34 at 268, 39 at 202 | public copy, 2026-12-22 |
| Their club code | bare `2` at 70 branches; bare `1` at branches **97 and 202**, for the same deals | public copy, one deal checked at all 72 |
| Code `1` at other branches | "15 % for employees" and deliveries to institutions. Not a customer club | public copy, branches 1 and 268 |
| Reward types seen in card deals | 3 and 10, both read by `parse.ts`. Two deals checked | public copy |
| Limits | some deals carry `RedemptionLimit`; the blueberry deal says "limited to 2" only in its text | public copy |
| Customer club | joining on the site is free, from age 18; points and coupons. The club's terms mention ₪30 in a branch | chain's site `m-shuk.net` |
| Card | WINCARD, a credit card issued with max. It also serves as the club's card | chain's site |

**Who gets the card deals (not verified):** probably WINCARD holders only. The name fits, and in the 2014 regulations' promotion file the value 2
means "the chain's credit card", 1 "club", 3 "other" and 0 "none". The chain does not say so in what was read (R39).

### 1.9 [REV5] Osher Ad: apparently no club, public promotions only

- One original PromoFull (branch 026, 2026-12-13): all 776 promotions have `ClubID` 0. The public copy had no club deal at any branch.
  Its reward types were 10, 3 and 1, which `parse.ts` reads, and 3 item rows of type 6, which it skips.
- The founder said in 2018 that there is no club (Calcalist), and Ice wrote the same on 2026-06-19.
- **[REV6]** A further search on 2026-12-22 found no sign of a club in the chain's official Telegram channel or on coupon sites.
- Against that: the site's policy, updated March 2023, mentions joining a customer club. No terms or sign-up page was found. The site blocked
  the research browser. **Not verified:** a page there called "Hot Osherad" was never read, so it is unknown what it offers (R45).
- **The law:** a large retailer must publish all promotions of every branch, and anyone may use the data freely. This covers club deals, so a
  future club should show up in the same files. It does not make a chain have a club.
- Its files are on the Cerberus portal (user `osherad`, no password, sub-chain `001`), the portal and the sub-chain that Rami Levy
  uses. **[REV6]** This plan reads them for the promotions that are open to everyone.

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
8. **[REV5] Machsanei HaShuk, original file first.** From the machine that already reads Victory's files, download the newest `Stores` file and one
   `PromoFull` from 4 branches: 1, 268, **97 and 202**. Do points 3–6 for them, and check above all:
   - does an original file open, and does the app's parser read it as it reads Victory's;
   - are the "W CARD" deals there with code 2, and with code 1 only at 97 and 202;
   - what else uses code 1 or 2;
   - which card deals state a limit only in their text (R41);
   - whether `PromotionID` repeats inside a file, as at Victory.
9. **[REV6] Osher Ad.** Sign in as `osherad` from the machine that reads Rami Levy's files. Download the newest `Stores` file and one `PromoFull` from
   3 branches, 026 among them. Do points 3–6 for them, and check above all:
   - is every `ClubID` still 0. Any other value may mean a club, so it goes to the owner before Step 4;
   - which reward types appear, and how many deals are skipped because of type 6;
   - do the file names really use sub-chain `001`.
10. Write the findings as a new section of `docs/TRANSPARENCY_NOTES.md` with a go or no-go per chain.

**Done when:** every row of §4 marked "Step 0" has an answer, and each chain has a written go or no-go.

### Step 1: Shared code and safety guards (design in §3)

**1a. Registry and Cerberus adapter, no behaviour change**
1. Add `apps/api/src/transparency/chains.ts` with one profile per chain, including `nameHe` and `nameWords` (replacing `CHAIN_WORDS`).
2. Derive `ChainKey`, `CHAIN_IDS`, `CAPABILITIES` and `createAdapter` from it. **[FIXED]** Keep exporting these names from
   `adapters.ts`, because tests, `ingest.ts`, `compare/service.ts` and the scripts import them from there.
3. Turn `RamiLevyAdapter` into `CerberusAdapter`, which takes a profile. **[FIXED]** Keep `RamiLevyAdapter` as a one-line subclass
   that passes Rami Levy's profile, so the existing tests run without edits.
4. **[REV5]** Turn `VictoryAdapter` into `LaibAdapter`, which takes a profile, in the same way. Its only chain-specific value is the chain id, in the
   file list request and in the file address. Keep `VictoryAdapter` as a one-line subclass.
5. Read chain names from the registry in `transparency-stores.ts` and `transparency-impact.ts`, and build the usage text of
   `prices-agreement.ts` and `prices-pin.ts` from its keys.

**1b. Guards, as separate commits [NEW]**
1. **Not a price file:** in `parsePromoFull` or `runChain`, fail when the file has no `Promotions` or `Promotion` element at all. The
   branch then keeps its previous promotions through the existing `recordFailure` path. An empty but valid file must still pass.
2. **Retry only what failed:** let `TransparencyScheduler` and `PriceFileScheduler` repeat only the failed chains, or save the finished day per chain. Do this
   before any new chain is turned on.
3. **Zero branches is not success:** log a warning and show it in the status when an enabled chain has no mapped branch.
4. **One queue for the portal:** share one request queue among adapters on the same host, so four chains do not multiply the load **[REV6]**. **[REV5]** The same
   queue serves Victory and Machsanei HaShuk on their portal.

**Tests**
- 1a: the existing adapter, ingest, parser, store and script tests pass with no edits.
- 1b: an HTML page as PromoFull is a failure and keeps the old promotions; a valid file with zero promotions is stored; one failing
  chain does not re-download the others; two adapters on one host never have two requests open.

**Done when:** a daily run on a test database gives the same `kept` and `skipped` counts for the four chains before and after 1a, on
the same files.
**Rollback:** revert the branch. There is no data change.

### Step 2: Register the new chains, switched off

1. Add the four profiles, two of them in this table:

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
   **[REV5]** And the third profile, Machsanei HaShuk: `key` `machsanei_hashuk`, `chainId` `7290661400001`, `portal` `laib` with no user,
   `nameWords` `מחסני השוק`, `priceDeltas` `none`, and the club-code hook of point 5.
   **[REV6]** And the fourth profile, Osher Ad: `key` `osher_ad`, `chainId` `7290103152017`, `portal` `cerberus` with user `osherad`, `subChain`
   **`001`**, `nameWords` `אושר עד`, `priceDeltas` `none`, no hooks. It uses the same `CerberusAdapter` as Rami Levy, so it needs no new
   download code. The key equals the id of the demo chain, as with Yohananof.
2. **[NEW]** In `data/clubs.json`, set `promo_on_top: false` for all four new chains and leave `has_club_data: false`.
   **[REV6]** For Osher Ad `has_club_data` stays `false` for good, with no `clubs` entry. The two flags are independent, so public promotions work
   without a club. Also add a new optional flag, `no_club: true`, for Osher Ad only. It tells "has no club" apart from "we have no
   data", which the club screen needs (Step 4, point 7).
3. Leave all env defaults unchanged. Update only the lists of allowed keys in `env.ts` comments, `.env.example` and `README.md`.
4. **[NEW]** Extend the allowed-accounts line in `docs/CONTRIBUTING.md`, and add a `docs/DECISIONS.md` entry for the new chains and the
   key spelling.
5. **[REV5] Club code at two branches.** Give the profile an optional hook, `normalizeClub(promotion, fileStoreId)`. For Machsanei HaShuk it
   turns code 1 into 2 only when the branch is 97 or 202 **and** the description contains "W CARD" or "WCARD". Every other code 1 stays as it is,
   and is never offered as a club. Drop the hook if Step 0 shows that it is not needed.

**Tests**
- Sign-in sends the right user per chain, and the search is `<Kind><chain id>-000-<store>`.
- **[REV6]** For Osher Ad the user is `osherad` and the search is `<Kind>7290103152017-001-<store>`. Rami Levy, with the same portal and
  sub-chain, never gets Osher Ad's files, and the other way round.
- **[REV6]** `clubs.json` is rejected when a chain has both `no_club: true` and `has_club_data: true` or a `clubs` entry.
- The newest file per branch is chosen, and one chain's files are never taken for another's.
- The test that lists the hourly chains is updated only if Step 0 shows hourly files.
- **[REV5]** The file list request carries the right chain id for Victory and for Machsanei HaShuk, with no sign-in.
- **[REV5]** The hook: a card deal with code 1 at branch 202 becomes 2; an employee deal with code 1 at branch 202 and at branch 1 does not.

**Done when:** with default settings, the API's behaviour and `/v1/health` are identical to before.
**Rollback:** nothing to undo while the env is unchanged.

### Step 3: Store mapping

1. **[FIXED]** Run `pnpm --filter @grocery/api transparency:stores --db <copy of the database> --dir <folder>`. Put only the four new
   chains' Stores files in the folder, so the script keeps the four existing chains as they are.
2. Expect more manual pairs for Yohananof than for other chains, because addresses are the fallback and about half are missing (§1.5).
3. **[NEW]** Do not map pick-up and picking sites to ordinary branches (R20).
4. **[NEW]** Check by hand names that look alike: Yohananof's נתיבות and נתיבות מנהטן, its two אור יהודה branches, אחד העם and
   ת"א - אחד העם, and Tiv Taam's two בן יהודה branches.
5. **[REV5]** Map Machsanei HaShuk's 72 branches. Check that branches 97 and 202 are paired with certainty, because their club code depends on
   the branch number, and that numbers do not repeat between its 4 sub-chains: the app drops the sub-chain from the file name.
6. **[REV6]** Map Osher Ad's 24 branches. With so few, check every pair by hand and write a reason for each branch left out.
7. Add the four chains to `SPIKE_RATE` in `stores.test.ts` with the agreed rate. **[FIXED]** Aim for at least 90 % of PriceIL's branches,
   because check C2 requires 90 % in the compared areas.
8. Commit the updated `data/transparency-stores.json`.

**Done when:** the match rate is at or above the agreed value, every unmatched branch has a written reason, and the diff of the file
touches only the four new chains (and the date).
**Rollback:** revert the JSON file. The pairs are only read for chains that are enabled.

### Step 4: Promotions and club prices

1. **Fixtures and parser tests.** **[FIXED]** Add `promofull-yochananof.xml` and `promofull-tiv-taam.xml` in the style of the existing
   ones: snippets of real promotions with replaced barcodes. Cover per chain:
   - a public deal, a club deal with the chain's label, a coupon, and a multi-group promotion;
   - for Tiv Taam, also an empty reward type and type 6, both skipped and counted;
   - **[REV5]** `promofull-machsanei-hashuk.xml`: a public deal, a card deal with code 2, a card deal with code 1 from branch 202, an employee deal
     with code 1, and a limit that appears only in the text;
   - **[REV6]** `promofull-osher-ad.xml`: public deals of reward types 10, 3 and 1, a type 6 deal that is skipped and counted, and one made-up deal
     with code 1, which must not change any price.
2. **Dry run.** Set `TRANSPARENCY_CHAINS=shufersal,rami_levy,carrefour,victory,yochananof,tiv_taam,machsanei_hashuk,osher_ad` on a test instance, with
   `promo_on_top` still `false`. Let the daily job run unattended for 3 days, as Phase 10 did.
3. **Double-discount check**, by the method of `TRANSPARENCY_NOTES.md` §6. **[FIXED]** Aim for at least 15 promoted items per chain for
   which PriceIL has a price, at a branch that Step 3 mapped with certainty. This uses a few PriceIL requests from the free quota, so
   it needs the owner's go.
4. **Turn public promotions on:** set `promo_on_top: true` per chain, only if its check passed. **[REV6]** For Osher Ad this is the last switch: there is
   no club to turn on.
5. **Turn clubs on:** set `has_club_data: true` with a `clubs` entry of code `1`, only after the club's identity is settled (R1–R3).
   **[REV5]** For Machsanei HaShuk the entry has code `2` only, after R39 is settled. Working name: "כרטיס האשראי של מחסני השוק (WINCARD)". The free
   points club is not offered, because no price for it was found.
6. **Measure:** run `pnpm --filter @grocery/api transparency:impact` with the 9 eval baskets for one branch per chain. **[NEW]** Add one
   small club basket per chain to `data/eval-club-check.json`, as the other four have. **[REV6]** Osher Ad gets no club basket.
7. **[REV6] The club screen for a chain that has promotions and no club.** Today both apps would show "אושר עד — אין נתוני מועדון לרשת זו", which
   sounds like missing data. Show instead: **"אושר עד — אין מועדון. המבצעים פתוחים לכולם"**, with no tick box.
   - `ChainClubSchema` in `packages/shared/src/schemas/catalog.ts` gets two optional fields, filled by `ClubCatalog.chains()` and `forChains()`:
     `noClub`, from `no_club`, and `publicDeals`, true while the chain's promotions are applied. Older apps keep the old text.
   - Web: `Settings.tsx`, the list `chainsWithoutData`. Mobile: `app/clubs.tsx`, the list `withoutData`.
   - Show the full text only while `publicDeals` is true. Before `promo_on_top` is on, or after a failed run, show only "אין מועדון".
   - The note "לרשתות שבאזור אין נתוני מועדון במקור המחירים" (`ResultsScreen.tsx`, `logic/results.ts`) needs a second wording for an area where every chain has no
     club: "לרשתות שבאזור אין מועדון, ולכן המועדונים שבחרתם לא השפיעו על המחירים".

**Done when**, on 3 days in a row, `/v1/health` shows for all four new chains:
- `lastRun.ok: true` and `current: true`;
- **[NEW]** `stores` above 0 and equal to `stored + unchanged`, allowing a noted single failure;
- **[NEW]** `kept` near the Step 0 numbers, and no skip reason that jumped;
- the four existing chains with the same results as before;
- a non-member never gets a club price, checked with the club basket;
- **[REV5]** at Machsanei HaShuk, someone who ticked the card gets the same deal at branch 1 and at branch 202, and nobody gets an employee deal;
- **[REV6]** at Osher Ad, everyone gets the public deals, ticking any club changes no price there, `/v1/clubs` offers no Osher Ad club, and both club
  screens show the new text;
- **[REV6]** a promotion of Osher Ad with a `ClubID` other than 0 is not applied, and is reported as a warning in the log and the status (R45).

**Rollback:** the first three lines of the rollback table.

### Step 5: Regular prices from the files, in shadow only

**[REV5]** For Yohananof and Tiv Taam only. Machsanei HaShuk and Osher Ad **[REV6]** keep PriceIL's regular prices; their price files are not part of this plan.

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

### Step 6: Remove the chains without club support [NEW]

Goal, set by the owner: chains whose club prices the app does not support appear nowhere, not in search, not in results, not in the API.
**[REV6]** Osher Ad is the one exception, by the owner's decision of 2026-12-22: it has no club, and stays with its public promotions.

**What stays (8):**
- with club support **[REV5]**: Shufersal, Rami Levy, Carrefour, Victory, Yohananof, Tiv Taam and Machsanei HaShuk;
- with public promotions and no club **[REV6]**: Osher Ad, as it is after Step 4.

**What goes:** the other 23 chains.

**When:** after Step 4 is finished for all four new chains, so the before and after comparison shows the removal alone.

**6a. One explicit list of the chains that stay**
1. **[REV6]** The rule is simple: a chain stays when it has a profile in `chains.ts` (Step 1). That is exactly the 8 chains, so no second list is needed.
2. A chain with no profile is not accepted in `TRANSPARENCY_CHAINS`, and does not appear anywhere.
3. Do not filter by `clubData` from the API or by `has_club_data`. The first turns `false` after a failed run, so a chain would disappear
   for a day. Both would remove Osher Ad, which stays.
4. Add a setting `CHAIN_SCOPE` with `all` or `selected`. Start with `all`, switch in Step 9. It is the rollback, and it is removed
   once the release has proved itself (R35).

**6b. Where to change the code**

| Place | Change |
|---|---|
| `providers/priceil/priceil-provider.ts`, `fetchSnapshot` | with `selected`, return only the chains that stay and their stores. Filter **after** `CityResolver` has read all stores |
| `sync/store-sync.ts` | raise `STORE_SYNC_LOGIC_VERSION`, and also re-sync when the scope changes, so the next start prunes the other stores |
| `repos/stores.ts` | also apply the scope when reading (`near`, `unlocatedOfChains`, `chainsWithStores`, `coverage`, `allStores`, the counts). This covers an API with store sync off and the time before the first sync |
| `data/clubs.json` | from 31 entries to 8. Osher Ad has `has_club_data: false` and `no_club: true` **[REV6]** |
| `data/chains.json` | from 31 real entries to 8 (colours, names, aliases) |
| `priceil-provider.ts`, `KNOWN_CHAIN_NAMES`, `KNOWN_STORE_ADDRESSES` | delete the entries of removed chains: Hazi Hinam and H. Cohen |
| `providers/mock/mock-provider.ts` | no change needed: the demo keeps its own made-up chains, Osher Ad included. For Mega, see R32 |
| a database cleanup | delete `price_cache` and `fetch_jobs` rows of stores that no longer exist, after a backup |

**6c. What has to follow in the API and the apps.** These read the `stores` table, so they need a test, not new filtering:
- `POST /v1/baskets/compare` and `GET /v1/compare/stream`: stores, `meta.clubs.chains`, stores with no known location, and the "nearest
  store" and city list shown when nothing is in range;
- `GET /v1/stores/near`, `GET /v1/clubs`, `POST /v1/areas/prepare`, and the store counts in `/v1/health` and `/v1/status`;
- the background price refresh, which then spends PriceIL's free quota on the 8 chains only;
- the clubs screens' list "chains without club data". Keep it: it holds Osher Ad, with the text of Step 4, and also
  a chain with club support after a failed daily run.

**6d. Tests to update:** `chains.test.ts` (expects 37 chains, which become 14: 8 real
and 6 demo; its list of major chains loses Hazi Hinam and Keshet Teamim, while Machsanei HaShuk and Osher Ad stay), the
PriceIL provider and city tests that count chains or stores, the demo club tests, and the browser tests that expect a chain without
club data.

**New tests**
- With `selected`, a PriceIL list of all 31 chains gives stores of the 8 only, and the same cities for those stores as with `all`.
- Each endpoint in 6c returns no removed chain id, also on an old database with store sync off.
- **[REV5]** Machsanei HaShuk appears in results, near-by stores and the clubs endpoint with its promotions and card club, as after Step 4.
- **[REV6]** Osher Ad appears there with its public promotions, a current promotion state, `clubData: false` and `noClub: true`, as after Step 4.
- A chain with club support whose daily run failed still appears, with regular prices.
- Going from `all` to `selected` and back restores the same stores and positions.

**Done when:** on a copy of the real database, no response of any endpoint contains one of the 23 removed chain ids; every chain
that stays gives the same prices as before the step for the 9 eval baskets; and a table shows, for the four popular-basket areas, how many stores are left.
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
   | `docs/TRANSPARENCY_NOTES.md` | the four new chains: portal, file format, club codes, the double-discount result, 3-day run, impact |
   | `docs/CLUBS_DATA.md` | the table of chains that are read, the club names, and the per-chain "club data" column |
   | `README.md` | supported chains, settings, data sources and the feature table |
   | `docs/DECISIONS.md` | one entry each for the chain key, the class-per-portal design, the short-code fix, the order of the chains, and the list of chains that stay, with the owner's rule that each has a club and the exception for Osher Ad (public promotions, no club) **[REV6]**; and the club-code rule for branches 97 and 202 **[REV5]** |
   | `docs/RUNBOOK.md` | the daily job's chains, the dry run, the rollback table of this plan, re-running the store mapping |
   | `docs/ARCHITECTURE.md`, `docs/TECHNICAL.md` | the chain registry and the Cerberus and Laib adapters, wherever adapters or settings are described |
   | `docs/PHASE11_LAYER1_DESIGN.md` | a note that two chains joined, with their price-file results; the design text stays |
   | `docs/GLOSSARY.md` | the "Portal" entry, which lists the chains; add "Cerberus" and "sub-chain" if missing |
   | `docs/WORK_PLAN.md` | this work as Phase 13 |
   | `docs/BACKLOG.md` | what was left out: more chains (R23), "second at X %" deals (R4), the produce map (R28) |
   | `docs/CONTRIBUTING.md` | the allowed public portal accounts, if Step 2 did not already do it |
   | `README.md`, `docs/TECHNICAL.md`, `docs/API.md`, `docs/BRAND_ASSETS.md`, `docs/CLUBS_DATA.md` | which chains the app covers after Step 6: the 31- and 37-chain texts and the number of branches; that Osher Ad has public promotions and no club; `CHAIN_SCOPE` |
   | `docs/CONTRIBUTING.md` | the dead-code check as part of the merge checks |
   | `CHANGELOG.md` | the release entry, with the removed chains named |

3. **Check, do not assume.** Search all Markdown files for the four old chain names, for "four chains" and for "private". Every hit is
   updated, or left on purpose because it is history. `docs/history/` and dated measurements are not rewritten.
4. Update `docs/openapi.json` and `docs/API.md` only if a response changed. This plan expects two changes: the status
   warning in Step 1, and the optional `noClub` and `publicDeals` in `GET /v1/clubs` and in `meta.clubs.chains` of a comparison (Step 4) **[REV6]**.
5. Mark this note as implemented, with what differed from the plan.

**Done when:** the search in point 3 has no unexplained hit, every link in the changed files opens, and
`bash scripts/hygiene.sh <branch>` shows no FAIL.
**Rollback:** revert the documentation commit. It has no effect on the app.

### Step 9: Release

1. **[NEW]** Fix the Docker image first: copy `transparency-stores.json` and `eval-baskets.json` into `config/`, set
   `TRANSPARENCY_STORES_FILE` and `PRICE_FILES_EVAL_FILE` in the Dockerfile and in `docker-compose.yml`, and add a CI check that the
   container finds the mapping. This matters only if production runs in Docker, and it affects the four existing chains too.
2. Check the clubs screen in the web and mobile apps: all three new clubs appear with the right names, and ticking one changes a price.
   **[REV6]** Osher Ad appears with "אין מועדון. המבצעים פתוחים לכולם", and its promotions show in the results.
3. Back up the database, then release in this order, with a day between them:
   - Tiv Taam or Yohananof alone, public promotions only;
   - that chain's club;
   - the second chain, the same way;
   - **[REV5]** Machsanei HaShuk, the same way: public promotions, then the card;
   - **[REV6]** Osher Ad, public promotions only. It does not depend on any club question, so it can also go first;
   - **[NEW]** last and on its own, `CHAIN_SCOPE=selected`, so its effect on results can be told apart from the new chains.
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
| Portal access | Inheritance: `BaseAdapter` → `ShufersalAdapter`, `CarrefourAdapter`, `LaibAdapter` (Victory, Machsanei HaShuk), `CerberusAdapter` | portals behave differently |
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
  normalizeClub?: (promo: RawPromotion, fileStoreId: string) => string;   // [REV5] Machsanei HaShuk, branches 97 and 202
}
```

`ChainKey` is derived from the registry with `as const satisfies`, so a typo in a key fails the type check.

**[NEW] What stays out of the profile:** `promo_on_top`, club codes and club names stay in `data/clubs.json`, and store pairs stay in
`data/transparency-stores.json`. **[FIXED]** Changing them needs no code change, but it does need a restart, and in Docker a new image
or a mounted file.

### Sub-chain 000 vs 001

- Rami Levy's files are named `…-001-<store>-…`. So do Osher Ad's **[REV6]**. Yohananof and Tiv Taam use `…-000-<store>-…`.
- For those two, reusing `RamiLevyAdapter` with only a new user name would find no files, fail the chain, and trigger the hourly repeat for all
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
| R2 | What Yohananof's code 1 is | The file calls it "מועדון עובדים" (employees' club), yet the deals read as customer-club deals. Three branches show the same label. A web search on 2026-12-22 found no official club terms. | Ask at a branch or read the club's terms by hand. If it is for employees only, do not offer it. Otherwise show a name like "מועדון הלקוחות של יוחננוף". Step 4. **[REV5]** The 2014 regulations define code 1 as "club" and leave employee deals out of the file, which supports a customer club. It is no proof: Machsanei HaShuk does publish employee deals under code 1. |
| R3 | Tiv Taam's club name | The file says "המועדון החדש". Press reports say TivClub, with 3 % back in TivCoins. | Use the name members see, after checking the club's terms by hand. Do not model the 3 % back; it is not a shelf price. Step 4 |
| R4 | Promotions the app cannot use | Yohananof loses 8 % of promotions, known in detail (§1.3). For Tiv Taam most item rows have no reward type, and the lost club deals were not counted. | Keep skipping and counting, never guess. If many real "second at X %" deals are lost, plan support for them as separate work. Step 0 |
| R9 | Is PriceIL's price the regular one? | Not checked for any of the four new chains. | `promo_on_top` stays `false` until the check passes. Step 4 |
| R15 **[NEW]** | Personal offers that are not marked as coupons | The public Tiv Taam report shows "הנחה DM 10%" and "קופון 25 ש"ח הנחה אלטמן" with the coupon flag off. | List kept promotions whose text contains "קופון", "DM" or "אישי". If any would change a price, add a skip rule. Step 0 |
| R16 **[NEW]** | Small branches and check F1 | If branch 015 (7,235 items) has the same 75 short codes, it passes only 98.96 % and its price file is rejected. | Do the short-code fix before shadow mode and test it on branch 015. Step 5 |
| R17 **[NEW]** | What the portal sends when a session expires | The code assumes 20 minutes. The portal's real limit is unknown. | Observe it once. Then sign in again and retry once when the answer is not a file. Steps 0–1 |

**Running it**

| # | Item | Why it is not certain | Recommendation and how to verify |
|---|---|---|---|
| R5 **[FIXED]** | Does a download need an Israeli address? | The machine of the Phase 10 run already downloads Rami Levy's files from this portal, so it is not a question there. It is open for any other host. | Test one download from the real production host. Step 0 |
| R7 | Are `Price` files really hourly? | They were seen in the list. Regularity was not checked. | Decide `priceDeltas` from 2 days of file times. Step 0 |
| R13 | One search per kind instead of per branch | Response size and speed are unknown. | Measure. Choose it if the answer stays under about 2 seconds. Step 0 |
| R18 **[NEW]** | Load on the shared portal | No rate limit is published (`TRANSPARENCY_NOTES.md` §1). Four chains would mean four times today's parallel use **[REV6]**. | One request at a time per portal, one sign-in per chain and run, and a pause after an HTTP 429 or 503. Step 1 |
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
| R23 **[NEW]** | More chains on this portal | The ministry list also shows Keshet Teamim (`Keshet`), Stop Market (`Stop_Market`), Politzer (`politzer`) and Dor Alon (`doralon`). The first three are already in `clubs.json`; Dor Alon is not. | Not in this plan. Afterwards each is one profile, one store mapping and one 3-day run. Step 6 removes them until then. Osher Ad is in this plan now **[REV6]**. |
| R24 **[NEW]** | One checklist per chain | Adding a chain touches a registry, two JSON files, two tests and several documents. | Write `docs/ADDING_A_CHAIN.md` from Steps 2–4 while doing this work. |
| R25 **[NEW]** | A test that keeps the registry complete | A chain could be added without fixtures, a match rate or a `promo_on_top` value. | One test over all profiles: unique key and chain id, a `clubs.json` entry with an explicit `promo_on_top`, a fixture and a match rate. Step 2 |
| R26 **[NEW]** | A daily check against the live portal | Fixtures do not notice when the portal changes. | A manual script, kept out of CI, that signs in per Cerberus chain, lists one branch and parses one file. Step 1 |
| R27 **[NEW]** | Reuse of public sample files | The Yohananof sample is published under CC BY 4.0. | Do not copy third-party files into the repository. Build fixtures from the chain's own files. Step 4 |
| R28 **[NEW]** | Loose produce across chains | Internal codes differ between chains, so carrots at Yohananof cannot be compared with carrots elsewhere by code. The backlog already has a "produce map" item. | Keep it out of this plan and tell users nothing new about produce. |
| R29 **[NEW]** | Users who ticked a club that is later turned off | Not tested here. | Test that a saved club of a disabled chain changes no price and causes no error. Step 4 |
| R30 **[NEW]** | What users lose in Step 6 | 48 % of branches disappear. The discount chains Machsanei HaShuk and Osher Ad stay, which lowers the risk, but the real cheapest store near a user may still be one that was removed. | Before switching, compare the 9 eval baskets in the four popular-basket areas with both scopes: how often does the cheapest store change, and by how much? Say in the app which chains are compared. Step 6 |
| R31 **[NEW]** | A new chain that turns out to have no usable club | If Yohananof's code 1 is for employees only (R2), or Tiv Taam gets a no-go in Step 0, it would be another chain without club support. The list in Step 6 is explicit, so nothing is removed by itself. | **[REV5]** Such a chain would not meet the owner's wish that every chain that stays has a club. Bring it to the owner with the Step 0 findings. It could stay with public promotions only, like Osher Ad. Before Step 6 |
| R32 **[NEW]** | Demo mode | Demo Osher Ad can remain as the demo's chain without a club, which now matches the real one. Mega exists only in the demo, with a made-up club. | Recommendation: leave the demo as it is. Its data is labelled as made up, and the tests depend on it. Step 6 |
| R33 **[NEW]** | Parked Phase 11 code | It is unused today but was written on purpose for comparing on file prices. | Recommendation: keep it and list it in the `knip` configuration with the reason. Delete it only if the owner drops that plan. Step 7 |
| R34 **[NEW]** | Endpoints no app calls | The repository is public now, so someone else could use them. That was not checked. | Recommendation: remove them in a release that says so in the changelog, or keep them on purpose. Step 7 |
| R35 **[NEW]** | How long `CHAIN_SCOPE` stays | A switch that nobody uses becomes dead code itself. | Remove it, and the `all` path, after two weeks in production with no return to `all`. |
| R36 **[NEW]** | Fewer stores to compare with | A borrowed price is checked against at least 2 other stores' own prices (`dropImplausibleBorrowed`). With fewer stores the check is skipped more often. | Count skipped checks with both scopes. If they rise, also compare with the chain's own file price. Step 6 |
| R37 **[NEW]** | Products sold only at removed chains | Search still finds them, and the comparison then has no store for them. | Measure how often this happens. If often, mark such a product as unavailable instead of hiding it. Step 6 |
| R38 **[NEW]** | Comparing chains with and without promotions | **[REV6]** Settled by the decision on Osher Ad: after Step 4 all 8 chains have promotions. Until its promotions are on, or after a failed run, a chain is compared by regular price and can look dearer than it is. | Turn Osher Ad's promotions on before Step 6 goes live. For a failed run the badge "מבצעים לא עדכניים" already exists on the web; the mobile app does not show it (§1.7). Step 9 |
| R39 **[REV5]** | Who gets Machsanei HaShuk's "W CARD" deals | Probably only holders of the WINCARD credit card. This rests on the name and on the meaning of code 2 in the regulations (§1.8). The chain's pages that were read do not say it. | Read the card's terms or ask at a branch. Until then do not turn the club on. If free-club members get them too, change the club's name. Step 4 |
| R40 **[REV5]** | Branches 97 and 202 | They mark the same card deals with code 1, which elsewhere means employee deals. It may be a mistake that the chain corrects, or that spreads to other branches. | The hook of Step 2 is narrow on purpose. Report any "W CARD" deal whose code is not 2 after the hook, so a new branch is noticed. Steps 0 and 4 |
| R41 **[REV5]** | Limits written only in the text | A deal that says "limited to 2" without `RedemptionLimit` would be applied to any quantity. | Count them in Step 0. If they matter, skip or cap such a deal by a tested rule for this chain, never by guessing. Step 4 |
| R42 **[REV5]** | Machsanei HaShuk's portal from outside Israel | It did not answer the research browser. Others report the same from foreign servers. The machine that reads Victory's files already uses this portal. | Test from the real production host. Step 0 |
| R43 **[REV5]** | The public copy may differ from the original | Everything in §1.8 about deals rests on it. | Compare it with the original files of Step 0 and correct §1.8. |
| R44 **[REV5]** | Every chain that stays has a club | Settled today for 4 chains. Yohananof depends on R2, Tiv Taam on R1, Machsanei HaShuk on R39. Osher Ad apparently has none and stays by the owner's decision **[REV6]**. | Check the list again after Step 0, before Step 6 removes anything. |
| R45 **[REV6]** | A club at Osher Ad after all | The evidence against a club is good but not complete: the site's 2023 policy mentions one, and the page "Hot Osherad" was never read. | Read that page by hand once. Warn when a `ClubID` other than 0 appears in its files. If a club is found, it needs a `clubs` entry, `has_club_data: true` and no `no_club`; the rest is in place. Steps 0 and 4 |
| R46 **[REV6]** | Osher Ad's 24 branches and the compared areas | With few branches, the chain may have none in the areas the app reads (see R22), and one unmatched branch is already 4 %. | Compare once near a mapped branch before the 3-day run. Steps 3 and 4 |

## 5. Decisions that are the owner's

1. Go for Step 0, and from which machine.
2. Which chain goes first (R11).
3. Whether Yohananof's code 1 is offered as a customer club (R2).
4. The few PriceIL requests for the double-discount check (Step 4), and the agreement check (Step 5).
5. What to do with a new chain that turns out to have no usable club (R31, R44).
6. Going live with 8 chains, after seeing the comparison of R30.
7. The API endpoints that no app calls, and the parked Phase 11 code (R33, R34).
8. **[REV6]** Closed: the "no promotion data" note is not needed once Osher Ad has promotions (R38).
9. **[REV6]** Closed on 2026-12-22: Osher Ad stays, with the promotions that are open to everyone and no club.
10. **[REV5]** The name shown for Machsanei HaShuk's club, after R39.
