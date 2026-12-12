# Price-transparency files — Phase 10 spike

Researched on 2026-12-06 for Phase 10 (decision 5: **club and promotion prices only**; PriceIL stays the regular-price source).
Chains: Shufersal, Rami Levy, Carrefour, Victory. Only the published price files and the portals' own file lists were read; one
PromoFull per chain (two for Shufersal and Victory, to compare branches) and each chain's Stores file were downloaded to a temp
folder outside the repository. The store and barcode comparisons ran against a read-only copy of `grocery.db`. No ingestion code,
schema or UI exists yet.

## 1. Where each chain publishes

All four follow the regulations' file scheme: `<Type><ChainId>-<SubChain>-<Store>-<YYYYMMDD>-<HHMMSS>` with
`Type` ∈ `Stores`, `Price`, `PriceFull`, `Promo`, `PromoFull` (Shufersal: `Promo`/`PromoFull` listed as "Promos"/"PromosFull").

| | Shufersal | Rami Levy | Carrefour | Victory |
|---|---|---|---|---|
| Chain id (= `chains.id`) | 7290027600007 | 7290058140886 | 7290055700007 | 7290696200003 |
| Portal | `prices.shufersal.co.il` | `url.publishedprices.co.il` (shared NCR "Cerberus" server, used by several chains) | `prices.carrefour.co.il` | `laibcatalog.co.il` (shared portal, several chains) |
| Login | none | public account: user `RamiLevi`, empty password; the login form needs the CSRF token from the login page and keeps a session cookie | none | none |
| File list | `FileObject/UpdateCategory?catID=<1–5>&storeId=<n>` (HTML table, paged; PromosFull = 22 pages for all stores) | `/file/json/dir` (JSON, after login) | file list embedded in the page as JSON; files at `/<YYYYMMDD>/<name>` | `webapi/api/getfiles` (JSON: branch, name, type, date, size); files at `webapi/<chainId>/<name>` |
| Download links | Azure blob links with a short-lived signature: list, then download at once | file links from the list, with the same session | plain links | plain links |
| Compression | gzip | PromoFull gzip; Stores plain XML | PromoFull gzip; Stores plain XML | gzip |
| Encoding | UTF-8 with BOM | Stores UTF-16LE with BOM; Promo UTF-8 | Stores UTF-16LE with BOM; Promo UTF-8 | UTF-8, no BOM |
| PromoFull time (observed 2026-12-06) | 03:00 | spread 00:10–06:00 | ~05:10 | ~05:05–05:25 |
| Promo / Price deltas | Price about hourly | through the day | Price at 08:00 and 11:00 | Promo and Price hourly (320 Promo deltas by 10:00 across 70 branches, ~15 kB each) |
| Stores file | daily | daily ~05:05 | daily | daily 06:01 |

