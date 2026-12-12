# Screenshots — v1.0.2-78-g50384fd (`feature/12-mobile-expo` at `50384fd`)

Every page of the website and every screen of the mobile app, captured on 2026-12-08 on machine B from the branch
`feature/12-mobile-expo` at commit `50384fd` (`git describe`: `v1.0.2-78-g50384fd`), with demo data (`PRICE_PROVIDER=mock`,
`DATABASE_PATH=:memory:`) and the location set to Tel Aviv (GPS emulated). Real OpenStreetMap tiles. The app is Hebrew and right to
left. Light appearance, reduced motion. Driven by Playwright 1.65 with the system Chrome.

Sizes match the earlier folders ([v0](../v0/README.md), [v0.6](../v0.6/README.md)): `-desktop` is a 1280×800 viewport at 1×,
`-mobile` is a 390×844 viewport at 2× (780 px wide); both are full page, so a long page is taller than the viewport.

- `website/`: the Next.js web app (`apps/web`, `next dev`).
- `mobile-app/`: the Expo app (`apps/mobile`) running in a browser through react-native-web (`expo start --web`). It scrolls inside
  its own container, so for the full-page captures the viewport was made as tall as the content. On a phone (Expo Go) the native
  controls look different; the phone run waits on the owner.

## website/

| File | Page |
|---|---|
| `01-home-onboarding-*` | `/`: a new user's onboarding card (my location or an address, the sample basket) |
| `02-basket-starter-*` | `/basket`: the starter basket |
| `03-basket-with-search-*` | `/basket`: products added and a search open (חלב) |
| `04-location-preferences-*` | `/location`: location and preferences, before a location is chosen |
| `05-location-selected-*` | `/location`: the current location chosen |
| `06-results-*` | `/`: results, map and store list |
| `07-results-score-breakdown-*` | `/`: the top store's score breakdown opened |
| `08-store-detail-*` | `/store/0`: per-item prices of the top store |
| `09-account-*` | `/account`: login / register and preferences |

## mobile-app/

| File | Screen |
|---|---|
| `01-compare-onboarding-*` | `/compare` tab (השוואה): a new user's onboarding card |
| `02-basket-*` | `/basket` tab (סל): the starter basket |
| `03-basket-search-*` | `/basket`: the search field open with results (חלב) |
| `04-location-*` | `/location` sheet: where are you, recent places, range |
| `05-clubs-*` | `/clubs` sheet: customer clubs |
| `06-compare-results-*` | `/compare`: results, map and store list |
| `07-store-detail-*` | `/compare/store/0`: per-item prices of the top store |
| `08-account-*` | `/account` tab (חשבון): login / register and preferences |
