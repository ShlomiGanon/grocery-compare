# Mobile app improvements (`apps/mobile`)

The owner's check of the mobile app passed on 2026-12-08 and is marked completed in [STATUS.md](STATUS.md). This file lists fixes and
improvements for the mobile app.

**How this file is kept:** an item is added only when the owner names it, or when it was already reported in an earlier check. No
item is added on an agent's own initiative.

## Open

Items already reported on 2026-12-08, with where each was reported:

| # | Item | Reported in |
|---|---|---|
| 1 | In a browser (the web build), dragging a basket line with the mouse did not reveal the delete action of swipe to delete. The ✕ remove button works. | browser check of the mobile app |
| 2 | In a browser, when location access is denied, the "open settings" button (פתיחת ההגדרות) does nothing. The address search works. | browser check of the mobile app |
| 3 | On machine B, Metro did not notice newly added files while running; it needed a restart with `--clear`. | browser check of the mobile app |
| 4 | `expo install --check` reports `typescript@5.9.3` where Expo SDK 58 expects `~6.0.3`. Already present before the web support change. | browser check of the mobile app |
| 5 | The docs (README, DECISIONS, CHANGELOG, `.env.example`) do not describe running the app in a browser or the redirect from `/` to `/compare`; they were left out on purpose (owner request) when web support was added (commit `72abb82`). | web support change |
| 6 | tile.openstreetmap.org is for development and light use only: before a store release with many users, set `MAP_OSM_TILE_URL` to a tile provider, or switch to Google Maps. | map providers (D-49) |
| 7 | iOS no longer draws Apple Maps (OpenStreetMap is the default). Apple Maps could be added later as a third map provider. | map providers (D-49) |
| 8 | Google Maps is never used in Expo Go: Expo cannot tell Expo Go apart from a development build, so the app falls back to OpenStreetMap there. | map providers (D-49) |

## Done

None yet.