**Terms and automated access.** The files are published under the Food Act's price-transparency regulations, which require
chains to publish them for free public use. None of the four portals has a page that restricts or forbids automated downloads,
and none publishes a rate limit. Victory's portal links to two regulation documents, `Content/MatrixCatalogRegulations.pdf` and
`NBCompetitionRegulations.aspx`. I could not extract the text of the PDF, so **the owner should read it before ingestion starts**.
*Resolved 2026-12-06:* the owner read `MatrixCatalogRegulations.pdf` (the Nibit portal's site policy). It says the portal exists for
downloading the price-transparency files under the food law and places no restriction on automated access, request frequency or
use of the data; it has only standard liability disclaimers. Victory was approved and enabled the same day.
Rami Levy's portal is a login form whose credentials the chain itself publishes as public access. Using them is the intended
route, not a workaround.

**Download pattern for ingestion:** one list request and then one PromoFull per store per day. Nothing else on the chains'
websites is touched.

## 2. PromoFull, one branch per chain

Branches: Shufersal 1, Rami Levy 733 (Ben Yehuda, Tel Aviv), Carrefour 89 (City TLV), Victory 65 (Dizengoff). The files carry
both promotions that are active now and promotions that have ended or not started yet, so every promotion has to be filtered
by its dates.

### Size and shape

| | Shufersal | Rami Levy | Carrefour | Victory |
|---|---|---|---|---|
| Compressed / unpacked | 134 kB / 5.05 MB | 136 kB / 3.1 MB | 249 kB / 5.76 MB | 105 kB / 5.15 MB |
| Promotions (active now) | 1,369 (1,369) | 929 (929) | 1,644 (1,644) | 3,027 (2,867) |
| Promotion items / distinct barcodes | 7,613 / 3,885 | 4,638 / 3,800 | 8,505 / 6,231 | 3,066 / 2,840 |
| Items per promotion (median / p95 / max) | 2 / 9 / 559 | small | small | 1 / 1 / few |
| ClubID ≠ 0 | 1 | 6 | 92 | 163 |
| Coupon-only (`AdditionalIsCoupon=1`) | 111 | 237 | 103 | 10 |
| More than one group | 51 | 16 | 53 | 5 |
| `MinPurchaseAmount` | 39 | 3 | 14 | 53 |
| Hour / day window | 0 | 0 | 1,115, of which 1,112 cover the whole day (00:01–23:59) | 243 apparent windows; see the correction in §7: the hour fields repeat the start and end date-time, so none is a daily window |
| Weighted items | 393 | some | some | some |

### Structure

```
Promotion            ← conditions: dates, ClubID, AdditionalIsCoupon, AdditionalRestrictions, RedemptionLimit,
  │                    AllowMultipleDiscounts, IsGiftItem, hours/days, MinNoOfItemOffered, Remarks
  ├─ Groups/Group    ← MinPurchaseAmount (basket threshold), DiscountType
  └─ PromotionItems/PromotionItem
                     ← ItemCode (barcode), RewardType, MinQty, MaxQty, DiscountRate, DiscountedPrice, bIsWeighted
```

Membership, dates, coupon status and the purchase threshold are set **on the promotion** (the threshold on its group). The
reward is written **on each item**, but within a promotion the items repeat the same reward (mixed reward types: Shufersal 50 of
1,369, otherwise rare). One promotion = one rule over a set of barcodes.

### RewardType, as the files use it

This is read from the values and descriptions, not from a specification.

| RewardType | What it is (samples) | Fields | Engine rule |
|---|---|---|---|
| 1 | "N for ₪P" on one product ("2 ב-19.90") | `MinQty`=N, `DiscountedPrice`=P total | `bundle {quantity: N, price: P}` ✔ |
| 10 | "N for ₪P" across a group ("2 ב-16 כולל", "6 ב-10" mix and match); also coupon gifts at 100 % | same | `bundle` over the group's products ✔ (the engine's item promos are already mix-and-match); coupon ones excluded |
| 3 | fixed sale price per unit or per kg ("22.90", "סופגניה 2.5") | `DiscountedPrice`; `MinQty` 1, or 0.01–0.3 for weighted items | `unit_price {price}` ✔ (weighted: per kg) |
| 2 | percent off ("20% הנחה"); at 100 % it is a gift coupon | `DiscountRate`, sometimes `DiscountedPrice` | `percent {percent, minQty}` ✔; 100 %/coupon excluded |
| 0 | mostly Shufersal coupons; Victory "1+1" with only a unit price | `DiscountedPrice` | ✘ ambiguous → skipped (16–53 promotions per file) |
| 12 | one Shufersal credit-card deal ("SBOX … דיל שלי יוניברס"), 265 items without a price | — | ✘ skipped |

Other fields:

| Field | Meaning | Engine | Phase 10 handling |
|---|---|---|---|
| `MinPurchaseAmount` | basket threshold ("מעל 75", "מעל 100") | `minPurchase` ✔ | mapped |
| `RedemptionLimit` | times per basket | `maxApplications` ✔ | mapped; 0 = unlimited |
| `AllowMultipleDiscounts` | stacking | The engine never stacks, except a percent marked stackable. Treating every promotion as non-stacking is conservative: it can only miss a saving, never invent one. | non-stacking |
| `AdditionalIsCoupon=1` | needs a printed or app coupon | — | **exclude**: a shopper can't be assumed to hold the coupon |
| `IsGiftItem` | unreliable: set on ordinary sale-price promotions (Carrefour 1,041, Victory 1,045, Rami Levy 405, almost all RewardType 3) | — | ignore |
| `AdditionalRestrictions` | Victory: the same boilerplate on all 3,027 ("הרשת רשאית להפסיק את המבצע…"); empty elsewhere | — | ignore |
| Hours / days | Carrefour: whole-day boilerplate (6 real windows on 2026-12-06). Victory: the hour fields repeat the promotion's start and end date-time (§7), not a daily window. | no time-of-day in the engine | skip promotions with a real window |
| More than one group | a promotion with two or more groups ("buy from A and from B") | the engine allows one group per promotion | skip (≤ 53 per file) |
| Weighted bundles | `MinQty` fractions with a bundle reward | the engine never puts weighted lines into bundles | skip; weighted `unit_price` and `percent` are fine |

