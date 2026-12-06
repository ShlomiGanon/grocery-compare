# apps/mobile (placeholder)

> Decided 2026-12-06: an Expo app for iPhone and Android (Phase 12, after Phase 11). The options and the decisions are in
> [docs/MOBILE_PLAN.md](../../docs/MOBILE_PLAN.md).

A native app (React Native / Expo) will be a second consumer of the same public API
(`/v1`, see the OpenAPI docs at `/docs`). **No backend change is needed.**

## How to plug Expo in

1. Create the app here: `pnpm create expo-app apps/mobile --template blank-typescript`
   (name the package `@grocery/mobile`; the pnpm workspace already includes `apps/*`).
2. Add `"@grocery/shared": "workspace:*"` and reuse the Zod schemas/DTOs
   (`CompareRequestSchema`, `CompareResponse`, ...). Metro can consume the TS sources directly
   (add `packages/shared` to `watchFolders` in `metro.config.js`).
3. Reuse the framework-free fetch client `apps/web/src/lib/api-client.ts`
   (no Next.js / DOM imports). Move it to `packages/shared` or a new `packages/api-client`
   if you prefer, and supply a `TokenStore` backed by `expo-secure-store`
   instead of `localStorage`.
4. Set the API base URL via `EXPO_PUBLIC_API_URL`; add the Expo dev origin / app scheme to the
   API's `CORS_ORIGINS`.
5. Same rule as the web: the app only collects basket/location/preferences and renders the
   `CompareResponse`. All pricing, promo, distance and ranking logic stays on the server.
   Use `expo-location` for geolocation and `I18nManager.forceRTL(true)` for Hebrew.
6. Auth: call `POST /v1/auth/anonymous` on first launch, keep the token in secure storage,
   and upgrade with `/v1/auth/register` so baskets sync with the web app.
