# Brand assets

Where each major chain's logo and brand colours come from, and what the chain's published terms say about using them. **No logo
has been downloaded.** A logo enters `apps/web/public/logos/` only after the owner approves that chain in this file; every other
chain shows the generic shopping-cart icon (Lucide `shopping-cart`). Brand colours are stored in `data/chains.json`
(`color`, `color_on`, `color2`, `color2_on`).

**Owner decision, 2026-12-02: no logos for now, for every chain.** No chain's terms grant permission, so nothing is downloaded until
written consent or legal advice exists. Every chain shows the generic cart icon; the brand colours are kept. The logo pipeline stays
in place (`logo: null` in `data/chains.json`, `matchChain()`, the 36 px icon container in the store row), so a logo can be added
later by setting its path in `data/chains.json`. Backlog: "Chain logos: revisit with written permission or legal advice".

Checked 2026-12-01 on each chain's own website. Logo files and SVG fills were inspected in memory only to read their colours.

## Summary

- **No chain publishes a press page, media kit or brand kit with its logo**, except Wolt (a global press kit with the Wolt
  master logo only, no separate Wolt Market logo). For every other chain, the best official source is the logo file its own
  website serves in the header.
- **No chain's terms grant permission to use its logo.** Shufersal, Rami Levy, Victory, Carrefour and Yeinot Bitan name logos
  explicitly as their property and require prior written consent. The others reserve all IP rights in general terms, and some
  publish no terms at all. Showing a chain's real logo therefore needs that chain's written permission, or the owner's own
  legal view (for example, nominative use to identify the store). **This is the owner's decision; this file only records the
  facts.**
- Brand colours are used without the logo in any case: stripe, 8 % / 14 % tint, and the chain name in the brand colour where it
  passes 4.5:1 (step 4). Colours are not covered by the logo approval, but the owner can change any value below.
- Most logos are PNG; true vector SVGs exist only for Victory, Hazi Hinam and Yochananof (inline in the page). Osher Ad's and
  Netiv HaHesed's `.svg` files wrap raster images.
- **Separate from logos:** the terms of Shufersal, Rami Levy, Victory, Carrefour, Yeinot Bitan, Osher Ad, Yochananof, Hazi
  Hinam, Keshet Teamim, Freshmarket and Wolt forbid scraping or building databases from *their websites*. This app reads the
  price-transparency files that chains must publish by law (via PriceIL), not their websites. Recorded so the owner is aware.

## Colours

Each chain has two colours (owner decision, 2026-12-02): `color`, its primary brand colour, and `color2`, its second official
colour, or `color` again for a single-colour chain. The store row's leading stripe shows both (two bands, one band when they are
equal); the row tint and the chain name use `color` only. Zol uBegadol has no verified colour and is neutral: `color` = `color2` =
the `--secondary-label` token (on `--secondary-background`). The owner accepted the primaries chosen below, including the three
judgement calls (Mayan 2000 yellow, Good Pharm yellow, Rami Levy blue).

### Primary colour

`color_on` is white or black, whichever contrasts more with `color`; every pair is ≥ 4.5:1 (tested in
`apps/api/src/test/chains.test.ts`). The last two columns are the contrast of the chain name drawn in `color` on the row
background it will sit on: `color` at 8 % over white (light) and at 14 % over `#1C1C1E` (dark). Where it is below 4.5:1 the name
is drawn in `--label` instead (step 4).