**What the optimiser can take:** percent, unit price, single and mix-and-match multi-buy, minimum purchase and redemption limits,
which together cover the large majority of promotion items in every file. **What it cannot take:**
- coupon-only promotions;
- multi-group promotions;
- time windows;
- RewardType 0 and 12;
- weighted bundles.

These are filtered out at ingestion and counted, never approximated (decision of 2026-12-01: no estimated discounts).

### ClubID

The number is the same code in every chain (Shufersal labels its codes):

| Code | Meaning |
|---|---|
| 0 | all customers ("כלל הלקוחות") |
| 1 | the chain's own club |
| 2 | the chain's credit-card club ("מועדון אשראי של הקמעונאי") |
| 3 | other conditions, in practice payment means |

Each chain writes the club differently:

| Chain | How ClubID is written | Values seen |
|---|---|---|
| Shufersal | `"<code> - <label>"` | `0 - כלל הלקוחות`; `2 - מועדון אשראי של הקמעונאי` (1 promotion, the RewardType 12 deal) |
| Rami Levy | a boolean expression | `((2=מועדון לקוחות אשראי))&(3=תווי זיכוי מימוש\|3=מולטיפס תו רמי לוי\|3=עיגול אגורות)` ×4: credit club AND a payment means. `(1=מועדון שיווק השקמה\|1=מועדון חברתי)` ×2: marketing or social club. |
| Carrefour | an expression | `(2=מועדון קרפור אשראי\|2=מועדון אפליקציה)` ×51: credit club OR app. `2=מועדון קרפור אשראי` ×27. `(0=מועדון קרפור אשראי\|0=מועדון אפליקציה)` ×14: code 0 yet names clubs, treated as club-only to be safe. |
| Victory | a bare `2` | 163 promotions; no label. Victory's club is the credit-card club. |

Ingestion therefore needs a small parser that turns the expression into a set of club alternatives. It stores each chain club as
a club id (e.g. `<chainId>:2`) with its label from the file, so the existing clubs sheet can offer it.
- Rami Levy's "credit club AND payment means" can't be checked against a user's settings, so it is skipped.
- Code 3 on its own is skipped too.

### Encoding quirks

| Quirk | Where |
|---|---|
| Stores files in UTF-16LE with BOM | Rami Levy, Carrefour |
| PromoFull in UTF-8, with BOM | Shufersal |
| PromoFull in UTF-8, without BOM | Victory |
| Element name case varies (`StoreID` / `StoreId`, `ClubID` / `ClubId`), so names must be matched case-insensitively | across chains |
| Times written as `HH:MM:SS.fff` | Carrefour |
| Times written as `HH:MM:SS` | Victory |
| Decimal quantities written as `2.00` | Shufersal, Carrefour |
| Decimal quantities written as `2` | Rami Levy |
| `PromotionID` repeats inside one file: 3,027 promotions, 1,176 distinct ids. The key has to be the id plus a hash of the content. | Victory |

Nothing needed windows-1255, but the reader handles it.

## 3. Mapping to grocery.db

### Stores

`stores.id` is PriceIL's store id. It never equals the chain's `StoreID`: 0 equal ids in all four chains. So the mapping must be
explicit. Matching by normalised store name (chain words stripped) gives:

| Chain | Stores in file | Stores in DB | Matched | Rate | Unmatched / notes |
|---|---|---|---|---|---|
| Shufersal | 418 | 454 | 418 | **92.1 %** | 31 unmatched, 5 ambiguous. Almost all are Yuniverse/Deal banners whose PriceIL names differ. 29 file stores match two DB rows (PriceIL lists the same branch under two ids). |
| Rami Levy | 99 | 98 | 94 | **95.9 %** | 2 unmatched (two Netanya branches named only "נתניה"), 2 ambiguous |
| Carrefour | 147 | 208 | 201 | **96.6 %** | 7 unmatched (hyper/market renames); 57 file stores match two DB rows |
| Victory | 70 | 67 | 66 | **98.5 %** | 1 unmatched (Lincoln, Tel Aviv) |

- The match should be stored as a table, (chain store id → DB store ids), rebuilt from the daily Stores file, with a manual
  override list for the leftovers.
- One file store can feed two DB rows.

### Barcodes

Real products are matched through `product_aliases` (`chain_id='priceil'`, `b:<barcode>`). `products.gtin` is only set on demo
products.

