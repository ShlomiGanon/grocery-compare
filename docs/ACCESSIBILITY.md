# Accessibility

Phase 8 (v0.8.0). The target is WCAG 2.2 AA on a 390 px phone in both colour schemes, plus the HIG rules in
[DESIGN_BRIEF.md](DESIGN_BRIEF.md) (44 px targets, never colour alone, large text). axe was already at 0 violations on 16 scans
in v0.7.0, so this phase is about what axe cannot see: target sizes, reading order, names, focus, live updates, the map,
zoom and reflow, and a screen reader.

## What is checked automatically (CI)

| Check | Where | Covers |
|---|---|---|
| axe-core (WCAG 2.0/2.1/2.2 A + AA, best practice) | `apps/e2e/tests/accessibility.spec.ts` | every route and sheet state (`apps/e2e/scripts/states.mjs`), light and dark |
| touch targets: a tap anywhere in a 44 px circle reaches the control (hit-tested, so a neighbour that takes part of it fails) | same | every interactive element, every state, 390 px |
| focus ring: Tab through every state; each stop has a 2 px ring at ≥ 3:1 against what is behind it; nothing inside the map is a stop | same | light and dark |
| non-text contrast ≥ 3:1 (ring colour, selected-segment edge, text-field edge), on the page and in a sheet | same | light and dark |
| sheets: a dialog named by its title; focus moves in; 25 × Tab and 25 × Shift+Tab stay inside; Escape closes; focus returns to the opener | same | location and clubs sheets |
| live region: "updating" when the auto-refresh starts, then the outcome | same | ranking change from the keyboard |
| semantics: results as lists, a heading per store, reading order (rank, name, total in "שקלים", "הכי זול", comparison line), map hidden with a text stand-in, product names on basket controls | same | |
| never colour alone: "הכי זול" (text + check icon), partial (text), selected segment (edge + weight), struck price ("מחיר קודם") | same | |
| 200 % text at 390 px and a 320 px screen: no sideways scrolling, no clipped button or link label | same | every state |
| keyboard only: new user → address → results → a store → back → skip link → a sheet, with Tab, Enter and Escape (and typing) | same | |
| eslint-plugin-jsx-a11y (strict preset) + react-hooks | `pnpm lint` | all web source |

Scripts for a local run against running servers: `node apps/e2e/scripts/axe.mjs`, `node apps/e2e/scripts/targets.mjs`,
`node apps/e2e/scripts/sr-tree.mjs` (the screen-reader transcript below).

## Results (v0.8.0, 2026-12-02, demo data, 390 px)

**axe-core 4.10** (22 scans, `scripts/axe.mjs`; the same scan runs in CI):

| Route / state | Light | Dark |
|---|---|---|
| / (new user: onboarding) | 0 | 0 |
| /basket | 0 | 0 |
| /basket (search results) | 0 | 0 |
| /location | 0 | 0 |
| / (results) | 0 | 0 |
| / (results, score details open) | 0 | 0 |
| / + location sheet | 0 | 0 |
| / + clubs sheet | 0 | 0 |
| /store/0 | 0 | 0 |
| /account (signed out) | 0 | 0 |
| /account (signed in) | 0 | 0 |

**Touch targets** (`scripts/targets.mjs`; a tap anywhere in a 44 px circle reaches the control; disabled controls not counted):

| Screen | Targets | Below 44×44 |
|---|---|---|
| / (new user: onboarding) | 8 | 0 |
| /basket | 18 | 0 |
| /basket (search results) | 21 | 0 |
| /location | 20 | 0 |
| / (results) | 31 | 0 |
| / (results, score details open) | 31 | 0 |
| / + location sheet | 6 | 0 |
| / + clubs sheet | 7 | 0 |
| /store/0 | 6 | 0 |
| /account (signed out) | 16 | 0 |
| /account (signed in) | 13 | 0 |

