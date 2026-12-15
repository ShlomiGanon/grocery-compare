/**
 * Client state shared by the web app and the Expo app: what is saved on the device, the comparison request it produces, the
 * preferences kept on the server, and the pure updates the screens make. No React, no storage, no network here: each app wires
 * these into its own state provider and storage (localStorage on the web, AsyncStorage / SecureStore on the phone).
 */
import type { CompareRequestInput, CompareResponse, RankingMode, UserPreferences } from './types';

/** bump whenever the compare response format or its meaning changes: results saved by another version are discarded, not rendered */
export const RESULT_VERSION = 11; // 11: meta.engine / snapshotAgeMs (Phase 11 fast engine); 10: option priceSource / pricesPublishedAt (Phase 11 price files); 9: chain promotions and club prices (item promo / clubPrice / promoEndsAt, option promoData); 8: ranking modes, partial-basket stores (complete, missingItems), comparisonLine; 7: meta.clubs (club data per chain); 6: partial + pending (time budget); 5: unlocatedOptions + meta.unlocatedStores / borrowedPriceRatio

export interface BasketLine {
  productId: string;
  nameHe: string;
  qty: number;
  /** UI hint only (quantity step); never used for pricing. */
  isWeighted?: boolean;
}
export interface UserLocation {
  lat: number;
  lng: number;
  label: string;
  /** the town of the nearest stores (from the server); null/absent until known */
  area?: string | null;
}
/** how many recent locations are kept */
export const RECENT_LOCATIONS = 3;
export const sameLocation = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lng - b.lng) < 1e-4;
/** the short name of a location for the location bar: the area when known, otherwise the label up to its first comma */
export const placeName = (l: UserLocation) => l.area || l.label.split(',')[0]!.trim();

export interface Persisted {
  basket: BasketLine[];
  location: UserLocation | null;
  radiusKm: number;
  clubs: string[];
  distanceWeight: number;
  /** also compare stores whose location is unknown (shown separately, ranked by price only) */
  includeUnlocated: boolean;
  /** the user's borrowed-price ratio; null = the server's default (range and default come from GET /v1/settings) */
  borrowedPriceRatio: number | null;
  /** how the results are ordered */
  rankingMode: RankingMode;
  /** the last RECENT_LOCATIONS places, newest first */
  recentLocations: UserLocation[];
  /** the basket is the starter basket the app filled in for a new user (not chosen by them) */
  sampleBasket?: boolean;
  last: CompareResponse | null;
  /** the request `last` answers (its JSON): an identical request is never sent again by the auto-refresh */
  lastRequestKey?: string | null;
  /** RESULT_VERSION the saved `last` was produced under */
  lastVersion?: number;
  /** fingerprint() of the saved `last` as it was saved (written by persist, read once on load) */
  lastFingerprint?: string | null;
}

export const DEFAULTS: Persisted = { basket: [], location: null, radiusKm: 5, clubs: [], distanceWeight: 0.5, includeUnlocated: false, borrowedPriceRatio: null, rankingMode: 'cheapest', recentLocations: [], sampleBasket: false, last: null, lastRequestKey: null, lastVersion: RESULT_VERSION };

/** the preferences kept on the server (GET/PUT /v1/me/preferences), from the state */
export function preferencesOf(s: Persisted): UserPreferences {
  const loc = (l: UserLocation) => ({ lat: l.lat, lng: l.lng, label: l.label.slice(0, 300), area: l.area ?? null });
  return {
    clubs: [...s.clubs].sort(),
    rankingMode: s.rankingMode,
    distanceWeight: s.distanceWeight,
    includeUnlocated: s.includeUnlocated,
    radiusKm: s.radiusKm,
    ...(s.borrowedPriceRatio !== null ? { borrowedPriceRatio: s.borrowedPriceRatio } : {}),
    lastLocation: s.location ? loc(s.location) : null,
    recentLocations: s.recentLocations.slice(0, RECENT_LOCATIONS).map(loc),
  };
}

/** the state fields the server's saved preferences replace (null when the account never saved any) */
export function fromServerPreferences(p: UserPreferences): Partial<Persisted> | null {
  if (!p.savedAt) return null;
  const loc = (l: NonNullable<UserPreferences['lastLocation']>): UserLocation => ({ lat: l.lat, lng: l.lng, label: l.label, area: l.area });
  return {
    clubs: p.clubs,
    rankingMode: p.rankingMode,
    distanceWeight: p.distanceWeight,
    includeUnlocated: p.includeUnlocated,
    radiusKm: p.radiusKm,
    borrowedPriceRatio: p.borrowedPriceRatio ?? null,
    ...(p.lastLocation ? { location: loc(p.lastLocation) } : {}),
    ...(p.recentLocations.length ? { recentLocations: p.recentLocations.map(loc) } : {}),
  };
}