**Caveat:** the local data is test data. The registry has **121 real products (209 barcodes)**, the price cache holds 3 products
(25 store barcodes), and `compare_log` has 34 rows, mostly measurement runs over the same 3 products. The popular basket has 6
barcodes. These numbers say little about a real shopper's basket.

Overlap with promotions that are active now at that branch:

| | Shufersal 1 | Rami Levy 733 | Carrefour 89 | Victory 65 |
|---|---|---|---|---|
| Registry products on a promotion | 2 / 121 | 3 / 121 | 2 / 121 | 1 / 121 |
| Registry barcodes | 5 / 209 | 5 / 209 | 2 / 209 | 1 / 209 |
| Cached store barcodes | 0 / 25 | 1 / 25 | 0 / 25 | 0 / 25 |
| Popular-basket barcodes | 0 / 6 | 0 / 6 | 1 / 6 | 0 / 6 |
| Registry products on a **club** promotion | 0 | 0 | 0 | 0 |

A branch promotes 2,800–6,200 barcodes, a few percent of a supermarket's range. That is why only 1–2.5 % of the registry is
on a promotion at one branch, and none on a club promotion. **This is the main risk of the phase:** on today's baskets the
visible gain will be small, and club prices in particular will rarely show up. The benefit grows with real usage and larger
baskets. It has to be measured again on real compare_log data after a few weeks, before more is invested (Phase 11).

## 4. Costs

**Branches differ.** I compared two branches of the same chain:
- **Shufersal 1 and 2:** 86 % of promotion ids shared, about 75 % identical in content (same items, prices, dates).
- **Victory 65 and 1:** 50 % of ids shared (ids repeat, see above). By content hash, most single-item promotions are the same.

So promotions must be applied **per store**, but most definitions repeat across a chain's stores.

| | Per file | ~40 stores a day (three areas, 3 km; about 10 per chain) |
|---|---|---|
| Download | 0.4–1 s, 105–250 kB | ~6 MB, under a minute run one after another |
| Unpack + parse | 20 ms read + 120–210 ms parse, 3–6 MB of XML | ~180 MB parsed in memory, ~8 s CPU |
| Requests | one list request + one file | ~45 requests a day |

Hourly Promo deltas are not needed at first. PromoFull is published early every morning, and the engine filters by date. One
daily run after 06:30 covers all four chains.

**Database growth.** One store yields about 3,000–8,500 promotion items, about 6,000 on average.

| Option | Rows | Size |
|---|---|---|
| Stored naively per store | ~240,000 item rows for 40 stores | ~20–25 MB |
| Defined once per chain (deduplicated by content hash), linked to stores | about 1.5–2× one store's items per chain, ~50–80k item rows plus ~60k store↔promotion links | **~5–8 MB** |

Either way the size stays flat: each day's file replaces the previous day's rows, and no history is kept. Only expressible,
non-coupon promotions are stored. Items whose barcode is not in the registry are kept as well, so a newly added product finds its
promotions at once.

## 5. Go / no-go