v0.7.0 with the same audit: the club and "include unlocated" checkboxes (the row label did not reach the box's outer side), the map's
zoom buttons (30 × 30), its pins (28 × 28, overlapping) and the attribution links (14 px high) fell short.

**e2e:** `tests/accessibility.spec.ts`, 14 tests, all passing; full suite 79 passed, 1 skipped (the live PriceIL test).

## Findings and fixes (Phase 8)

Found by measuring (`scripts/targets.mjs`), by the accessibility-tree transcript (`scripts/sr-tree.mjs`) and by reading the code
against WCAG 2.2 and the brief. "Before" is v0.7.0.

| # | Area | Before (v0.7.0) | Fix (v0.8.0) |
|---|---|---|---|
| 1 | Targets | club and "include unlocated" checkboxes: 22 px box; the row label did not reach the row's start edge (a tap 11 px beside the box missed) | the label spans the whole row, edge to edge (`.card .check-row`) |
| 2 | Targets | map zoom buttons 30 × 30; store pins 28 × 28 and overlapping (a tap meant for one hit another); attribution links ("Leaflet", "OpenStreetMap") 14 px high | zoom 44 × 44; pins are pictures, not buttons (each carries its list rank, and the popup only repeated the name the list gives: WCAG 2.5.8 "equivalent" exception); one attribution link in a 44 px row |
| 3 | Map, keyboard | the map came before the results with its own tab stops (map container, zoom, markers, attribution) | the map is `aria-hidden` with no tab stops (Leaflet keyboard off, controls `tabindex=-1`); a one-line text summary stands in for it ("מפה: המיקום שלך ו-5 החנויות עם כל הסל… פרטי כל חנות ברשימה שאחרי המפה") |
| 4 | Map attribution | `#3C3C43` 12 px on 85 % white over the tiles (the former axe contrast finding) | 12 px semibold `#1D1D1F` on opaque white (16.8:1), link `#0B5CAD` (6.7:1), `lang="en"` so it is not read with Hebrew phonetics. It stays: OpenStreetMap's licence requires it |
| 5 | Prices | `₪12.90` by `toFixed`; synthesisers read the ₪ sign inconsistently or not at all | every number through `Intl.NumberFormat('he-IL')` (`12.90 ₪`, `1.3 ק״מ`); prices as `<Money>`: the sign for the eye (`aria-hidden`), "שקלים" for the ear; the server's lines ("+₪10 מהזול ביותר") go through the same component |
| 6 | Results | the cards were a run of `<article>`s; the store name was not a heading; the rank was a bare number | each group is an `<ol>` named for its group; each store's name is an `<h3>`; the rank reads "מקום 1" ("דירוג נוכחי" while streaming). Reading order = screen order: rank, name, address, total, "הכי זול", comparison line |
| 7 | Results | "פירוט מוצר-מוצר" and "פירוט הציון" had the same text on every card (a links list showed five identical links) | each names its store for a screen reader |
| 8 | Live updates | the progress line was a `role=status` added and removed together with its text (often not announced), and it changed every second | one polite live region, always present: "מעדכנים את התוצאות…" when a comparison (or the auto-refresh) starts, then "התוצאות עודכנו: 5 חנויות עם כל הסל. הזולה: …, 30.60 שקלים." |
| 9 | Focus | after a location was chosen, the onboarding card (with the focused control) disappeared and focus fell to `<body>` | focus moves to the page title |
| 10 | Keyboard | one skip link, to `<main>`; the results were ~10 stops further | a second skip link, "דילוג לתוצאות", lands on the results' heading |
| 11 | Sheets | focus moved in and back natively, but Tab could leave the sheet for the browser's own controls | Tab / Shift+Tab cycle inside; Escape closes; focus returns to the opener explicitly |
| 12 | Segmented control | every segment was a tab stop; no arrow keys (the brief asks for them); the selected segment was marked by a 1.2:1 fill | one tab stop; arrows move the selection (RTL-aware), plus Home/End; the selected segment has a 3:1 edge and a heavier weight |
| 13 | Non-text contrast | text fields: a grey fill at 1.2:1 against the card | a 1 px field edge, ≥ 3.5:1 on every background |
| 14 | Struck prices | a promotion's old price was only struck through | read as "מחיר קודם … מחיר אחרי הנחה …"; "×" is read as "כפול" |
| 15 | Names | search results' "הוספה", saved baskets' "טעינה" / "מחיקה": the same name on every row | "הוספה חלב 3% לסל", "טעינה הסל שבועי", "מחיקה הסל שבועי": the visible word first, so the name contains the label (WCAG 2.5.3; a voice-control user says what they see); the quantity stepper is a group "כמות חלב 3%" and speaks the new quantity |
| 16 | Sliders | radius and weights announced as bare numbers ("5") | `aria-valuetext`: "5 ק״מ", "50% מחיר, 50% מרחק", "פי 3" |
| 17 | Clubs sheet | the title "מועדוני לקוחות" was read twice (sheet title and card heading) | the card's heading is dropped inside the sheet |
| 18 | 200 % text | the navigation bar (brand + four links) was 364 px wide and pushed every page 40 px sideways | the bar wraps its links onto a second row at large sizes |
| 19 | Lint | none | eslint-plugin-jsx-a11y (strict) and react-hooks: 0 errors, 0 warnings; one documented exception (the sheet's `<dialog>` handles Tab and the backdrop click itself) |

## Screen reader

### What was done, and what was not

The pass asked for is NVDA on Windows over both journeys. **It was not run in this phase.** Starting NVDA on the development
machine was blocked by the session's safety rules (a screen reader takes over the desktop's keyboard and speech), and its
output has to be heard, or logged, by a person running it. What was done instead, and what is left:

1. **Done: what NVDA is given.** `scripts/sr-tree.mjs` walks both journeys with the keyboard in Chromium and records, for every
   Tab stop, the role, name and state from Chrome's accessibility tree (the data NVDA speaks in focus mode), the live-region
   text, and each screen's tree (what NVDA's browse mode walks). Findings 6–9 and 15–17 came from it. Excerpt below.
