# Mobile app plan

Current state of all work: [STATUS.md](STATUS.md).

## Decisions (owner, 2026-12-06)

| # | Question (section 6) | Decision |
|---|---|---|
| 1 | Platforms | iPhone and Android |
| 2 | Store presence | Not yet: internal distribution only (TestFlight on iPhone, an APK on Android) |
| 3 | Push | None in this phase |
| 4 | Background location | Not needed |
| 5 | Offline scope | The last result and the basket |
| 6 | Accounts and fees | Developer accounts in the owner's name, opened when they are needed |
| 7 | Icon | The generic icon, no chain logos |
| 8 | Order | Straight to Expo, no PWA step |

This is **Phase 12** (tag v1.3.0), built after Phase 11. Option B (Expo, sharing `packages/shared`) is chosen. Where section 5
recommends a PWA first, the decision above replaces it. The rest of the document is the comparison the decision was made from.

Written 2026-12-06. Planning only: nothing here is built yet. It compares three ways to give the app a phone presence, maps today's
journeys to phone screens, and lists the decisions the owner has to make. It replaces the earlier placeholder in
`apps/mobile/README.md`, which assumed Expo without comparing options.

**How sure each claim is.** Design guidance (tab bars, 44 pt targets, the control layer) is from Apple's Human Interface Guidelines, as
summarized in docs/DESIGN_BRIEF.md and the HIG pages listed at the end. Platform capabilities of web apps on iOS change from release
to release. Those lines name a source, or are marked **to verify** where no current primary source was checked. Effort figures are
my estimates for this codebase, not measurements.

## 1. What the app is today

- **Web app** (Next.js 15, RTL Hebrew, light and dark mode), already designed as a phone app. It follows the HIG through
  DESIGN_BRIEF.md: large-title bar, grouped inset lists, bottom sheets, segmented control, 44 px targets, Dynamic-Type-like scaling up
  to 200 %, axe 0 in CI.
- **API** (`/v1`, OpenAPI at `/docs`): all pricing, promotions, clubs, distance and ranking happen on the server. A client only collects
  a basket, a location and preferences, and renders the `CompareResponse`. Auth is anonymous-first (`POST /v1/auth/anonymous`),
  upgradable to an account, with preferences synced through `GET/PUT /v1/me/preferences`.
- **Shared code:** `packages/shared` holds the Zod schemas, DTOs and the chain registry, consumed from TypeScript sources.
  `apps/web/src/lib/api-client.ts` is a framework-free fetch client.
- **Journeys** (README, Journeys): a returning user reaches results in **0 taps**, a new user in **1** (+ the location prompt) or **2**
  (address).

## 2. The three options