| Chain | Verdict | Conditions |
|---|---|---|
| Shufersal | **Go** | Download right after listing (the links expire). Yuniverse/Deal branches need the manual override list. Only 1 club promotion, so it mostly adds regular promotions. |
| Rami Levy | **Go** | Log in with the published public account. PromoFull time varies, so the daily run waits until 06:30. Club expressions with "AND payment means" are skipped. |
| Carrefour | **Go** | The richest club data (92 club promotions). Treat `0=…` club expressions as club-only. Map one file store to both PriceIL rows. |
| Victory | **Go** (approved 2026-12-06 after the owner read the portal's regulations PDF; enabled from day 2 of the unattended run) | Key promotions by id + content hash. (The "time windows" counted here turned out to be repeated start/end date-times, §7.) Ignore the boilerplate restrictions. Label club `2` as Victory's credit club. |

**Recommended cache granularity:**
- promotion definitions **per chain**, deduplicated by content hash;
- applied **per store** through a store↔promotion link;
- refreshed **once a day** from PromoFull, for the stores in the bounded areas only;
- each day's data replaces the previous day's, with no history kept;
- the chain-store → DB-store map rebuilt daily from the Stores file, plus a manual override list.

## 6. Double-discount check (Phase 10, step 0)

**Question:** is PriceIL's shelf price for a promoted product the regular price, or does it already include the sale? If it
already included the sale, applying the promotion would count the discount twice.

**Method (2026-12-06, about 11:20):**
- One branch per chain, the same branches as the spike: Shufersal 1 = DB 525, Rami Levy 733 = DB 493, Carrefour 89 = DB 1571,
  Victory 65 = DB 1477.
- Samples: barcodes from that day's PromoFull in promotions that are active now, public (ClubID 0), not coupon-only, with a fixed
  sale price (RewardType 3), not weighted, and with the sale price below the regular price. They were spread across the file.
- The regular price comes from the same branch's PriceFull of the same morning (`ItemPrice`).
- The PriceIL price comes from `POST /basket/total` for that DB store, with no fallback prices.
- 11 PriceIL calls in all: one probe and two sample rounds. One Victory call failed because PriceIL did not know one of the
  barcodes, so I repeated it without that barcode.

| Chain | Sampled | PriceIL = regular | PriceIL = sale price | Other | No PriceIL price at that store (0) |
|---|---|---|---|---|---|
| Shufersal | 8 | 6 | 0 | 0 | 2 |
| Rami Levy | 16 | 2 | 0 | 1 (19.80 against regular 19.90, sale 17.90) | 13 |
| Carrefour | 8 | 7 | 0 | 0 | 1 |
| Victory | 8 (+1 unknown to PriceIL) | 3 | 0 | 0 | 5 |

Some examples, as regular → sale price, with what PriceIL returned:

| Chain | Product | Regular → sale | PriceIL |
|---|---|---|---|
| Shufersal | Bulgarian cheese | ₪29.90 → ₪22.90 | ₪29.90 |
| Carrefour | 3560071601607 | ₪49.90 → ₪29.90 | ₪49.90 |
| Carrefour | 7613039770450 | ₪43.90 → ₪28.90 | ₪43.90 |
| Victory | 7290020452917 | ₪24.90 → ₪19.90 | ₪24.90 |

**Finding:** in all 19 cases where PriceIL had a price, it matched the file's **regular** price. The one exception was a Rami Levy
item 10 agorot below regular, still far from the sale price; that looks like an older regular price, not a sale. PriceIL never
returned the sale price. **The promotion is applied on top of PriceIL's price for all four chains.** The rule is still kept per
chain (`promoOnTop`, with a tolerance), so that if a chain's PriceIL price later starts to follow sale prices, its promotions can
be turned off without touching the others. "PriceIL ≈ regular" is also checked per item at ingestion:
- the file's `ItemPrice` is not stored;
- instead, a promotion is never applied when the result would be above PriceIL's price for that item.

**Correction (found while building the store mapping, step 2):** Rami Levy has two branches named "בן יהודה תל אביב": 733 at
Ben Yehuda 23 (DB 489) and 737 at Ben Yehuda 174 (DB 493). The spike paired 733 with DB 493 because it matched by name alone, so the
Rami Levy row above compares branch 733's file prices with branch 737's PriceIL prices. The two branches share the chain's prices
for most items, which is why the 3 priced items still lined up with the regular price. But the 13 zeros say nothing about PriceIL's
coverage at either branch: they may simply be items one branch sells and the other doesn't. The check is not repeated, because the
PriceIL quota is frozen from step 1 on.

The conclusion still stands on the other three chains (16 of 16 at the right branch). In 3 of 3 Rami Levy cases PriceIL showed
the regular price, never the sale price. The per-item guard below protects Rami Levy whatever the case. The mapping
(`data/transparency-stores.json`) now tells same-name branches apart by address.

## 7. Ingestion as built (steps 1–5)

- **Store mapping** (`data/transparency-stores.json`, `pnpm transparency:stores`): DB stores matched to a file store, Shufersal
  97.1 %, Rami Levy 100 %, Carrefour 96.6 %, Victory 98.5 %. Names are compared without spaces, punctuation or the chain's own
  name; same-name branches are told apart by address; a short manual list covers renamed sub-brand branches. A test fails if a
  chain drops below the spike's rate.
- **Parser** (`apps/api/src/transparency/parse.ts`), on the spike's files: promotions kept per file, Shufersal 1,220, Rami Levy
  666, Carrefour 1,519, Victory 3,005, in 0.5–1.3 s each (streamed gunzip + XML, nothing written to disk). Skipped and counted per
  reason, never approximated: coupon, gift (100 % off), multi-group, real time window, weighted bundle, unsupported reward type,
  club condition (an `&` expression, or club code 3 = payment means), ended, invalid.
- **Correction, Victory time windows:** the spike counted 243 Victory promotions with an hour window. Reading the parsed records
  showed that Victory's `PromotionStartHour` / `PromotionEndHour` repeat the promotion's start and end date-time; they are not daily
  windows. The parser therefore treats them as whole-day, and 0 Victory promotions are skipped as time windows.
- **Victory** was added to `TRANSPARENCY_CHAINS` on 2026-12-06 after the owner approved it (§1). The API was restarted with it after
  that day's run; the run day is kept in the database, so Victory's first run is 2026-12-07 and the unattended days continue.
- **Daily run:** after 06:30 Israel time, on the API's own timer; the branches inside the areas users compared in the last 30 days
  plus the popular baskets' areas; chains in parallel, one file at a time per chain; a file with the same checksum as last time is
  not parsed again; a failed chain is retried after an hour and keeps regular prices (`clubData` false) until a run succeeds.
  Promotions from a file older than 36 h, or outside their dates, never apply.
- **First unattended run (2026-12-06, 12:41–12:43 Israel time, real API, `REFRESH_ENABLED=false`, `STORE_SYNC_ENABLED=false`):**

| Chain | Branches in compared areas | Stored | Failed | Promotions kept | Skipped (coupon / multi-group / weighted bundle / club condition / other) |
|---|---|---|---|---|---|
| Shufersal | 24 | 24 | 0 | 22,784 | 1,985 / 449 / 240 / 0 / 1 |
| Rami Levy | 11 | 11 | 0 | 15,074 | 3,417 / 394 / 345 / 76 / 0 |
| Carrefour | 15 | 14 | 1 (one network error, branch 470) | 21,271 | 1,438 / 233 / 95 / 0 / 34 |

  PriceIL's limiter stayed at 18 of 18 free requests throughout.

## 8. Impact (step 8)

**Method.** Nine household baskets in `data/eval-baskets.json` (15–25 items each: family with kids, student, kosher mehadrin,
vegan, cleaning and toiletries, weekend hosting, baby, budget basics, healthy breakfast), built only from barcodes that Shufersal,
Rami Levy and Carrefour all list, and fixed before looking at which items have club deals. `pnpm transparency:impact` prices each
basket at one real branch per chain: the regular price from that branch's own PriceFull, the promotions from its PromoFull (both
from the chain's portal; no PriceIL call), through the engine's `applyClubPricing` and `priceBasket`, once as a non-member and
once as a member of the chain's club in `data/clubs.json`. Branches: Shufersal 1 (שלי בן יהודה, Tel Aviv), Rami Levy 1, Carrefour 89.
Rami Levy 737 was measured first, but it is a small branch that lacks up to 7 of a basket's items; branch 1 carries nearly all of them.

**Day 1 (2026-12-06):**

Measured 2026-12-06T10:54Z. Regular prices from each branch's PriceFull; promotions from its PromoFull (club off = public promotions only; club on = also the chain's club prices).