2. **Open: the NVDA pass itself.** The checklist below is ready for a person running NVDA 2024.x with Chrome. Until it is run,
   "the full compare flow completes with NVDA" is unverified.

### Transcript (v0.8.0, demo data, `node apps/e2e/scripts/sr-tree.mjs`)

#### Journey 1: new user (keyboard only)

| Step | Focus: role "name" (state) |
|---|---|
| onboarding Tab | link "דילוג לתוכן" |
| onboarding Tab | link "השוואת סל — דף הבית" |
| onboarding Tab | link "השוואה" |
| onboarding Tab | link "סל" |
| onboarding Tab | link "העדפות" |
| onboarding Tab | link "חשבון" |


| Step | Focus: role "name" (state) |
|---|---|
| address Enter | heading "השוואת סל" (level 1) |

Live region after the comparison: "התוצאות עודכנו: 5 חנויות עם כל הסל. הזולה: רמי לוי רמי לוי תל אביב-יפו, 30.60 שקלים."

| Step | Focus: role "name" (state) |
|---|---|
| results Tab | button "רענון" |
| results Tab | link "סל לדוגמה (4)" |
| results Tab | button "מועדונים" |
| results Tab | radio "הכי זול" (checked=true) |
| results Tab | DisclosureTriangle "פירוט הציון — רמי לוי רמי לוי תל אביב-יפו" (expanded=false) |
| results Tab | link "פירוט מוצר-מוצר — רמי לוי רמי לוי תל אביב-יפו" |
| results Tab | DisclosureTriangle "פירוט הציון — רמי לוי רמי לוי גבעתיים" (expanded=false) |
| results Tab | link "פירוט מוצר-מוצר — רמי לוי רמי לוי גבעתיים" |
| results Tab | DisclosureTriangle "פירוט הציון — יוחננוף יוחננוף רמת גן" (expanded=false) |
| results Tab | link "פירוט מוצר-מוצר — יוחננוף יוחננוף רמת גן" |
| results Tab | DisclosureTriangle "פירוט הציון — יוחננוף יוחננוף גבעתיים 2" (expanded=false) |
| results Tab | link "פירוט מוצר-מוצר — יוחננוף יוחננוף גבעתיים 2" |


