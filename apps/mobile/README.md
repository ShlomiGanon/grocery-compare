# apps/mobile — the Expo app (Phase 12, in progress)

Decided 2026-12-06: an Expo app for iPhone and Android, a second client of the same API (`/v1`). The options and the decisions are in
[docs/MOBILE_PLAN.md](../../docs/MOBILE_PLAN.md). All pricing, promotion, distance and ranking logic stays on the server; the app only
collects a basket, a location and preferences and renders the `CompareResponse`.

## What is here

The non-UI foundation, on Expo SDK 58 (`expo` 58.1, React Native 0.88, React 19.3, the versions SDK 58 pins):

| File | What it does |
|---|---|
| `src/platform/services.ts` | `createMobileServices()`: the shared API client from `@grocery/client` (anonymous token on first use, as on the web), the token store and the saved state, built once at launch |
| `src/platform/token-store.ts` | the bearer token in secure storage (`expo-secure-store`: Keychain / Keystore), key `gc_token` like the web |
| `src/platform/saved-state.ts` | the offline scope (the last result and the basket, with the preferences) in AsyncStorage, in the web's `gc_state_v1` format; a saved result from another app version is dropped, unreadable state gives the defaults |
| `src/platform/config.ts` | the API address from `EXPO_PUBLIC_API_URL` (no default: on a phone, localhost is the phone) |

`pnpm --filter @grocery/mobile typecheck` and `pnpm --filter @grocery/mobile test` run in the root `typecheck` and `test`.

## Not here yet

- **The screens** (three tabs השוואה / סל / חשבון, the location and clubs sheets, RTL with `I18nManager.forceRTL`, the 0-tap and 1-tap
  journeys). They are UI work and follow [docs/DESIGN_BRIEF.md](../../docs/DESIGN_BRIEF.md) with an Apple design skill (D-35)
  ([AGENTS.md](../../AGENTS.md)). Until then there is no app entry, so `expo start` has nothing to run.
- `expo-location`: added with the location sheet, whose "explain before you ask" step is part of the UI.
- Bundle identifiers, icons and builds (EAS, TestFlight, APK): they need the owner's developer accounts.

## Running against a local API

Set `EXPO_PUBLIC_API_URL` to the computer's address on the local network (for example `http://192.168.1.20:4000`) and add the Expo
dev origin to the API's `CORS_ORIGINS`. Test on a phone with Expo Go; no emulator on a 6 GB machine.