| Basket | Branch | Items found | Items with a public promo | Items with a club price | Total before | After (club off) | After (club on) | Saving club off | Saving club on |
|---|---|---|---|---|---|---|---|---|---|
| משפחה עם ילדים | שופרסל 1 | 25/25 | 4 | 0 | ₪513.14 | ₪492.84 | ₪492.84 | ₪20.30 (4.0%) | ₪20.30 (4.0%) |
| סטודנט | שופרסל 1 | 16/16 | 4 | 0 | ₪281.14 | ₪268.54 | ₪268.54 | ₪12.60 (4.5%) | ₪12.60 (4.5%) |
| כשר מהדרין | שופרסל 1 | 16/16 | 1 | 0 | ₪268.78 | ₪265.78 | ₪265.78 | ₪3.00 (1.1%) | ₪3.00 (1.1%) |
| טבעוני | שופרסל 1 | 20/20 | 3 | 0 | ₪395.60 | ₪374.00 | ₪374.00 | ₪21.60 (5.5%) | ₪21.60 (5.5%) |
| ניקיון וטואלטיקה | שופרסל 1 | 17/17 | 2 | 0 | ₪365.90 | ₪358.90 | ₪358.90 | ₪7.00 (1.9%) | ₪7.00 (1.9%) |
| אירוח בסוף השבוע | שופרסל 1 | 22/22 | 5 | 0 | ₪620.50 | ₪584.80 | ₪584.80 | ₪35.70 (5.8%) | ₪35.70 (5.8%) |
| תינוק | שופרסל 1 | 15/15 | 1 | 0 | ₪422.70 | ₪416.10 | ₪416.10 | ₪6.60 (1.6%) | ₪6.60 (1.6%) |
| בסיס חסכוני | שופרסל 1 | 18/18 | 4 | 0 | ₪321.32 | ₪306.82 | ₪306.82 | ₪14.50 (4.5%) | ₪14.50 (4.5%) |
| ארוחת בוקר בריאה | שופרסל 1 | 16/16 | 2 | 0 | ₪385.14 | ₪369.34 | ₪369.34 | ₪15.80 (4.1%) | ₪15.80 (4.1%) |
| משפחה עם ילדים | קרפור 89 | 25/25 | 1 | 0 | ₪521.24 | ₪515.24 | ₪515.24 | ₪6.00 (1.2%) | ₪6.00 (1.2%) |
| סטודנט | קרפור 89 | 16/16 | 5 | 0 | ₪290.14 | ₪273.54 | ₪273.54 | ₪16.60 (5.7%) | ₪16.60 (5.7%) |
| כשר מהדרין | קרפור 89 | 16/16 | 0 | 0 | ₪270.28 | ₪270.28 | ₪270.28 | ₪0.00 (0.0%) | ₪0.00 (0.0%) |
| טבעוני | קרפור 89 | 20/20 | 7 | 0 | ₪411.80 | ₪378.70 | ₪378.70 | ₪33.10 (8.0%) | ₪33.10 (8.0%) |
| ניקיון וטואלטיקה | קרפור 89 | 17/17 | 3 | 0 | ₪378.10 | ₪372.10 | ₪372.10 | ₪6.00 (1.6%) | ₪6.00 (1.6%) |
| אירוח בסוף השבוע | קרפור 89 | 22/22 | 4 | 0 | ₪642.80 | ₪611.20 | ₪611.20 | ₪31.60 (4.9%) | ₪31.60 (4.9%) |
| תינוק | קרפור 89 | 15/15 | 3 | 0 | ₪431.50 | ₪410.50 | ₪410.50 | ₪21.00 (4.9%) | ₪21.00 (4.9%) |
| בסיס חסכוני | קרפור 89 | 18/18 | 4 | 0 | ₪326.52 | ₪312.92 | ₪312.92 | ₪13.60 (4.2%) | ₪13.60 (4.2%) |
| ארוחת בוקר בריאה | קרפור 89 | 16/16 | 2 | 2 | ₪380.94 | ₪363.14 | ₪356.94 | ₪17.80 (4.7%) | ₪24.00 (6.3%) |
| משפחה עם ילדים | רמי לוי 1 | 25/25 | 5 | 0 | ₪434.40 | ₪415.90 | ₪415.90 | ₪18.50 (4.3%) | ₪18.50 (4.3%) |
| סטודנט | רמי לוי 1 | 16/16 | 1 | 0 | ₪212.90 | ₪210.90 | ₪210.90 | ₪2.00 (0.9%) | ₪2.00 (0.9%) |
| כשר מהדרין | רמי לוי 1 | 16/16 | 2 | 0 | ₪236.28 | ₪232.28 | ₪232.28 | ₪4.00 (1.7%) | ₪4.00 (1.7%) |
| טבעוני | רמי לוי 1 | 17/20 | 5 | 0 | ₪267.80 | ₪232.50 | ₪232.50 | ₪35.30 (13.2%) | ₪35.30 (13.2%) |
| ניקיון וטואלטיקה | רמי לוי 1 | 17/17 | 7 | 0 | ₪301.80 | ₪280.20 | ₪280.20 | ₪21.60 (7.2%) | ₪21.60 (7.2%) |
| אירוח בסוף השבוע | רמי לוי 1 | 22/22 | 4 | 0 | ₪503.50 | ₪477.30 | ₪477.30 | ₪26.20 (5.2%) | ₪26.20 (5.2%) |
| תינוק | רמי לוי 1 | 15/15 | 2 | 0 | ₪347.60 | ₪337.20 | ₪337.20 | ₪10.40 (3.0%) | ₪10.40 (3.0%) |
| בסיס חסכוני | רמי לוי 1 | 18/18 | 5 | 0 | ₪268.30 | ₪254.80 | ₪254.80 | ₪13.50 (5.0%) | ₪13.50 (5.0%) |
| ארוחת בוקר בריאה | רמי לוי 1 | 13/16 | 3 | 0 | ₪248.60 | ₪232.10 | ₪232.10 | ₪16.50 (6.6%) | ₪16.50 (6.6%) |