| Chain | DB chain id | `color` | Source of the value | `color_on` | Ratio | Name in brand colour: light / dark |
|---|---|---|---|---|---|---|
| Shufersal | 7290027600007 | `#D31242` | only colour in the corporate logo PNG | `#FFFFFF` | 5.34 | 4.67 yes / 2.94 no |
| Super-Pharm | 7290172900007 | `#DB0712` | 52 % of logo pixels (red) | `#FFFFFF` | 5.18 | 4.50 yes / 3.07 no |
| Carrefour | 7290055700007 | `#005BAA` | 86 % of logo pixels; same hex in the site CSS | `#FFFFFF` | 6.83 | 6.04 yes / 2.28 no |
| Rami Levy | 7290058140886 | `#1579F2` | site CSS `--primary`; logo blue `#0079F2` | `#000000` | 5.05 | 3.75 no / 3.53 no |
| Netiv HaHesed | 7290058160839 | `#D31F26` | site CSS `--red` | `#FFFFFF` | 5.26 | 4.62 yes / 2.97 no |
| Good Pharm | 7290058197699 | `#FFC92B` | site theme colour (Elementor global); the logo itself is black | `#000000` | 13.64 | 1.49 no / 8.00 yes |
| Super Sapir | 7290058156016 | `#AF2535` | site theme CSS red; logo red ≈ `#CE3F3E` (estimate) | `#FFFFFF` | 6.69 | 5.90 yes / 2.36 no |
| Machsanei HaShuk | 7290661400001 | `#0F9650` | 30 % of logo pixels (green); site CSS uses `#0E5F2C` | `#000000` | 5.50 | 3.48 no / 3.80 no |
| City Market | 7290000000003 | `#B51F27` | site CSS `--e-global-color-primary` | `#FFFFFF` | 6.58 | 5.76 yes / 2.42 no |
| Victory | 7290696200003 | `#273B92` | main fill of the official logo SVG | `#FFFFFF` | 9.87 | 8.61 yes / 1.63 no |
| Tiv Taam | 7290873255550 | `#2F6637` | dominant logo colour; same value in the site configuration | `#FFFFFF` | 6.83 | 6.08 yes / 2.26 no |
| Yochananof | 7290803800003 | `#E30613` | main fill of the inline logo SVG | `#FFFFFF` | 4.88 | 4.25 no / 3.25 no |
| Mayan 2000 | 7290058159628 | `#FFC20D` | site `theme-color` meta; the logo itself is red and green | `#000000` | 12.97 | 1.55 no / 7.71 yes |
| Wolt Market | 7290058249350 | `#00C2E8` | wolt.com design token `--base-color-brand-wolt-40` | `#000000` | 9.88 | 1.99 no / 6.28 yes |
| Keshet Teamim | 7290785400000 | `#264298` | 68.5 % of logo pixels | `#FFFFFF` | 9.07 | 7.97 yes / 1.77 no |
| Osher Ad | 7290103152017 | `#159DD7` | site CSS global colour; main logo colour | `#000000` | 6.84 | 2.82 no / 4.57 yes |
| Hazi Hinam | 7290700100008 | `#EB2025` | red fill of the official logo SVG (9 paths; blue `#004FA1` on 4) | `#000000` | 4.77 | 3.89 no / 3.48 no |
| Zol uBegadol | 7290058173198 | `--secondary-label` | neutral: no official source (no website) | `--secondary-background` | 6.45 light / 7.69 dark | name in `--label` |

### Second colour

| Chain | `color2` | Source of the value | `color2_on` | Ratio |
|---|---|---|---|---|
| Shufersal | `#307AFF` | blue of the "שופרסל אונליין" shop logo (the corporate logo is red only) | `#000000` | 5.35 |
| Super-Pharm | `#16469D` | 24 % of logo pixels (blue) | `#FFFFFF` | 8.76 |
| Carrefour | `#CF1C40` | red, 7 uses in the site's override CSS | `#FFFFFF` | 5.39 |
| Rami Levy | `#E61E25` | red of the header logo | `#FFFFFF` | 4.59 |
| Netiv HaHesed | `#12151C` | site CSS `--ink` (the logo is red and black) | `#FFFFFF` | 18.26 |
| Good Pharm | `#000000` | the logo (black) | `#FFFFFF` | 21.00 |
| Super Sapir | `#8ABD5B` | logo green (pixel estimate; no CSS value) | `#000000` | 9.51 |
| Machsanei HaShuk | `#FECF0A` | 28 % of logo pixels (yellow) | `#000000` | 14.14 |
| City Market | `#B51F27` | single colour (= `color`) | `#FFFFFF` | 6.58 |
| Victory | `#F47D30` | orange fill of the official logo SVG | `#000000` | 7.82 |
| Tiv Taam | `#FAC002` | logo accent (yellow) | `#000000` | 12.61 |
| Yochananof | `#FFDD00` | yellow fill of the inline logo SVG | `#000000` | 15.59 |
| Mayan 2000 | `#3FAE49` | site CSS green (the logo green is ≈ `#40AE49`) | `#000000` | 7.36 |
| Wolt Market | `#00C2E8` | single colour (= `color`) | `#000000` | 9.88 |
| Keshet Teamim | `#D2232A` | logo accent (red) | `#FFFFFF` | 5.23 |
| Osher Ad | `#D3242B` | site CSS global colour (red) | `#FFFFFF` | 5.18 |
| Hazi Hinam | `#004FA1` | blue fill of the official logo SVG | `#FFFFFF` | 7.98 |
| Zol uBegadol | `--secondary-label` | neutral (= `color`) | `--secondary-background` | 6.45 / 7.69 |

