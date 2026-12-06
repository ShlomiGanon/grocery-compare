# Price-transparency files as the regular-price source — Phase 11 evaluation spike

Measured on 2026-12-06 (day 1 of the Phase 10 unattended run). Question: can the chains' own **PriceFull** files replace or back up
PriceIL as the source of regular prices? Docs only: no production code changed. Rules kept: files only from the chains' official
portals (the same adapters as Phase 10); no PriceIL call; the database read was a read-only copy taken on the morning of 2026-12-06
(before the Phase 10 run); the real API on :4010 and its database were not touched. The measurement scripts stayed outside the
repository.

**Area:** Tel Aviv, 3 km around 32.0809, 34.7806, the area with 30 of the 34 comparisons in `compare_log`. **Sample:** for each
enabled chain the mapped branch nearest the centre.

## 1. Files, download and parse

| Chain | Branch (file / DB) | Published (Israel time) | PriceFull size (gzip) | List | Download | Parse | Products |
|---|---|---|---|---|---|---|---|
| Shufersal | 263 / 716, Express Max Brod (0.1 km) | 03:00 | 218 kB | 1.4 s | 1.0 s | 0.26 s | 4,118 |
| Rami Levy | 55 / 443, Ramat HaHayal (0.1 km) | 12:00 | 1,042 kB | 1.5–9.9 s | 0.5 s | 0.81 s | 14,380 |
| Carrefour | 752 / 1609, City Ramat Efal (0.1 km) | 05:10 | 537 kB | 0.3–4.3 s | 1.3–2.8 s | 0.35–0.44 s | 7,233 |
| Victory | 75 / 1485, City Weizmann (0.9 km) | 05:15 | 283 kB | 1.3–8.5 s | 0.8–14.3 s | 0.27–0.31 s | 5,092 |

Two runs, so ranges are the spread between them. Parsing is the same streamed gunzip + XML reader as PromoFull; nothing is written to
disk. Every item carries its own `PriceUpdateTime` (when the price last changed) and `LastSaleDateTime`, which PriceIL's
breakdown does not give. The median price is 350–574 days old: most shelf prices rarely change.

## 2. Update frequency (2026-12-06, the sample branches' own files on each portal, Israel time)

| Chain | PriceFull | Price (changes only) |
|---|---|---|
| Shufersal | 1 (03:00) | 1 listed so far (13:00); the per-store page lists only the newest |
| Rami Levy | 3 (00:10, 06:00, 12:00) | 6 (07:00–13:00, hourly) |
| Carrefour | 1 (05:10) | none listed for this branch; Promo deltas at 10:00 and 12:00 |
| Victory | 1 (05:15) | 7, hourly (06:08–12:11) |

A daily PriceFull after the chain's morning file gives the day's prices. Rami Levy and Victory also publish hourly `Price`
deltas if fresher prices are needed during the day.

## 3. Overlap with what users compare

| | Shufersal 263 | Rami Levy 55 | Carrefour 752 | Victory 75 |
|---|---|---|---|---|
| The 9 eval baskets: barcodes present (of 122 distinct) | 100 (82 %) | 120 (98 %) | 112 (92 %) | 107 (88 %) |
| `compare_log` products present (of 3) | 0 | 0 | 0 | 0 |

`compare_log` holds only 3 distinct products, all from test runs on 2026-12-01, with uncommon barcodes. It says nothing about real
demand. The eval baskets are the better proxy. The Shufersal sample is a small Express store, which explains its 82 %.

## 4. Store coverage

- In 3 km the database has **154 branches**, of which 43 are pharmacy chains (Super-Pharm 30, Good Pharm 13). The four chains with an
  adapter have **60**: Shufersal 29, Carrefour 18, Victory 8, Rami Levy 5. **58** of them are mapped to a file store.
- PriceIL: a comparison considers the first **40** branches of the area (`REFRESH_STORES_PER_AREA`). It fetches 10 products per
  request at 18 requests a minute, so a cold area is only partly priced within the 15 s budget.
- Files: every mapped branch's **whole assortment** (4,000–14,000 products) in one download, with no rate limit. Coverage is limited by
  the chains we have adapters for, not by the number of requests. The other chains in this area (City Market 14, Super Yuda 13,
  Tiv Taam 12, Wolt Market 5, Yochananof 3, Keshet Teamim 2, Osher Ad 1, Super Bareket 1) publish too, under the same law. Several
  of them use the shared Cerberus portal that Rami Levy's adapter already speaks. Adding them is mainly login names plus store mapping.

## 5. Agreement with PriceIL (from `price_cache` only)

The copy's `price_cache` is small: 144 rows from 2026-12-01 (the database was restored from an earlier copy after the v1.0.0 incident).
Only **1** of its rows is an exact store price; 59 are name matches, 27 borrowed from another branch, 57 missing. At the four chains'
branches there are 10 priced rows:

