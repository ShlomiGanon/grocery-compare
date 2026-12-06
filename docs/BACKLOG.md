# Backlog

Current state of all work: [STATUS.md](STATUS.md).

Work after v1.0.0. Each entry: date, origin, item. Items finished during the improvement phases are in [CHANGELOG.md](../CHANGELOG.md);
limits of the data source that no code change removes (cold areas on the free PriceIL plan, warming speed, the price date shown) are
in the README under "Data source and limits".

| Date | Origin | Item |
| --- | --- | --- |
| 2026-12-02 | Phase 6 | Chain logos: revisit with written permission or legal advice; sources and terms in docs/BRAND_ASSETS.md. Until then the generic cart icon and the chain's two colours stay. |
| 2026-12-02 | Phase 8 | Manual NVDA pass over the two journeys (checklist in docs/ACCESSIBILITY.md), run by a person; findings are fixed on `fix/08-nvda` (tag v0.8.1, merged forward). |
| 2026-12-01 | Plan rev. 3 | Phase 10: club and promotion prices from the chains' published price-transparency files (PromoFull, ClubId), so real data gets the club prices PriceIL does not supply (docs/CLUBS_DATA.md). Phase 11: evaluate the same files as the regular-price source (they also carry a real price update date, which PriceIL's breakdown does not). |
| 2026-12-01 | Phase 0 | Native app: `apps/mobile` holds only a plan; the API and `packages/shared` are ready for a second client. |
| 2026-12-06 | Phase 9 | Real-data measurement of v1.0.0: PriceIL's store list (`GET /stores`) answered 500 on 2026-12-06, so `measure.mjs --real` was not run. When it answers again, run `pnpm measure -- --real --web <web url>` against an API on a **copy** of the real database (`PRICE_PROVIDER=priceil`, `DATABASE_PATH=<copy>`) and append its table to the README, Performance → v1.0.0. |
| 2026-12-06 | Mobile plan | Phase 12 (tag v1.3.0, after Phase 11): an Expo app for iPhone and Android sharing `packages/shared`, three tabs (השוואה / סל / חשבון), location and clubs as sheets, the 0-tap and 1-tap journeys kept. Internal distribution only (TestFlight, APK); no push, no background location; offline = the last result and the basket; generic icon. Decisions and comparison in docs/MOBILE_PLAN.md. |
| 2026-12-06 | Phase 11 Layer 2 | Cross-chain produce map: chains' internal codes (weighted produce, bakery, deli) are kept per chain; a curated map of a few hundred lines would let "עגבניות" compare across chains through the registry's merge, without changing ids (docs/PHASE11_LAYER2_DESIGN.md, section 1). |
| 2026-12-06 | Phase 11 Layer 2 | Store × store distance matrix per area, for a split-basket trip planner (300 × 300 Float32 = 360 kB per area); not needed by any current journey. |
| 2026-12-02 | Phase 9 | Price alerts: tell a user when a saved basket gets cheaper at a store near their saved place (needs a notification channel and a scheduled comparison per saved basket). |