The demo chains (`shufersal`, `rami_levy`, `victory`, `yochananof`, `osher_ad`) mirror their real chain; `mega` (demo only, no
stores) has no colour.

## Per chain

Each entry lists the website, whether a brand kit exists, the official logo file a later step would save if approved, and the
terms.

### Shufersal (שופרסל), 7290027600007

- Website: <https://www.shufersal.co.il/online/he/> (shop); corporate <https://www.shufersal.co.il/corp>
- Brand kit: none (no media page; /corp/press, /media, /brand return 404)
- Logo: corporate header PNG 2362×593, <https://static.wixstatic.com/media/2b57d8_a71affcb34dc4fe09dce95a27f808315~mv2.png>.
  The shop header serves a small "שופרסל אונליין" variant (176×32).
- Terms: <https://www.shufersal.co.il/corp/תנאי-שימוש-אתר-שופרסל>; the shop terms
  <https://www.shufersal.co.il/online/he/regu-online> (updated 4.7.2026) §87–91 say the same. Shufersal owns the site's IP
  **including its logos** and trademarks; any use without prior written consent is forbidden.

### Super-Pharm (סופר-פארם), 7290172900007

- Website: <https://shop.super-pharm.co.il/>
- Brand kit: none
- Logo: header PNG 130×46, <https://shop.super-pharm.co.il/medias/sp-online-130.png>. It loads only with the site's `?context=`
  parameter, and it is too small for a master file. No SVG found.
- Terms: <https://shop.super-pharm.co.il/termsAndConditions> §12. Super-Pharm owns or licenses all copyright and trademarks;
  copying, publication, derivative works and even creating links are prohibited.

### Carrefour (קרפור), 7290055700007; also Yeinot Bitan (יינות ביתן)

- Website: <https://www.carrefour.co.il/>, operated by Global Retail K.Y. Ltd. (גלובל ריטייל ק.י בע"מ)
- Brand kit: none on the Israeli site, at Electra Consumer Products (part owner) or at the Carrefour group (its legal notices
  say nothing about brand use; a group "iconographic charter" PDF exists, contents not verified)
- Logo: header PNG 467×218, <https://public-cdn-prd.self-point.com/retailers/1540/logo/1796117667880.png>
- Terms: <https://www.carrefour.co.il/terms-and-conditions>. All IP, explicitly including trademarks and **logos (סמלילים)**,
  belongs to or is licensed to the company; using the site grants no right in them.
- **Yeinot Bitan** is in the data only as an alias of Carrefour (`יינות ביתן` → 7290055700007). The brand still has a site,
  <https://www.ybitan.co.il/>, run by the same company with the same terms; logo PNG
  <https://public-cdn-prd.self-point.com/retailers/1131/logo.png>, colour `#2CABE2`. Many of its stores were converted to
  Carrefour (2022–23 reporting; current count not verified). Proposal: Yeinot Bitan stores show the Carrefour identity, since
  they share the chain id; no separate Yeinot Bitan logo.

### Rami Levy (רמי לוי), 7290058140886

- Website: <https://www.rami-levy.co.il/he>; investor relations <https://ir.rami-levy.co.il/>
- Brand kit: none (the IR "מהתקשורת" page is press coverage only)
- Logo: header PNG 2281×399, <https://www.rami-levy.co.il/images/new_logo.png> (blue `#0079F2` and red `#E61E25`). The IR site
  uses an older mostly-red variant.
- Terms: <https://www.rami-levy.co.il/he/terms-of-use>. §13.3: the company's name, trademarks, **logos** and symbols are its
  exclusive property and may not be used. §3.9: using the name or logos needs express prior written consent.

### Netiv HaHesed (נתיב החסד), 7290058160839

- Website: <https://netivchesed.co.il/> (brand site, no shop); parent group <https://www.shemi-group.co.il/netiv-hahesed>
  (exact legal relationship not verified)
- Brand kit: none
- Logo: PNG 880×352, <https://netivchesed.co.il/img/logo.png> (black and red; a white version is used in the header). The
  site's `logo.svg` wraps raster images.
- Terms: none on the chain site (privacy and accessibility pages only). The parent group's terms
  <https://www.shemi-group.co.il/terms-and-conditions> §3 reserve all rights in logos and trademarks; commercial use needs
  written approval.

### Good Pharm (גוד פארם), 7290058197699