##### Results: the first store card

```yaml
- article:
  - text: מקום 1
  - heading "רמי לוי · רמי לוי תל אביב-יפו" [level=3]
  - text: סוקולוב 46, תל אביב-יפו · 1.3 ק״מ 30.60 שקלים הכי זול
  - paragraph: הזול ביותר · +0.1 ק״מ מהקרוב ביותר
  - paragraph: "הסל המלא הזול ביותר: סל ב- 30.60 שקלים , 1.3 ק\"מ מהמיקום שלך."
  - group: פירוט הציון — רמי לוי רמי לוי תל אביב-יפו
  - link "פירוט מוצר-מוצר — רמי לוי רמי לוי תל אביב-יפו":
    - /url: /store/0
```


##### Results: the map stand-in

```yaml
- paragraph: "מפה: המיקום שלך ו-5 החנויות עם כל הסל, ועוד 4 חנויות שחסרים בהן מוצרים. פרטי כל חנות ברשימה שאחרי המפה."
```

#### Journey 2: returning user

| Step | Focus: role "name" (state) |
|---|---|
| page load Tab | link "דילוג לתוכן" |
| page load Tab | link "דילוג לתוצאות" |
| skip link Enter | heading "חנויות עם כל הסל" (level 2) |
| results Tab | DisclosureTriangle "פירוט הציון — רמי לוי רמי לוי תל אביב-יפו" (expanded=false) |
| results Tab | link "פירוט מוצר-מוצר — רמי לוי רמי לוי תל אביב-יפו" |
| results Tab | DisclosureTriangle "פירוט הציון — רמי לוי רמי לוי גבעתיים" (expanded=false) |
| ranking ArrowLeft | radio "הכי קרוב" (checked=true) |

Live region after the auto-refresh: "התוצאות עודכנו: 5 חנויות עם כל הסל. הזולה: רמי לוי רמי לוי תל אביב-יפו, 30.60 שקלים."

| Step | Focus: role "name" (state) |
|---|---|
| clubs Enter | button "סגירה" |
| clubs sheet Tab | checkbox "מועדון שופרסל (דמו)" (checked=false) |
| clubs sheet Tab | checkbox "מועדון ויקטורי (דמו)" (checked=false) |
| clubs sheet Tab | checkbox "מועדון מגה (דמו)" (checked=false) |
| clubs sheet Tab | button "סגירה" |
| clubs sheet Tab | checkbox "מועדון שופרסל (דמו)" (checked=false) |
| clubs sheet Tab | checkbox "מועדון ויקטורי (דמו)" (checked=false) |


##### Clubs sheet

```yaml
- dialog "מועדוני לקוחות":
  - heading "מועדוני לקוחות" [level=2]
  - button "סגירה"
  - paragraph: "נתוני דמו: המועדונים והמבצעים כאן הם נתוני הדגמה, לא מחירים אמיתיים."
  - paragraph: מחירי מועדון יחושבו רק עבור מועדונים שסימנתם.
  - list:
    - listitem:
      - checkbox "מועדון שופרסל (דמו)"
      - text: מועדון שופרסל (דמו)
    - listitem:
      - checkbox "מועדון ויקטורי (דמו)"
      - text: מועדון ויקטורי (דמו)
    - listitem:
      - checkbox "מועדון מגה (דמו)"
      - text: מועדון מגה (דמו)
  - list:
    - listitem:
      - checkbox "יוחננוף — אין נתוני מועדון לרשת זו" [disabled]
      - text: יוחננוף — אין נתוני מועדון לרשת זו
    - listitem:
      - checkbox "רמי לוי — אין נתוני מועדון לרשת זו" [disabled]
      - text: רמי לוי — אין נתוני מועדון לרשת זו
    - listitem:
      - checkbox "אושר עד — אין נתוני מועדון לרשת זו" [disabled]
      - text: אושר עד — אין נתוני מועדון לרשת זו
```

