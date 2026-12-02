# Design brief

The rules every UI change in `apps/web` follows from Phase 6 on. The reference is **Apple's Human Interface Guidelines**
(HIG, <https://developer.apple.com/design/human-interface-guidelines/>), translated to the web: this is a Hebrew, right-to-left
web app, not a native iOS app, so native controls are mapped to HTML/CSS equivalents and Apple-only assets (SF Symbols, the
SF fonts) are not shipped.

Every value below is marked with where it comes from:

- **HIG**: stated on the cited HIG page (read 2026-12-01). Apple revises the HIG every year; re-check a value against
  its page before changing it.
- **Project**: this project's choice. The HIG does not give a number for it, so the value is ours, derived from the HIG
  principle named next to it. In particular, **the HIG gives no millisecond durations for motion**: its Motion page sets
  principles (purposeful, brief and precise, cancellable, optional), and every duration, easing, stagger and scale below is a
  project choice that follows those principles.

## Units

- **1 pt = 1 CSS px.** iOS points and CSS pixels are both device-independent units of the same size on iPhone screens, so HIG
  point values are used as CSS px one to one.
- **Text sizes are set in `rem`** (1 rem = the browser's root size, 16 px by default) so that the reader's browser text-size
  setting scales the whole type scale, the web equivalent of Dynamic Type. The root font size is never set in px.
- Spacing and control sizes are in px (they must not shrink below the touch-target minimum); text that sits inside a
  control may grow, and the control grows with it (`min-height`, not `height`).

## Spacing and layout

| Rule | Value | Source |
|---|---|---|
| Spacing grid | multiples of **8 px**; **4 px** for fine adjustments (icon-to-label gaps, badge padding) | Project (consistency: HIG Layout, "Familiarity") |
| Screen margins | **16 px** left and right (`padding-inline: 16px`) on phone widths; content column max 760 px, centred | Project (HIG Layout: respect system margins and safe areas) |
| Safe areas | `padding: env(safe-area-inset-*)` on the top bar and bottom sheets; `viewport-fit=cover` | HIG Layout ("Guides and safe areas") |
| List row height | **≥ 44 px** | HIG Accessibility (44×44 pt default control size, iOS) |
| Space between controls | about **12 px** around bordered/filled controls, about **24 px** around borderless ones | HIG Accessibility ("Consider spacing between controls as important as size") |
| Direction | CSS logical properties only (`margin-inline-start`, `inset-inline-end`, `text-align: start`); never `left`/`right` for layout | Project (the app is RTL) |

## Typography

**Font stack** (system fonts first, then fonts with Hebrew glyphs):

```css
--font-text: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Heebo", "Noto Sans Hebrew", Arial, sans-serif;
```

- `-apple-system` / `BlinkMacSystemFont` give Apple devices their system font, which includes Hebrew; `Segoe UI` covers Hebrew
  on Windows. `Roboto` has no Hebrew glyphs, so Android falls through to `Heebo` / `Noto Sans Hebrew` (Android ships Noto Sans
  Hebrew). `"SF Pro Text"` and `"Heebo"` are only used when installed locally; the SF fonts are never bundled (their licence
  covers Apple platforms; <https://developer.apple.com/fonts/>). Bundling Heebo (SIL Open Font License) is a Phase 6 decision, with its size recorded in README.
- Numbers that change or are compared (prices, totals, distances) use `font-variant-numeric: tabular-nums` (the existing
  `.tabular` class).

**Text styles** (HIG Typography, iOS "Large (default)" Dynamic Type size; size / line height in pt = px):

| CSS variable | HIG style | Size / leading | Weight | `font` value |
|---|---|---|---|---|
| `--text-large-title` | Large Title | 34 / 41 | 400 (700 emphasized) | `400 2.125rem/1.206 var(--font-text)` |
| `--text-title-1` | Title 1 | 28 / 34 | 400 (700) | `400 1.75rem/1.214 var(--font-text)` |
| `--text-title-2` | Title 2 | 22 / 28 | 400 (700) | `400 1.375rem/1.273 var(--font-text)` |
| `--text-title-3` | Title 3 | 20 / 25 | 400 (600) | `400 1.25rem/1.25 var(--font-text)` |
| `--text-headline` | Headline | 17 / 22 | 600 | `600 1.0625rem/1.294 var(--font-text)` |
| `--text-body` | Body | 17 / 22 | 400 (600) | `400 1.0625rem/1.294 var(--font-text)` |
| `--text-callout` | Callout | 16 / 21 | 400 (600) | `400 1rem/1.3125 var(--font-text)` |
| `--text-subheadline` | Subhead | 15 / 20 | 400 (600) | `400 0.9375rem/1.333 var(--font-text)` |
| `--text-footnote` | Footnote | 13 / 18 | 400 (600) | `400 0.8125rem/1.385 var(--font-text)` |
| `--text-caption` | Caption 1 | 12 / 16 | 400 (600) | `400 0.75rem/1.333 var(--font-text)` |
| `--text-caption-2` | Caption 2 | 11 / 13 | 400 (600) | `400 0.6875rem/1.182 var(--font-text)` |

- Line heights are unitless (leading ÷ size) so they scale with the text.
- **Scaling:** all sizes are in `rem`, so the browser's text-size setting scales them. Only the large title is clamped, so a
  long Hebrew title still fits a 320 px screen: `font-size: clamp(1.75rem, 1.2rem + 3vw, 2.125rem)` (Project).
- Body text is never smaller than Caption 2, 11 px (HIG Accessibility: minimum text size 11 pt on iOS); the default reading
  size is Body, 17 px (HIG Accessibility: default text size 17 pt).
- Form fields use at least 16 px text so iOS Safari does not zoom on focus (Project; current inputs already do).
- Weights: Regular (400) to Bold (700) only; no Ultralight, Thin or Light, which are hard to read at small sizes (HIG
  Typography).
- Every screen must still work with text enlarged to **200 %**: side-by-side items stack, single-line rows grow to several
  lines instead of clipping, and text in scrolling areas is not truncated (HIG Accessibility: support text enlarged by at
  least 200 %; HIG Typography, "Designing for Dynamic Type").

## Colour

Semantic tokens only: components use the tokens, never raw hex values. Names follow the HIG's semantic colour roles (label,
secondary label, system background, separator, tint). Values are the project's; the requirement they meet is from the HIG.

| Token | Use | Light | Dark |
|---|---|---|---|
| `--system-background` | page background (grouped lists sit on it) | `#F2F2F7` | `#000000` |
| `--secondary-background` | cards, grouped list rows, sheets, logo containers | `#FFFFFF` | `#1C1C1E` |
| `--tertiary-fill` | pressed rows, segmented-control track | `#E5E5EA` | `#2C2C2E` |
| `--label` | primary text | `#000000` | `#FFFFFF` |
| `--secondary-label` | secondary text, metadata, generic store icon | `#5E5E63` | `#AEAEB2` |
| `--separator` | hairlines between rows (non-text) | `#C6C6C8` | `#38383A` |
| `--tint` | links, selected segment, primary buttons, "cheapest" label | `#0B7A4B` | `#30C77B` |
| `--on-tint` | text and icons on `--tint` | `#FFFFFF` | `#000000` |
| `--tint-on-fill` | tint-coloured text on `--tertiary-fill` (secondary buttons; added in Phase 6, because `--tint` is 4.29:1 there in light mode) | `#096B42` | `#30C77B` |
| `--segment-selected` | selected segment of a segmented control (added in Phase 6: iOS lifts it above the track in dark mode) | `#FFFFFF` | `#636366` |
| `--elevated-background` / `--elevated-secondary` / `--elevated-fill` | inside a sheet, they replace `--system-background` / `--secondary-background` / `--tertiary-fill` so the sheet reads as a layer above the page (added in Phase 6) | `#F2F2F7` / `#FFFFFF` / `#E5E5EA` | `#1C1C1E` / `#2C2C2E` / `#3A3A3C` |
| `--warning` | partial basket, missing items | `#A34700` | `#FFB340` |
| `--destructive` | errors, remove | `#C4271C` | `#FF6961` |
| `--club` | loyalty-club prices | `#5925DC` | `#B9A6FF` |
| `--segment-edge` | 1 px inner edge of the selected segment, so the selection is not shown by a 1.2:1 fill alone (added in Phase 8) | `#5E5E63` | `#AEAEB2` |
| `--field-edge` | 1 px inner edge of text fields, so a field is visible against the card and the page (added in Phase 8) | `#808086` | `#8E8E93` |

**Contrast** (WCAG 2 ratios, computed 2026-12-01; the HIG asks for at least **4.5:1** for text up to 17 pt, and for checking
both light and dark appearances; HIG Accessibility, Color):

| Text token | Light: on system bg / on secondary bg | Dark: on system bg / on secondary bg |
|---|---|---|
| `--label` | 18.82 / 21.00 | 21.00 / 17.01 |
| `--secondary-label` | 5.78 / 6.45 | 9.50 / 7.69 |
| `--tint` | 4.83 / 5.39 | 9.58 / 7.76 |
| `--warning` | 5.44 / 6.07 | 11.77 / 9.54 |
| `--destructive` | 5.15 / 5.75 | 7.45 / 6.03 |
| `--club` | 6.91 / 7.71 | 9.96 / 8.07 |
| `--on-tint` on `--tint` | 5.39 | 9.58 |
| `--tint-on-fill` on `--tertiary-fill` (light `#E5E5EA`; dark `#2C2C2E`, `#3A3A3C` inside a sheet) | 5.24 | 6.36 / 5.18 |
| `--label` on `--segment-selected` | 21.00 | 5.99 |
| `--label` / `--secondary-label` / `--tint` on `--elevated-secondary` (cards in a sheet) | same as on `--secondary-background` | 13.94 / 6.30 / 6.36 |

**Non-text contrast** (WCAG 2.1 1.4.11, at least **3:1** for the parts of a control needed to see it and its state; Phase 8):

| Pair | Light | Dark |
|---|---|---|
| focus ring `--tint` on the page / a card / a card in a sheet | 4.83 / 5.39 / 5.39 | 9.58 / 7.76 / 6.36 |
| `--segment-edge` on the track (`--tertiary-fill`; dark in a sheet `#3A3A3C`) | 5.14 | 6.30 / 5.13 |
| `--field-edge` on a card / the page (dark: also a card in a sheet) | 3.93 / 3.52 | 5.22 / 6.44 / 4.27 |
| map attribution text `#1D1D1F` / link `#0B5CAD` on opaque white (the tiles are light in both modes) | 16.83 / 6.67 | same |

The e2e suite (tests/accessibility.spec.ts) checks these pairs and every focus ring in both modes.

- Every text pair is ≥ 4.5:1. A new token or a changed value must be re-checked in both modes before it is used for text.
- Dark mode follows `prefers-color-scheme: dark` (HIG Dark Mode: respect the system appearance). Tokens are redefined in that
  media query; components do not change.
- Colour is never the only signal (HIG Accessibility, Color): "cheapest", "partial" and "club price" each also carry a text
  label or an icon.
- Chain brand colours (Phase 6) are decoration on top of these tokens; text never depends on a brand tint for contrast.

## Components (web equivalents of the HIG components)

| HIG component | Web implementation | Rules |
|---|---|---|
| Navigation bar with large title | sticky `<header>` with the page title as an `<h1>` in `--text-large-title` under the bar; when the title scrolls away (IntersectionObserver), the bar shows it inline in `--text-headline` | Back control at the start edge (right in RTL) as a chevron symbol, not a text label; at most one primary bar action, at the end edge (left in RTL) (HIG Toolbars). Bar background `--secondary-background` with a `--separator` hairline once content scrolls under it: the web stand-in for the scroll edge effect. Liquid Glass (HIG Materials, iOS 26) is not imitated: a translucent blurred bar costs contrast and `backdrop-filter` performance on low-end Android (Project) |
| Segmented control | `role="radiogroup"` of `role="radio"` buttons (the existing ranking-mode control) | 2–5 segments, equal widths, short labels; selected segment `--secondary-background` on a `--tertiary-fill` track; each segment ≥ 44 px high; arrow keys move the selection |
| Grouped inset list | `<ul>` of rows in a `--secondary-background` block, 16 px from the screen edges, corner radius 12 px (Project); section header above in `--text-footnote`, `--secondary-label` | Rows ≥ 44 px (`min-height`, growing with the text); `--separator` hairlines inset to the text start; the whole row is the tap target. A row that opens another view ends with a disclosure chevron at the end edge; in a list of options the chosen row shows a checkmark, other rows only flash `--tertiary-fill` when pressed (HIG Lists and tables) |
| Sheet (bottom sheet) | `<dialog>` opened with `showModal()`, anchored to the bottom, top corners rounded, grabber bar at the top | For location and club settings. Closes with Escape, the backdrop, a close button and a downward drag; focus moves into the sheet and returns to the opener; content scrolls inside the sheet |
| Buttons | pill buttons (`border-radius: 999px`); primary = `--tint` fill with `--on-tint` text; secondary = `--tertiary-fill` with `--tint-on-fill` text | ≥ 44 px high (HIG Buttons); every button has a pressed state (HIG Buttons); one primary (filled) button per screen (Project; the HIG allows one or two prominent buttons per view); a destructive action is never the primary button (HIG Buttons); labels start with a verb ("הוסף לסל") (HIG Buttons) |
| Icons | **Lucide** (ISC licence) or **Phosphor** (MIT); one set across the app, chosen in Phase 6 | **No SF Symbols**: Apple's SF Symbols terms (linked from the HIG SF Symbols page) license them for interfaces of apps on Apple platforms, not the web. 20 px in rows, 24 px in bars; directional icons (chevrons, arrows) mirror in RTL; an icon-only button has an `aria-label` and a 44 px target |

## Motion

The HIG's Motion page gives principles, not numbers: add motion only when it helps, keep feedback brief and precise, avoid
motion on frequent interactions, never make people wait for an animation to finish, and never use motion as the only way to
communicate something. Its Accessibility page adds what to do under Reduce Motion. The numbers below are **project choices**
made to follow those principles.

| Rule | Value | Source |
|---|---|---|
| Durations | **200–350 ms**: 200 ms for small state changes (press, toggle, fade), 250–300 ms for content entering, 350 ms maximum for sheets | Project ("brief and precise") |
| Easing | **ease-out** for things entering (`cubic-bezier(0, 0, 0.2, 1)`), **ease-in** for things leaving (`cubic-bezier(0.4, 0, 1, 1)`) | Project ("realistic motion that follows expectations") |
| Spring | sheets and list reordering: stiffness ≈ 300, damping ≈ 30, mass 1 (damping ratio 0.87, settles in about 300 ms with under 0.5 % overshoot). In CSS: `transition-timing-function: linear(0, 0.073, 0.228, 0.401, 0.561, 0.693, 0.796, 0.871, 0.923, 0.958, 0.979, 0.992, 1, 1.003, 1)` over 350 ms; a JS spring with the same constants only where CSS cannot (layout reordering) | Project ("realistic feedback motion") |
| List entry | each item fades in and slides 8 px, **30 ms stagger**, the stagger capped at the first 10 items so the list is complete within about 600 ms | Project ("don't make people wait") |
| Totals | a changed total counts up / down to the new value over 300 ms with tabular numerals; the final value is in the DOM (and read by screen readers) immediately | Project |
| Press feedback | pressed controls scale to **0.97** for 100 ms, in place of the haptic feedback a native app would give | Project (HIG: feedback should be subtle; motion should not be the only feedback, so the press also changes the background to `--tertiary-fill`) |
| Interruptible | a new action cancels a running animation; nothing waits for an animation before it responds | HIG Motion ("Let people cancel motion") |
| Frequent actions | quantity steppers, typing and toggles do not animate layout | HIG Motion ("avoid adding motion to UI interactions that occur frequently") |
| Reduced motion | under `@media (prefers-reduced-motion: reduce)` every slide, scale, spring, stagger and count-up is replaced by an **instant change or a fade of at most 150 ms** | HIG Accessibility (Reduce Motion: reduce automatic and repetitive animation, replace movement with fades) |

CSS custom properties for the values above:

```css
--duration-fast: 200ms;   --duration-base: 250ms;   --duration-slow: 350ms;
--ease-enter: cubic-bezier(0, 0, 0.2, 1);   --ease-exit: cubic-bezier(0.4, 0, 1, 1);
--ease-spring: linear(0, 0.073, 0.228, 0.401, 0.561, 0.693, 0.796, 0.871, 0.923, 0.958, 0.979, 0.992, 1, 1.003, 1);
--stagger: 30ms;   --press-scale: 0.97;
```

## Touch targets and accessibility

| Rule | Value | Source |
|---|---|---|
| Touch target | **≥ 44×44 px** for every tappable element (padding or a pseudo-element may extend the hit area beyond the visible control) | HIG Accessibility: default control size 44×44 pt on iOS; HIG Buttons: hit target at least 44×44 pt |
| Absolute floor | 28×28 px, only for secondary controls inside a larger tappable row, never for a primary action | HIG Accessibility: minimum control size 28×28 pt on iOS |
| Focus | a visible focus ring (2 px `--tint` outline, 2 px offset; −2 px, inside the control, where a card, sheet or map clips) on every interactive element | Project (keyboard access) |
| Semantics | native elements first (`<button>`, `<a>`, `<dialog>`, `<ul>`); every icon-only control has an accessible name | Project |
| Checks | axe has no new violations; both colour schemes checked | Project |

## Sources

Apple Human Interface Guidelines, read 2026-12-01:

- Accessibility: <https://developer.apple.com/design/human-interface-guidelines/accessibility> (control sizes, text sizes,
  contrast, Reduce Motion)
- Motion: <https://developer.apple.com/design/human-interface-guidelines/motion>
- Typography: <https://developer.apple.com/design/human-interface-guidelines/typography> (iOS Dynamic Type sizes)
- Color: <https://developer.apple.com/design/human-interface-guidelines/color>
- Dark Mode: <https://developer.apple.com/design/human-interface-guidelines/dark-mode>
- Layout: <https://developer.apple.com/design/human-interface-guidelines/layout>
- Buttons: <https://developer.apple.com/design/human-interface-guidelines/buttons>
- Segmented controls: <https://developer.apple.com/design/human-interface-guidelines/segmented-controls>
- Sheets: <https://developer.apple.com/design/human-interface-guidelines/sheets>
- Lists and tables: <https://developer.apple.com/design/human-interface-guidelines/lists-and-tables>
- Navigation bars: <https://developer.apple.com/design/human-interface-guidelines/navigation-bars>
- SF Symbols: <https://developer.apple.com/design/human-interface-guidelines/sf-symbols> (points to the usage terms at
  <https://developer.apple.com/sf-symbols/>)

The HIG text is Apple's; this brief paraphrases it. Contrast ratios are WCAG 2 relative-luminance ratios.
