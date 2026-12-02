# Backlog

Work after v1.0.0. Each entry: date, origin, item. Items finished during the improvement phases are in [CHANGELOG.md](../CHANGELOG.md);
limits of the data source that no code change removes (cold areas on the free PriceIL plan, warming speed, the price date shown) are
in the README under "Data source and limits".

| Date | Origin | Item |
| --- | --- | --- |
| 2026-12-02 | Phase 6 | Chain logos: revisit with written permission or legal advice; sources and terms in docs/BRAND_ASSETS.md. Until then the generic cart icon and the chain's two colours stay. |
| 2026-12-02 | Phase 8 | Manual NVDA pass over the two journeys (checklist in docs/ACCESSIBILITY.md), run by a person; findings are fixed on `fix/08-nvda` (tag v0.8.1, merged forward). |
| 2026-12-01 | Plan rev. 3 | Phase 10: club and promotion prices from the chains' published price-transparency files (PromoFull, ClubId), so real data gets the club prices PriceIL does not supply (docs/CLUBS_DATA.md). Phase 11: evaluate the same files as the regular-price source (they also carry a real price update date, which PriceIL's breakdown does not). |
| 2026-12-01 | Phase 0 | Native app: `apps/mobile` holds only a plan; the API and `packages/shared` are ready for a second client. |
| 2026-12-02 | Phase 9 | Price alerts: tell a user when a saved basket gets cheaper at a store near their saved place (needs a notification channel and a scheduled comparison per saved basket). |