| Step | Focus: role "name" (state) |
|---|---|
| clubs sheet Escape | button "מועדונים" |
| location Enter | button "סגירה" |


| Step | Focus: role "name" (state) |
|---|---|
| location sheet Escape | button "שינוי מיקום (תל אביב-יפו)" |

### NVDA checklist (to run)

NVDA 2024.x, Chrome, a Hebrew voice (eSpeak NG or OneCore), demo data. Browse mode unless stated otherwise.

| # | Step | Expected |
|---|---|---|
| 1 | New user: open `/` | the page title "השוואת סל קניות"; H reaches "השוואת סל", then "איפה לחפש חנויות?"; the sample basket is read as a paragraph |
| 2 | Tab to the address field; type an address; Enter | "כתובת או עיר, עריכה"; after Enter, focus on "השוואת סל, כותרת רמה 1"; then "משווים מחירים בין חנויות…" and "התוצאות עודכנו: … הזולה: … שקלים", without focus moving |
| 3 | H through the results | "חנויות עם כל הסל" (level 2), then one level-3 heading per store; L announces a list of 5 items |
| 4 | Down arrow through the first card | "מקום 1", the store name, address and distance ("ק״מ"), the total "… שקלים", "הכי זול", the comparison line with "שקלים"; the map is not read, its summary is |
| 5 | Tab through a card | "פירוט הציון — <store>", collapsed; Enter expands; "פירוט מוצר-מוצר — <store>", link |
| 6 | Store page | prices with "שקלים"; a promotion reads "מחיר קודם … מחיר אחרי הנחה"; quantities "2 כפול …" |
| 7 | Returning user: open `/`, Tab twice, Enter on "דילוג לתוצאות" | focus and reading start at "חנויות עם כל הסל" |
| 8 | The ranking control: Tab to it, arrow keys | "סדר התוצאות", radio group, "הכי זול" checked, 1 of 3; the arrows change it; the update is announced |
| 9 | "מועדונים", Enter | "מועדוני לקוחות", dialog; Tab stays inside; Escape closes; focus back on "מועדונים" |
| 10 | "שינוי" in the location bar | "מיקום וטווח", dialog; the radius slider reads "5 ק״מ" |
| 11 | Basket: + / − / ✕ | "הוסף חלב 1% 1 ליטר", button; after a press, "כמות 2" |
| 12 | Account: log in, change the ranking, log out | the result notes are announced (status); "התנתקות" is a button |

Record each step's result (pass, or what was heard) in a table here, and add any failure to the findings above.

## Known limits

- **The NVDA pass has not been run** (above). VoiceOver (iOS Safari) and TalkBack were not tested either.
- **Map:** for a screen reader the map is a one-line summary; for the keyboard it has no stops (no zoom or pan by keyboard; the
  list carries the same information). Touch users can pan and zoom; pins are not tappable.
- **Chain brand colours** are decoration (stripe, row tint); a chain name is drawn in its brand colour only where that passes
  4.5:1, which axe checks.
- **The sheet grabber** (drag to close) has no keyboard equivalent of its own; Escape and the close button are the keyboard ways out.
- **Server text** (explanations, comparison lines) is Hebrew prose from the API; its amounts are re-rendered as `<Money>`, while
  other numbers in it (distances in explanations) keep the server's formatting (`ק"מ`).
- **200 % zoom** was tested as 200 % text (the root font size, which is what a browser's text-size setting changes) at 390 px, and
  as a 320 px wide screen (the reflow width of 400 % page zoom on a 1280 px desktop). A phone's own large-text setting was not
  tested on a device.
