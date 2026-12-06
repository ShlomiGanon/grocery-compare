# Loyalty clubs and promotions — what the data sources provide

Researched on 2026-12-01 against `https://api.priceil.dev` (free plan) and the demo provider in `apps/api/src/providers/mock`;
updated 2026-12-06 for Phase 10 (the chains' own price-transparency files).
Decision (owner, 2026-12-01): **no estimated discount rules.** A club discount is applied only when the data source supplies it.

## Since v1.1.0: the chains' price-transparency files

With real prices, promotions and club prices now come from the chains' own **PromoFull** files, published under the Promotion of
Competition in the Food Sector Law, 5774-2014, and its 2014 price-transparency regulations. PriceIL stays the regular-price source.
Details, parser rules and measurements: [TRANSPARENCY_NOTES.md](TRANSPARENCY_NOTES.md).

| Chain | Read | Club the user can tick (`data/clubs.json`) | What its files carry (2026-12-06) |
|---|---|---|---|
| Shufersal | yes | code 2, "מועדון האשראי של שופרסל" | Public promotions in every branch. Credit-club prices only at BE pharmacy branches (cosmetics); none at the 12 supermarket branches sampled |
| Rami Levy | yes | code 1, "מועדון הלקוחות של רמי לוי" | Public promotions; 2–8 club promotions per branch. Those that also need a payment means (`&`, code 3) are skipped |
| Carrefour | yes | code 2, "מועדון קרפור (אשראי או אפליקציה)" | Public promotions; about 90 club promotions per branch (credit card or app) |
| Victory | yes (from 2026-12-07) | code 2, "מועדון האשראי של ויקטורי" | Public promotions; about 160–190 club promotions per branch on everyday groceries |
| Every other PriceIL chain | no | — | — |

- The four chains read are `has_club_data: true` and `promo_on_top: true` in `data/clubs.json`. Step 0 of Phase 10 showed that
  PriceIL returns the regular price, so a file promotion is applied on top of it. A chain whose daily run failed has no club data
  (`clubData: false`) and keeps regular prices until a run succeeds.
- A club id is `<chain id>:<club code>`, e.g. `7290055700007:2`. The clubs' Hebrew names come from `data/clubs.json`. Club codes a
  chain uses for something other than a consumer club (Shufersal BE's code 1 is a doctors' club) are not offered.
- A promotion from a file older than 36 h (`TRANSPARENCY_MAX_AGE_HOURS`), or outside its dates, is never applied. The store then
  shows regular prices and says "מבצעים לא עדכניים".
- Club codes are unrelated across chains: code 2 is a credit club at Shufersal and at Carrefour, but they are different clubs.

The sections below describe PriceIL itself, which still has no club or promotion data.

## PriceIL (real prices)

**PriceIL exposes no loyalty-club or promotion data, for any chain.**

- **No route.** The API's own route list (`GET /`) has products, product groups, prices per store, stores, chains,
  `POST /basket/compare`, `POST /basket/total`, `/me`, `/health` and `/importer/run`. Nothing for promotions, clubs, member prices
  or discounts.
- **No field.** Every price object it returns has only a regular shelf price:
  - `GET /products/:barcode/prices/:storeId` → `{ price, priceUpdateDate, storeId, storeName, city, address, chain }`
  - `GET /products/:barcode/prices` → the product's fields (`itemCode`, `itemName`, `manufacturerName`, `unitQty`, `quantity`,
    `isWeighted`, `unitOfMeasure`, `qtyInPackage`, `groupId`, …) plus `prices[]` with the same fields as above
  - `POST /basket/total` → `items[]` with `{ name, itemCode, price, fallback }` (`fallback`: null / "name" / "chain")
  - `GET /stores/:id` → chain, sub-chain, store number, name, type, address, city, zipcode, coordinates; no club information
- **Background.** Chains do publish promotions under the price-transparency regulations ("Promo"/"PromoFull" files, which can mark a
  promotion as limited to a club). PriceIL does not import them, and this project does not read the chains' files directly.

### Coverage per chain

All 31 chains in the PriceIL store list (Nov–Dec 2026), with their branch counts in the local database. Each one has club data:
**no**. The same list is in [data/clubs.json](../data/clubs.json), where a chain would be switched to `has_club_data: true` if a
source ever supplied its club prices.

| Chain | Branches | Club data |
|---|---|---|
| שופרסל | 454 | no |
| סופר פארם ישראל | 311 | no |
| קרפור | 208 | no |
| רמי לוי שיווק השקמה | 98 | no |
| נתיב החסד - סופר חסד | 91 | no |
| גוד פארם | 86 | no |
| סופר ספיר | 81 | no |
| מחסני השוק | 72 | no |
| סיטי מרקט | 71 | no |
| ויקטורי | 67 | no |
| טיב טעם | 53 | no |
| מ. יוחננוף ובניו | 50 | no |
| ג.מ. מעיין אלפיים | 38 | no |
| זול ובגדול | 35 | no |
| וולט מרקט | 33 | no |
| אלמשהדאוי קינג סטור | 29 | no |
| קשת טעמים | 28 | no |
| סופר יודה | 27 | no |
| אושר עד | 24 | no |
| שפע ברכת השם | 22 | no |
| שוק העיר | 18 | no |
| סופר ברקת קמעונאות | 14 | no |
| סטופמרקט | 12 | no |
| חצי חינם | 12 | no |
| Dabach | 10 | no |
| פוליצר | 8 | no |
| קי טי יבוא ושווק (3 chain ids) | 4 each | no |
| ח. כהן | 4 | no |
| משנת יוסף - קיי טי | 0 | no |

## Demo provider (`PRICE_PROVIDER=mock`)

Made-up data for development and tests, labelled as demo data in the UI ("מצב דמו", club names end in "(דמו)").

| What | Demo provider | PriceIL |
|---|---|---|
| Loyalty clubs | 3 demo clubs: שופרסל, ויקטורי, מגה | none |
| Club-only promotions | 20% off cleaning products (שופרסל club), 15% off snacks (ויקטורי club), 5% off a basket over ₪200 (מגה club) | none |
| Other promotions | bundles / mix-and-match, percent, per-kg price, basket-level, minimum purchase, expired ones | none |
| Chains without club data | רמי לוי, אושר עד, יוחננוף | all 31 |

## How the code uses it

- **One place:** `applyClubPricing()` (`apps/api/src/engine/clubs.ts`) decides which club-only promotions count, in demo and real
  mode alike. A club promotion counts only when the store's chain has club data **and** the user is a member of that club. A chain
  without club data never has a price changed by a club, whatever the user ticked.
- **Which chains have club data:** demo mode → the chains of the demo clubs. Real mode → the chains `data/clubs.json` marks
  `has_club_data: true` *and* whose transparency files are read (`TRANSPARENCY_CHAINS`) with a successful last run: Shufersal,
  Rami Levy, Carrefour and Victory since v1.1.0.
- **How file promotions enter the engine:** each PromoFull promotion becomes an engine promotion (`bundle`, `unit_price` or
  `percent`), club-only when its club code is not 0, and goes through the same `applyClubPricing()`. They are stored per chain in
  SQLite (`promotions`, linked to stores and barcodes) and read locally at compare time, never from the network.
- **API:** `GET /v1/clubs` lists the clubs plus every chain with `clubData: true/false` and `demo`; every compare response carries
  `meta.clubs` (the same per chain, for the stores compared).
- **UI:** the Location page shows a toggle only for clubs of chains with club data. In demo mode the other chains are listed, disabled,
  with "אין נתוני מועדון לרשת זו". When no chain has club data (real prices), one sentence says so instead of a list.