| Chain / DB store | PriceIL kind | Barcode the store sells | PriceIL | Branch's own PriceFull |
|---|---|---|---|---|
| Shufersal 826 | name match | 7290116936307 | ₪14.70 | ₪14.70 (equal) |
| Shufersal 883 | name match | 7290001201572 | ₪15.48 | ₪15.81 (PriceIL 2.1 % lower) |
| Rami Levy 493 | borrowed | 7290116936307 | ₪12.30 | ₪14.70 (the branch's own price is 19.5 % higher) |
| other 7 rows | name / borrowed | — | — | not in the branch's file (PriceIL's price came from another product or another branch) |

**Finding:** too few rows to measure agreement. But in 7 of the 10 rows, the item PriceIL priced is not sold at that branch. In 1 more,
the price was borrowed from a different branch, and it is wrong for this one. That is the gap the files close: each branch's own
price for each barcode it actually sells. A proper agreement measure needs fresh PriceIL prices for the sample branches, which
would mean PriceIL calls (frozen). It can be repeated from `price_cache` once the background refresh runs again.

## 6. The Rami Levy gap

Phase 10 step 0 found 13 of 16 promoted Rami Levy barcodes with no PriceIL price. That was at the wrong branch, as corrected in
TRANSPARENCY_NOTES.md §6. Here: branch 55's PromoFull covers **5,408 promoted barcodes**. Only **4** of them are in the local product
registry at all, and `price_cache` has 3 rows at Rami Levy stores (1 name match, 1 borrowed, 1 missing), none for a promoted item.
**The gap cannot be quantified without PriceIL calls.** What can be said: with the files as the price source the gap disappears for
Rami Levy, because the same branch publishes the regular price of every item it promotes (14,380 products in its PriceFull).

## 7. Disk and transfer for a ~40-store bounded-area set

- SQLite, one row per (store, barcode, price, update time), primary key on (store, barcode): **53–58 bytes per row** measured on
  each sample branch's full file.
- 40 branches × ~7,700 products (the samples' mean) ≈ **310,000 rows ≈ 17 MB**. If each day replaces the last (as Phase 10 does for
  promotions), **disk does not grow day to day**. Keeping a daily history would add ~17 MB a day. Keeping only changed prices would add
  far less, since the median price is about a year old.
- Transfer: 40 × ~530 kB ≈ **21 MB a day** of gzip, from four portals with no published rate limit.

## 8. Portal reliability (to be completed over the three days)

| Day | Source | Files | Failures |
|---|---|---|---|
| 2026-12-06 | Phase 10 daily run (PromoFull, 50 branches) | 49 stored | 1, Carrefour branch 470, a one-off network error |
| 2026-12-06 | this spike (two passes: 4 sample branches twice, 5 cached branches, Rami Levy PromoFull twice) | 15 downloads | 0. Victory's list and download were slow once (8.5 s, 14.3 s) |
| 2026-12-07 | daily run (now with Victory) | — | added at the day-2 check |
| 2026-12-08 | daily run | — | added at the day-3 check |

## 9. Verdict: **partial go**

**Go for the four chains with an adapter**, as the regular-price source with PriceIL as the fallback. Reasons:
- Each branch's own price for every product it sells, in one download, with the time the price last changed. PriceIL's cache here is
  almost all name matches or prices borrowed from another branch, and in one case the borrowed price was 19.5 % off.
- No rate limit and no partial results: an area's ~40 branches cost about 21 MB and a few minutes once a day, against PriceIL's 10
  products per request at 18 a minute.
- The same files already feed promotions (Phase 10), so regular and promotion prices come from one source and one publish time. That
  also closes the Rami Levy gap and removes the double-discount question.
- 82–98 % of the eval baskets' barcodes are on the sample branches' shelves.

**Partial, not full**, because:
- Only four chains have adapters. In this area 51 of the 111 non-pharmacy branches belong to other chains, which would stay on
  PriceIL until adapters exist (several are cheap: the shared Cerberus portal).
- Agreement with PriceIL could not be measured on a useful sample without PriceIL calls. It must be checked before PriceIL is
  demoted for a chain. That is the per-chain fitness check planned for Layer 1.
- Portal reliability rests on one day so far. Days 2 and 3 are added at the day-2 and day-3 checks.
- The product registry knows few of the files' barcodes (4 of 5,408 promoted Rami Levy items). Mapping and indexing (Layer 2) has to
  come first, or the files' prices cannot be joined to what users search.

**Suggested next step (Phase 11, after v1.1.0):** Layer 1 with a per-chain fitness check comparing file prices with PriceIL on a
fixed sample, run within the PriceIL quota on a schedule the owner approves; the file becomes a chain's price source only after the
check passes. Add Cerberus-portal chains next.