| Branch | Baskets with a club saving | Total before | After (club off) | After (club on) | Saving club off | Saving club on |
|---|---|---|---|---|---|---|
| שופרסל 1 | 0/9 | ₪3574.22 | ₪3437.12 | ₪3437.12 | ₪137.10 (3.8%) | ₪137.10 (3.8%) |
| קרפור 89 | 1/9 | ₪3653.32 | ₪3507.62 | ₪3501.42 | ₪145.70 (4.0%) | ₪151.90 (4.2%) |
| רמי לוי 1 | 0/9 | ₪2821.18 | ₪2673.18 | ₪2673.18 | ₪148.00 (5.2%) | ₪148.00 (5.2%) |

**Targeted club check** (`data/eval-club-check.json`; not representative, reported apart): a few items per chain that its own
PromoFull discounts for club members, priced the same way. It shows the club path works for every enabled chain, and that a
non-member pays the regular or public-promotion price.

| Basket | Branch | Items found | Items with a public promo | Items with a club price | Total before | After (club off) | After (club on) | Saving club off | Saving club on |
|---|---|---|---|---|---|---|---|---|---|
| בדיקת מועדון: שופרסל | שופרסל 145 | 2/2 | 1 | 2 | ₪116.60 | ₪110.60 | ₪71.90 | ₪6.00 (5.1%) | ₪44.70 (38.3%) |
| בדיקת מועדון: קרפור | קרפור 89 | 3/3 | 1 | 3 | ₪88.60 | ₪83.60 | ₪37.90 | ₪5.00 (5.6%) | ₪50.70 (57.2%) |
| בדיקת מועדון: רמי לוי | רמי לוי 1 | 3/3 | 0 | 3 | ₪46.50 | ₪46.50 | ₪26.70 | ₪0.00 (0.0%) | ₪19.80 (42.6%) |
| בדיקת מועדון: ויקטורי | ויקטורי 65 | 3/3 | 0 | 3 | ₪50.80 | ₪50.80 | ₪23.60 | ₪0.00 (0.0%) | ₪27.20 (53.5%) |