| | A. Installable PWA | B. React Native / Expo | C. Native SwiftUI |
|---|---|---|---|
| What it is | The current web app plus a web manifest, icons and a service worker; "Add to Home Screen" | A second client in TypeScript, in `apps/mobile`, sharing `packages/shared` and the API client | An iOS-only app in Swift; the API is its only shared part |
| Code reuse | ~100 %: same pages, same tests | Schemas, DTOs, API client, chain registry, all business rules (on the server). Screens are rewritten in React Native components | API contract only: models regenerated from the OpenAPI document (to verify: tooling choice); every screen written anew |
| RTL Hebrew | Already done and tested | `I18nManager.forceRTL` plus per-screen checks; some third-party components need care | Native RTL with SwiftUI's layout direction; strongest |
| Push notifications | iOS 16.4+, **only after the user adds the site to the Home Screen**, and always visible (no silent push) ([MagicBell](https://www.magicbell.com/blog/pwa-ios-limitations-safari-support-complete-guide), [firt.dev](https://firt.dev/notes/pwa-ios/)) | Full: APNs on iOS, FCM on Android, through Expo's notification service or directly | Full: APNs |
| Background location | Not available to web apps (foreground geolocation only; background sync and fetch are also unsupported on iOS per [firt.dev](https://firt.dev/notes/pwa-ios/); **to verify** for current Safari) | Available with the user's "Always" permission (expo-location background tasks) | Available (Core Location) |
| Store presence | None on iOS; no install prompt in Safari (manual "Add to Home Screen") | App Store and Google Play | App Store only |
| Offline | Service worker: the last result, basket and location; no new comparison offline (prices come from the server) | Same scope, kept in device storage | Same scope |
| Widgets, Shortcuts, Live Activities | No | Partly (needs native modules) | Yes |
| HIG fit | Good imitation (the design brief maps every HIG component to a web equivalent). It doesn't get system components, so no Liquid Glass tab bar and no system sheets with detents | Good: native navigation stacks and tab bars, with the system look through the platform components (to verify: Liquid Glass coverage in React Native's iOS tab bar) | Best: system tab bar, sheets, lists, search, Dynamic Type, VoiceOver and the 2025 Liquid Glass control layer for free |
| Build machine | Any (today: Windows) | Windows for development; iOS builds in Expo's cloud build service, so no Mac needed (to verify: current terms) | A Mac with Xcode is required |
| Effort (estimate) | **3–5 days**: manifest, icons, service worker, offline last result, install hint, push behind a flag | **4–6 weeks**: 6 screens + 2 sheets, navigation, auth storage, push, store submission, an e2e suite (Detox or Maestro) | **6–10 weeks**: same screens in SwiftUI, a Swift API client, an XCUITest suite, and Swift skills the project does not have today |
| Ongoing cost | None beyond the web app | A second UI to keep in step with the web; Expo SDK upgrades about twice a year | A second UI in a second language; yearly iOS updates |
| Fees and review | None | Apple Developer Program and Google Play fees; store review for every release | Apple Developer Program; App Store review |

## 3. Screens: today's journeys on a phone

The web already has these pages and sheets. On a phone, the HIG puts top-level areas in a **tab bar** (few tabs, single-word labels,
always visible) and actions in toolbars. Sheets suit short, focused tasks; frequent controls go in the lower half, within one-handed
reach; targets are 44 × 44 pt.

| Today (web) | Phone screen (B or C) | Notes |
|---|---|---|
| `/`: results = home, onboarding card for a new user | Tab **"השוואה"** (first tab), a navigation stack with a large title | Returning user: 0 taps, kept. New user: the same one card with "השתמש במיקום שלי" / address and a sample basket |
| Location bar + location sheet | Sheet from the results' toolbar | The device location is asked for only on the tap, as today. With a native app this is the system permission dialog, so the HIG's "explain before you ask" applies |
| Clubs sheet | Sheet from the results' toolbar | The per-chain sentences from v1.0.2 carry over |
| Ranking mode (segmented control) | Segmented control under the large title | Same three modes |
| `/store/[index]`: per-item breakdown | Pushed screen in the "השוואה" stack | "מבצע" / "מועדון" tags, struck prices, never colour alone |
| `/basket`: search, quantities | Tab **"סל"** with the search field in the navigation bar | Quantity steppers; swipe to delete (an HIG list convention) |
| `/location`: preferences | Inside the "חשבון" tab, or reached from the sheets | Keeping it only in sheets saves a tab |
| `/account` | Tab **"חשבון"** | Sign in, preferences, saved baskets, logout as a destructive row |

Three tabs ("השוואה", "סל", "חשבון") stay well under the point where a tab bar overflows into "More". In RTL the first tab sits at the
right edge.

## 4. Fit with the design brief

DESIGN_BRIEF.md was written from the HIG for the web. A native client inherits more of it than it has to imitate:
- **Spacing, type scale, colour tokens, chain colours:** carry over as tokens. Contrast is already checked (every text pair ≥ 4.5:1).
- **Components:** the brief's web equivalents (inset grouped list, segmented control, bottom sheet, large-title bar) become the
  system components in C, and the platform components in B.
- **Accessibility:** 44 pt targets, screen-reader order and "never colour alone" are already requirements. Native screen-reader support
  comes with system components; the web's live region for the auto-refresh becomes an announcement.
- **What a PWA cannot match:** the system tab bar and sheets, Dynamic Type proper (the web scales with browser text size instead),
  and the 2025 control-layer material.

## 5. Recommendation

1. **Now, after v1.1.0: the installable PWA (A), 3–5 days.** It costs almost nothing and reuses everything, including the tests and the
   accessibility work. It gives a Home Screen icon, an offline last result and, for those who install it, push on iOS 16.4+.
2. **Decide on B when there is a reason a PWA cannot serve:** price alerts that must reach users who never installed the web app,
   App Store presence, or a widget. Expo is the right second client for this repository: one language, `packages/shared` and the API
   client reused, Windows-friendly builds, Android at no extra cost.
3. **Not C** unless the owner wants an iPhone-only flagship and can staff Swift and a Mac. It is the best HIG fit, but it doubles the
   UI in a second language and reuses nothing but the API.

Background location is not needed by any current journey: a comparison uses the location at the moment of comparing. It should only
be planned if a feature needs it, for example a "you are near a cheaper store" alert, and that needs its own privacy review.

## 6. Decisions for the owner

1. **Platforms:** iPhone only, or iPhone and Android? (Android tilts the choice toward A or B.)
2. **Store presence:** is being in the App Store / Google Play a goal in itself? (If yes: B. A cannot be listed on iOS.)
3. **Push:** which notifications, if any? Price alerts are in the backlog and need a scheduled comparison per saved basket on the
   server, whichever client shows them. Also: how often, and opt-in per basket?
4. **Background location:** confirm "not needed" (recommended), or name the feature that needs it.
5. **Offline scope:** the last result and the basket only (recommended), or more?
6. **Accounts and fees:** an Apple Developer Program membership (and Google Play) in whose name? This also decides the publisher
   shown in the stores and the privacy labels to fill in.
7. **Chain logos:** still not used (BRAND_ASSETS.md). A store listing would make that more visible; keep the generic icon?
8. **Order:** the PWA first, then decide on B against the answers above, or straight to B?

## Sources

- Apple Human Interface Guidelines: [Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars),
  [Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets),
  [Designing for iOS](https://developer.apple.com/design/human-interface-guidelines/designing-for-ios),
  [Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility),
  [Managing notifications](https://developer.apple.com/design/human-interface-guidelines/managing-notifications),
  [Privacy](https://developer.apple.com/design/human-interface-guidelines/privacy).
- Web apps on iOS: [firt.dev, iOS PWA compatibility](https://firt.dev/notes/pwa-ios/);
  [MagicBell, PWA iOS limitations](https://www.magicbell.com/blog/pwa-ios-limitations-safari-support-complete-guide);
  [Forrester, Web push comes to iOS](https://www.forrester.com/blogs/web-push-comes-to-ios-but-web-apps-are-still-second-class/).
  Check WebKit's release notes before building, as these change with each iOS release.
