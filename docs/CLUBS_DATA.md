# Loyalty clubs and promotions — what the data sources provide

Researched on 2026-12-01 against `https://api.priceil.dev` (free plan) and the demo provider in `apps/api/src/providers/mock`.
Decision (owner, 2026-12-01): **no estimated discount rules.** A club discount is applied only when the data source supplies it.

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
  `has_club_data: true` *and* the source can supply club prices (`capabilities.clubs`); today none.
- **If a source starts supplying club prices:** a member price for an item fits the existing engine as a club-only promotion on that
  item (the `unit_price` rule: a fixed price per unit for members), so it goes through the same `applyClubPricing()`. It would be cached with the
  other prices (a `club_price` column in `price_cache`, not created until a source supplies it).
- **API:** `GET /v1/clubs` lists the clubs plus every chain with `clubData: true/false` and `demo`; every compare response carries
  `meta.clubs` (the same per chain, for the stores compared).
- **UI:** the Location page shows a toggle only for clubs of chains with club data. In demo mode the other chains are listed, disabled,
  with "אין נתוני מועדון לרשת זו". When no chain has club data (real prices), one sentence says so instead of a list.