**Findings.**
- Public promotions are the bulk of the saving: 3.8–5.2 % per branch over the nine baskets, up to 13 % on one basket.
- Club prices in these files are rare outside Carrefour. Carrefour's file has 92 club promotions (338 after splitting by reward).
  Rami Levy's branches carry 2–8 (pads, chocolate, soy sauce, cookies). Shufersal's supermarket branches published none on
  2026-12-06 (12 branches sampled); only its BE pharmacy branches carry credit-club prices, on cosmetics. Its code 1 there is a
  doctors' club whose file label is a charity food card, so it is not offered as a consumer club.
- Victory, enabled after the first run: about 160–190 club promotions per branch (code 2, its credit club), on everyday groceries
  (cakes, soup cups, tuna, pudding, cornflakes). It is in the targeted check above; it joins the representative table in the day-2
  and day-3 measurements.
- So with representative baskets only Carrefour shows a club saving today. The owner chose (2026-12-06) to keep the baskets as they
  are, report this, and show the club path per chain with the targeted check.


## 9. The 3-day unattended run (step 9)

The real API on :4010 of machine A (`PRICE_PROVIDER=priceil`, refresh and store sync off) runs the daily job alone; the day checks are
read-only ([RUNBOOK.md](RUNBOOK.md#day-n-check) on `main`).

**Run 1 (from 2026-12-06), stopped after day 1.** Day 1 passed (Shufersal 24/24 branches, Rami Levy 11/11, Carrefour 14/15 with one
network error on branch 470; impact rows in section 8). The API had been started as a background child of an agent session and
stopped with it at about 17:57 Israel time: the log ends with no error or crash line, and Windows recorded no crash. Day 2 never ran.

**Run 2: 2026-12-08, 09, 10** (owner's go; restarted 2026-12-08 12:30 Israel time, detached from any session; decision D-38 on `main`).

| Run 2 day | Date | `lastRunDay` | Shufersal | Rami Levy | Carrefour | Victory | Failed branches | PriceIL limiter |
|---|---|---|---|---|---|---|---|---|
| 1 | 2026-12-08 | 2026-12-08 | 24/24, 22,996 kept | 11/11, 18,850 kept | 15/15, 23,388 kept | 5/5, 14,674 kept (first run) | 0 | not used |
| 2 | 2026-12-09 | | | | | | | |
| 3 | 2026-12-10 | | | | | | | |

The run took 77 seconds for 55 branches. The impact rows for run 2 (`pnpm transparency:impact`, with Victory in the representative
table) are measured on day 3, before the Phase 10 finish.
