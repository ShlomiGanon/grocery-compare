# apps/mobile — the Expo app (Phase 12, in progress)

Decided 2026-12-06: an Expo app for iPhone and Android, a second client of the same API (`/v1`). The options and the decisions are in
[docs/MOBILE_PLAN.md](../../docs/MOBILE_PLAN.md). All pricing, promotion, distance and ranking logic stays on the server; the app only
collects a basket, a location and preferences and renders the `CompareResponse`.

Expo SDK 58 (`expo` 58.1, React Native 0.88, React 19.3, the versions SDK 58 pins). Navigation: `expo-router` with native tabs
(D-36). The UI follows [docs/DESIGN_BRIEF.md](../../docs/DESIGN_BRIEF.md) and Apple's Human Interface Guidelines through the
`apple-design` skill (D-35).

## Screens

| Where | What |
|---|---|
| Tab **השוואה** (first tab, at the right edge in RTL) | `src/app/(tabs)/compare/index.tsx`: a new user's onboarding card (device location or address, with the starter basket); then the place, basket and clubs buttons, the ranking segmented control (הכי זול / הכי קרוב / משוקלל), the results (full baskets first with "הכי זול" in words and a check, partial stores in their own group, stores with no known location only when asked for), every empty and problem state of the web, pull to refresh |
| Pushed in the השוואה stack | `src/app/(tabs)/compare/store/[index].tsx`: the per-item breakdown (totals, promotions, struck prices said as "מחיר קודם", "מועדון" tags, matched products, stale prices) |
| Tab **סל** | `src/app/(tabs)/basket/index.tsx`: product search in the navigation bar, quantity steppers (1, or 0.5 kg for weighted items; 0 removes), a remove button per line, saving, loading and deleting saved baskets |
| Tab **חשבון** | `src/app/(tabs)/account/index.tsx`: sign in / sign up (optional), the preferences (ranking, radius, price against distance, stores with no known location, the borrowed-price threshold), rows to the location and clubs sheets, logout as a destructive row at the end |
| Sheet **מיקום** | `src/app/location.tsx`: "השתמש במיקום שלי" or an address, the recent places (the current one with a checkmark), the radius |
| Sheet **מועדוני לקוחות** | `src/app/clubs.tsx`: a switch per club with one sentence on its chain's club data; chains without club data listed apart |

**Journeys.** A returning user (a place and a basket) gets results with **0 taps**: the saved result is shown at once and compared
again when it is older than 15 minutes or was made for other settings; it is compared again when the app comes back to the foreground
after that. A new user gets the starter basket and one card: **1 tap** on "השתמש במיקום שלי" (+ the explanation's "המשך" and the
system prompt, the first time only) or an address. A place with an empty basket opens on the סל tab.

**Location.** Asked for only after the tap, and the first time only after a short explanation with its own "המשך" button (HIG Privacy:
explain before the system prompt). When-in-use only; no background location (owner decision 4). Refused for good: a note with a
button to the device's Settings, and the address field.

**Offline** (owner decision 5): the last result and the basket are kept on the device; without a connection the last result stays on
screen with a note and its time, and the basket can still be edited. A new comparison, product search, geocoding and the account need
the server.

**Accessibility.** 44 pt targets; text in the HIG styles that scales with the system text size; the colour tokens of the design brief
(each text pair ≥ 4.5:1 in both modes); "never colour alone" (cheapest, partial, club and stale are words, with an icon where it
helps); prices read as "שקלים"; each store card is one button for VoiceOver / TalkBack with the whole row read in screen order;
steppers are adjustable elements (swipe up / down); the start and end of a comparison are announced.

## Code

| Path | What it does |
|---|---|
| `src/app/` | the routes (expo-router): root layout (RTL, theme, services, the two sheets), the tab layout, one stack per tab |
| `src/state/app-state.tsx` | the app state: the web's model from `@grocery/client` kept in AsyncStorage, the comparison runner (one at a time, the newest wins, auto-refresh 400 ms after a settings change), the launch plan, the area name and pre-warm, the preferences synced with the server |
| `src/logic/` | the non-UI rules of the screens, tested: the launch plan and auto-refresh, the results' groups, states and announcements, the store-route parameter, the offline note, the location permission steps, the preference steppers, the sign-in note |
| `src/features/` | the location chooser, the store card, the sheet header |
| `src/ui/` | the design tokens (`theme.ts`) and the building blocks: text styles, grouped sections, rows, pill buttons, segmented control, stepper, field, notice, badge, SF Symbols / Material Symbols icons |
| `src/platform/` | `createMobileServices()`: the shared API client, the token in `expo-secure-store` (key `gc_token`), the saved state in AsyncStorage in the web's `gc_state_v1` format, the API address from `EXPO_PUBLIC_API_URL` |

`pnpm --filter @grocery/mobile typecheck` and `pnpm --filter @grocery/mobile test` run in the root `typecheck` and `test` (the tests
cover `src/logic` and `src/platform`; the screens have no automated UI tests yet).

## Running against a local API

```powershell
$env:EXPO_PUBLIC_API_URL = "http://192.168.1.20:4000"; pnpm --filter @grocery/mobile start
```

Use the computer's address on the local network (on a phone, localhost is the phone) and add the Expo dev origin to the API's
`CORS_ORIGINS`. Open the app in Expo Go on a phone; no emulator on a 6 GB machine. Without `EXPO_PUBLIC_API_URL` the app shows a
"not configured" screen instead of failing. In Expo Go, right to left takes effect from the second launch (React Native applies
`forceRTL` on the next start); a development or store build is RTL from the first frame (`extra.forcesRTL` in `app.json`).

## Not here yet

- Swipe to delete in the basket (each line has a remove button and the stepper removes at 0); the results map of the web; chain
  colours on the store cards (the generic store icon and look are used everywhere).
- Automated UI tests (Maestro or Detox) and a check on real phones: see [docs/STATUS.md](../../docs/STATUS.md).
- Bundle identifiers, icons and builds (EAS, TestFlight, APK): they need the owner's developer accounts.
