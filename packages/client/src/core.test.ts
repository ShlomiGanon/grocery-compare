import { describe, expect, it } from 'vitest';
import {
  DEFAULTS,
  RECENT_LOCATIONS,
  RESULT_VERSION,
  addLine,
  changeQty,
  compareRequest,
  fingerprint,
  fromServerPreferences,
  launchAction,
  placeName,
  preferencesOf,
  readPersisted,
  removeLine,
  withAreaName,
  withLocation,
  type Persisted,
} from './core';
import type { UserPreferences } from './types';

const TLV = { lat: 32.0809, lng: 34.7806, label: 'דיזנגוף 50, תל אביב' };
const milk = { id: 'prd_milk', nameHe: 'חלב 3%', isWeighted: false };
const tomatoes = { id: 'prd_tom', nameHe: 'עגבניות', isWeighted: true };

describe('journeys: what the app does when it opens', () => {
  it('a new user (no place) gets the onboarding card', () => {
    expect(launchAction(DEFAULTS)).toBe('onboarding');
  });
  it('a place but an empty basket opens the basket', () => {
    expect(launchAction(withLocation(DEFAULTS, TLV))).toBe('basket');
  });
  it('a returning user with a basket and a place gets results with 0 taps', () => {
    expect(launchAction(addLine(withLocation(DEFAULTS, TLV), milk))).toBe('compare');
  });
});

describe('basket updates', () => {
  it('adds a product once and marks the basket as the user\'s own', () => {
    const s = addLine(addLine({ ...DEFAULTS, sampleBasket: true }, milk), milk);
    expect(s.basket).toEqual([{ productId: 'prd_milk', nameHe: 'חלב 3%', qty: 1, isWeighted: false }]);
    expect(s.sampleBasket).toBe(false);
  });
  it('steps packs by 1 and weighted items by 0.5 kg, removing a line at 0', () => {
    let s = addLine(addLine(DEFAULTS, milk), tomatoes);
    s = changeQty(changeQty(s, 'prd_tom', 1), 'prd_milk', 1);
    expect(s.basket.map((l) => l.qty)).toEqual([2, 1.5]);
    s = changeQty(changeQty(changeQty(s, 'prd_tom', -1), 'prd_tom', -1), 'prd_tom', -1);
    expect(s.basket.map((l) => l.productId)).toEqual(['prd_milk']);
  });
  it('removes a line', () => {
    expect(removeLine(addLine(DEFAULTS, milk), 'prd_milk').basket).toEqual([]);
  });
});

describe('locations', () => {
  it('keeps the newest RECENT_LOCATIONS places, without duplicates, and an area name already known', () => {
    let s = DEFAULTS;
    for (let i = 0; i < 5; i++) s = withLocation(s, { lat: 32 + i / 100, lng: 34.8, label: `מקום ${i}` });
    expect(s.recentLocations).toHaveLength(RECENT_LOCATIONS);
    expect(s.recentLocations[0].label).toBe('מקום 4');
    s = withAreaName(s, { lat: 32.03, lng: 34.8 }, 'רמת גן');
    s = withLocation(s, { lat: 32.03, lng: 34.8, label: 'שוב' });
    expect(s.location).toMatchObject({ label: 'שוב', area: 'רמת גן' });
    expect(s.recentLocations.filter((l) => l.lat === 32.03)).toHaveLength(1);
  });
  it('names a place by its area, else by the label up to the first comma', () => {
    expect(placeName(TLV)).toBe('דיזנגוף 50');
    expect(placeName({ ...TLV, area: 'תל אביב' })).toBe('תל אביב');
  });
});

describe('the comparison request', () => {
  it('needs a place and a non-empty basket', () => {
    expect(compareRequest(DEFAULTS)).toBeNull();
    expect(compareRequest(addLine(DEFAULTS, milk))).toBeNull();
  });
  it('sorts clubs and leaves out the borrowed-price ratio when it is the server default', () => {
    const s: Persisted = { ...addLine(withLocation(DEFAULTS, TLV), milk), clubs: ['b', 'a'] };
    expect(compareRequest(s)).toEqual({
      items: [{ productId: 'prd_milk', qty: 1 }],
      location: { lat: TLV.lat, lng: TLV.lng },
      radiusKm: 5,
      preferences: { clubs: ['a', 'b'], rankingMode: 'cheapest', distanceWeight: 0.5, includeUnlocated: false },
      topN: 5,
    });
    expect(compareRequest({ ...s, borrowedPriceRatio: 0.4 })!.preferences).toMatchObject({ borrowedPriceRatio: 0.4 });
  });
});

describe('preferences on the server', () => {
  it('round-trips through the server format', () => {
    const s: Persisted = { ...withLocation(DEFAULTS, { ...TLV, area: 'תל אביב' }), clubs: ['x'], rankingMode: 'nearest', radiusKm: 3 };
    const p = { ...preferencesOf(s), savedAt: '2026-12-06T10:00:00Z' } as UserPreferences;
    expect(fromServerPreferences(p)).toMatchObject({ clubs: ['x'], rankingMode: 'nearest', radiusKm: 3, location: { ...TLV, area: 'תל אביב' } });
  });
  it('an account that never saved preferences gives nothing', () => {
    // the server leaves savedAt out until the first save (apps/api endpoints test: fresh.savedAt is undefined)
    expect(fromServerPreferences({ ...preferencesOf(DEFAULTS), savedAt: undefined } as UserPreferences)).toBeNull();
  });
});

describe('saved state', () => {
  it('restores the saved fields over the defaults', async () => {
    const r = await readPersisted(JSON.stringify({ radiusKm: 2, basket: [{ productId: 'p', nameHe: 'x', qty: 1 }] }));
    expect(r?.state).toMatchObject({ radiusKm: 2, rankingMode: 'cheapest', basket: [{ productId: 'p' }] });
    expect(r?.discardedLast).toBe(false);
  });
  it('drops a saved result from another version instead of rendering it', async () => {
    const r = await readPersisted(JSON.stringify({ last: { options: [] }, lastVersion: RESULT_VERSION - 1 }));
    expect(r).toMatchObject({ state: { last: null }, discardedLast: true });
  });
  it('trusts a result whose fingerprint matches, without checking it again', async () => {
    const last = { anything: true };
    const seen: string[] = [];
    const r = await readPersisted(JSON.stringify({ last, lastVersion: RESULT_VERSION, lastFingerprint: fingerprint(JSON.stringify(last)) }), (_l, fp) => seen.push(fp));
    expect(r?.state.last).toEqual(last);
    expect(seen).toHaveLength(1);
  });
  it('returns null for unreadable storage', async () => {
    expect(await readPersisted('{not json')).toBeNull();
  });
});
