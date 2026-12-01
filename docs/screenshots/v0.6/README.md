# Screenshots — v0.6 (Phase 6, visual identity)

The results list and the settings (location) sheet after the Phase 6 restyle, captured on 2026-12-02 from a production build with
demo data and the location set to Tel Aviv (GPS emulated). The app is Hebrew and right-to-left, so every capture is RTL. Each in
light and dark appearance, `-mobile` (390×844 at 2×, full page for the results) and `-desktop` (1280×800). Animations were off
(reduced motion) so every capture shows the settled state. No chain logo is approved, so every store shows the generic cart icon.

Regenerate with `node apps/e2e/scripts/visual.mjs --web <web url> --out docs/screenshots/v0.6` (demo API and web build running).

| File | Screen |
|---|---|
| `results-light-mobile`, `results-dark-mobile` | `/results` — large title, location and clubs buttons, ranking segmented control, map (filled pins: full baskets; hollow grey pins: stores with missing items), store rows with the chain's two-colour stripe and tint, "הכי זול" label |
| `results-light-desktop`, `results-dark-desktop` | the same at desktop width (760 px content column) |
| `settings-sheet-light-mobile`, `settings-sheet-dark-mobile` | `/results` with the location sheet open (bottom sheet with grabber and close button) |
| `settings-sheet-light-desktop`, `settings-sheet-dark-desktop` | the same at desktop width |