/** the comparison request for the current state, or null when it cannot run (no location or an empty basket) */
export function compareRequest(s: Persisted): CompareRequestInput | null {
  if (!s.location || s.basket.length === 0) return null;
  return {
    items: s.basket.map((l) => ({ productId: l.productId, qty: l.qty })),
    location: { lat: s.location.lat, lng: s.location.lng },
    radiusKm: s.radiusKm,
    // borrowedPriceRatio null = the server's configured default
    preferences: { clubs: [...s.clubs].sort(), rankingMode: s.rankingMode, distanceWeight: s.distanceWeight, includeUnlocated: s.includeUnlocated, ...(s.borrowedPriceRatio !== null ? { borrowedPriceRatio: s.borrowedPriceRatio } : {}) },
    topN: 5,
  };
}

/**
 * Fingerprint of a saved result (FNV-1a, 32 bit, over its JSON). A result whose JSON still has the fingerprint saved with it, under
 * this RESULT_VERSION, is the very result that passed the schema check on arrival and is shown without checking it again.
 */
export function fingerprint(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${s.length.toString(36)}.${(h >>> 0).toString(36)}`;
}

/**
 * Parses saved state. A saved result from another app version, or one that fails the schema, is dropped, not rendered. The schema
 * check (Zod) is loaded only when there is a saved result that needs it.
 */
export async function readPersisted(raw: string, onTrusted?: (last: CompareResponse, fp: string) => void): Promise<{ state: Persisted; discardedLast: boolean } | null> {
  try {
    const saved = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Persisted>) };
    let discardedLast = false;
    if (saved.last && saved.lastVersion === RESULT_VERSION && saved.lastFingerprint === fingerprint(JSON.stringify(saved.last))) {
      onTrusted?.(saved.last, saved.lastFingerprint);
    } else if (saved.last) {
      const { validateCompareResponse } = await import('@grocery/shared');
      const check = validateCompareResponse(saved.last);
      if (saved.lastVersion !== RESULT_VERSION || !check.ok) {
        console.warn('discarding a saved comparison result: it was produced by another version of the app or does not match the schema', { savedVersion: saved.lastVersion, currentVersion: RESULT_VERSION, problems: check.ok ? [] : check.problems });
        saved.last = null;
        discardedLast = true;
      }
    }
    return { state: saved, discardedLast };
  } catch {
    return null;
  }
}

// ---------- pure basket and location updates (any change to the basket makes it the user's own, no longer the starter basket) ----------

export function addLine(s: Persisted, p: { id: string; nameHe: string; isWeighted: boolean }): Persisted {
  if (s.basket.some((l) => l.productId === p.id)) return s;
  return { ...s, sampleBasket: false, basket: [...s.basket, { productId: p.id, nameHe: p.nameHe, qty: 1, isWeighted: p.isWeighted }] };
}

/** one step up or down: 1 for packs, 0.5 (kg) for weighted items; a line reaching 0 is removed */
export function changeQty(s: Persisted, productId: string, dir: 1 | -1): Persisted {
  return {
    ...s,
    sampleBasket: false,
    basket: s.basket.flatMap((l) => {
      if (l.productId !== productId) return [l];
      const step = l.isWeighted ? 0.5 : 1;
      const qty = Math.round((l.qty + dir * step) * 10) / 10;
      return qty > 0 ? [{ ...l, qty }] : [];
    }),
  };
}

export const removeLine = (s: Persisted, productId: string): Persisted => ({ ...s, sampleBasket: false, basket: s.basket.filter((l) => l.productId !== productId) });

/** choose where to compare from: it becomes the newest recent location, keeping a known area name */
export function withLocation(s: Persisted, loc: UserLocation): Persisted {
  const known = s.recentLocations.find((r) => sameLocation(r, loc));
  const next: UserLocation = { ...loc, area: loc.area ?? known?.area ?? null };
  return { ...s, location: next, recentLocations: [next, ...s.recentLocations.filter((r) => !sameLocation(r, next))].slice(0, RECENT_LOCATIONS) };
}

/** the server named the area of a location: apply it to the current location and the recent ones */
export function withAreaName(s: Persisted, at: { lat: number; lng: number }, area: string): Persisted {
  const named = (l: UserLocation) => (sameLocation(l, at) ? { ...l, area } : l);
  return { ...s, location: s.location ? named(s.location) : s.location, recentLocations: s.recentLocations.map(named) };
}

// ---------- journeys ----------

/**
 * What the app does when it opens (README, Journeys):
 * - `compare`: a returning user with a basket and a place: results with 0 taps (the saved result is shown at once, then refreshed);
 * - `onboarding`: no place yet: one card offering the device location (1 tap + the permission prompt) or an address (2 taps);
 * - `basket`: a place but an empty basket: the basket screen.
 */
export type LaunchAction = 'compare' | 'onboarding' | 'basket';
export function launchAction(s: Persisted): LaunchAction {
  if (!s.location) return 'onboarding';
  if (s.basket.length === 0) return 'basket';
  return 'compare';
}