- Website: <https://goodpharm.co.il/>
- Brand kit: none
- Logo: header PNG 1050×396, <https://goodpharm.co.il/wp-content/uploads/2018/08/GOOD@1.5x.png> (black on white)
- Terms: no general terms page with an IP clause found; only the footer ownership line "גוד פארם בע"מ".

### Super Sapir (סופר ספיר), 7290058156016

- Website: <https://www.supersapir.co.il/>
- Brand kit: none
- Logo: PNG 6421×2084 on the shop platform's CDN, <https://public-cdn-prd.self-point.com/retailers/1339/logo/1719137685691.png>
- Terms: <https://www.supersapir.co.il/terms-and-conditions>, "קניין רוחני". Site content is the retailer's exclusive property;
  rights in its trademarks and design are reserved; copying or publishing is forbidden.

### Machsanei HaShuk (מחסני השוק), 7290661400001

- Website: <https://www.mck.co.il/>
- Brand kit: none
- Logo: PNG 1782×303, <https://public-cdn-prd.self-point.com/retailers/1107/logo.png>
- Terms: <https://www.mck.co.il/terms-and-conditions>. The name and all its trademarks are the company's exclusive property;
  no licence is granted; copying or displaying site material needs permission.

### City Market (סיטי מרקט), 7290000000003

- Website: <https://city-market.co.il/>
- Brand kit: none
- Logo: header PNG 1038×319 (white on transparent), <https://city-market.co.il/wp-content/uploads/2026/06/Mask-group.png>
- Terms: <https://city-market.co.il/privacy-policy/> (combined terms and privacy). All IP, explicitly including **the logo**,
  belongs to סיטי מרקט השקעות בע"מ; use needs prior written approval. (The introduction names a different entity; not resolved.)

### Victory (ויקטורי), 7290696200003

- Website: <https://victory.co.il/>; shop <https://www.victoryonline.co.il/>; investor relations <https://ir.victory.co.il/>
- Brand kit: none
- Logo: **official SVG** in the shop header (176×67),
  <https://d2yk3mljcbz59g.cloudfront.net/media/2026/07/c5a869a5-9d7d-4042-a078-892eeaad156f.svg>
- Terms: <https://www.victoryonline.co.il/terms> §13 (items 133, 143). The Victory names, trademarks, **logos** and symbols are
  Victory's exclusive property and may not be used without prior written consent.

### Tiv Taam (טיב טעם), 7290873255550

- Website: <https://www.tivtaam.co.il/>
- Brand kit: none
- Logo: PNG 1100×250, <https://public-cdn-prd.self-point.com/retailers/1062/logo/1722333933467.png>
- Terms: <https://www.tivtaam.co.il/terms-and-conditions> (updated October 2026) §3.6. The site is for personal use; its
  information may not be copied, displayed or published. No trademark- or logo-specific clause.

### Yochananof (יוחננוף), 7290803800003

- Website: <https://yochananof.co.il/>
- Brand kit: none
- Logo: an inline SVG in the homepage HTML (`viewBox="0 0 160 77"`, title "לוגו יוחננוף"); no separate file URL. Saving it means
  extracting that element unaltered.
- Terms: <https://yochananof.co.il/assets/website-policy-2611.pdf> §15. All copyright and IP belong to Yochananof or its
  licensors; copying or public display needs prior written consent. No logo-specific clause.

### Mayan 2000 (מעיין 2000), 7290058159628

- Website: <https://m2000.co.il/> (redirects to a branch-hours page, <https://branches.m2000.co.il/>)
- Brand kit: none
- Logo: PNG 2000×449, <https://branches.m2000.co.il/images/mLogo.png> (red and green)
- Terms: none published.
- Colour note: `#FFC20D` is the site's official `theme-color`; the logo's red (≈ `#ED1C24`) is only a pixel estimate. Owner may
  prefer the logo red.

### Zol uBegadol (זול ובגדול), 7290058173198

- No official website (zolvebegadol.co.il is an unrelated gift site); only a Facebook page. No official logo file, no terms, no
  verified colour. **Proposal: generic styling, no logo.**

### Wolt Market (וולט מרקט), 7290058249350

- Website: no separate site; stores listed on <https://wolt.com/he/isr>
- Brand kit: **yes**, the Wolt newsroom logo kit, <https://press.wolt.com/en-WW/assets/225299/> (`Wolt_logo_RGB` as PDF plus
  JPEGs). It carries no usage rules, only "All rights reserved", and has **no Wolt Market logo**, only the Wolt master logo.
  Media contact: <https://press.wolt.com/en-WW/contact/>.
- Terms: <https://explore.wolt.com/en/isr/terms> §12. All IP, including trademarks and trade names, stays Wolt's.
- Format note: the kit has PDF and JPEG only; saving it as SVG would mean converting it, which the "unaltered" rule does not
  allow. A PNG at @2x/@3x from the kit would be a resize.

### Keshet Teamim (קשת טעמים), 7290785400000

- Website: <https://www.keshet-teamim.co.il/>
- Brand kit: none
- Logo: PNG 1318×500, <https://public-cdn-prd.self-point.com/retailers/1219/logo/1723367587440.png>
- Terms: <https://www.keshet-teamim.co.il/terms-and-conditions>, "קניין רוחני". Rights including trademarks and design are
  reserved; no copying, publishing or commercial use without prior written consent.

### Osher Ad (אושר עד), 7290103152017

- Website: <https://osherad.co.il/>
- Brand kit: none
- Logo: <https://osherad.co.il/wp-content/uploads/2022/05/logo_osherad.svg>, an SVG wrapping a 250×100 PNG (not vector)
- Terms: <https://osherad.co.il/תקנון-האתר/> (updated March 2023) §6. All content and IP belong to the company; copying or
  publishing needs prior written consent. §2(7) forbids infringing its trademarks.

### Hazi Hinam (חצי חינם), 7290700100008

- Website: <https://shop.hazi-hinam.co.il/>
- Brand kit: none
- Logo: **official SVG**, <https://cdn.hazi-hinam.co.il/app/V_1.3030/assets/images/header_logo.svg> (the versioned folder
  changes on every site release)
- Terms: <https://shop.hazi-hinam.co.il/shop-regulations> §16. All IP including trademarks belongs to Hazi Hinam; copying or
  displaying any material, explicitly trademarks, needs prior written permission (16.6). §16.7 forbids commercial use of the
  site's data and product lists.
- Colour note: red `#EB2025` is on more paths than blue `#004FA1`; which one dominates by area was not measured.

### Freshmarket (פרשמרקט): not in the data

- Named by the owner as major, but **grocery.db has no Freshmarket chain** (no chain id, no stores), so it has no row in
  `data/chains.json`. Researched for when it appears: <https://www.freshmarket.co.il/> (terms name "קמעונאות ארצית בע"מ –
  כרמים"; relation to the chain not verified), no brand kit, logo PNG 2444×448
  <https://public-cdn-prd.self-point.com/retailers/1522/logo/1704358979286.png>, colour `#C9001D` (69 % of logo pixels; white
  text 6.00:1). Terms <https://www.freshmarket.co.il/terms-and-conditions> reserve all IP; copying needs prior written consent.

## Approval

Decided by the owner on 2026-12-02: **not approved for every chain** (no logos; generic icon; brand colours kept). For a later
review, each chain can be marked one of:

- **approved**: save the listed official file unaltered, as SVG where the chain serves one (Victory, Hazi Hinam, Yochananof's
  inline SVG), otherwise the served PNG with @2x/@3x variants only where the chain itself serves them;
- **not approved**: generic shopping-cart icon; the brand colour is still used;
- **no colour**: generic styling entirely.

| Chain | Decision |
|---|---|
| Shufersal | not approved — generic icon, brand colours kept |
| Super-Pharm | not approved — generic icon, brand colours kept |
| Carrefour | not approved — generic icon, brand colours kept |
| Rami Levy | not approved — generic icon, brand colours kept |
| Netiv HaHesed | not approved — generic icon, brand colours kept |
| Good Pharm | not approved — generic icon, brand colours kept |
| Super Sapir | not approved — generic icon, brand colours kept |
| Machsanei HaShuk | not approved — generic icon, brand colours kept |
| City Market | not approved — generic icon, brand colours kept |
| Victory | not approved — generic icon, brand colours kept |
| Tiv Taam | not approved — generic icon, brand colours kept |
| Yochananof | not approved — generic icon, brand colours kept |
| Mayan 2000 | not approved — generic icon, brand colours kept |
| Zol uBegadol | not approved — generic icon, brand colours kept (neutral) |
| Wolt Market | not approved — generic icon, brand colours kept |
| Keshet Teamim | not approved — generic icon, brand colours kept |
| Osher Ad | not approved — generic icon, brand colours kept |
| Hazi Hinam | not approved — generic icon, brand colours kept |
