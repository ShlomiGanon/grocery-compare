import { describe, expect, it } from 'vitest';
import { DEFAULTS, type CompareOption, type CompareResponse, type Persisted } from '@grocery/client';
import { launchPlan, refreshDecision, requestKeyOf, RESULT_FRESH_MS, savedResultIsFresh } from './launch';
import { clubsNote, clubStateSentence, offlineNote, resultsAnnouncement, resultsState, speakable, splitOptions, storeAt } from './results';
import { deviceLocation, locationStep } from './location';
import { canSubmitCredentials, LOGOUT_PATCH, ratioShown, signedInNote, stepRadius, stepRatio, stepWeight, weightText } from './preferences';

const NOW = Date.parse('2026-12-07T10:00:00Z');
const here = { lat: 32.08, lng: 34.78, label: 'תל אביב' };
const basket = [{ productId: 'p1', nameHe: 'חלב', qty: 1 }];

function option(id: string, total: number, complete = true, extra: Partial<CompareOption> = {}): CompareOption {
  return {
    rank: 1,
    store: { id, chainId: 'c', chainName: 'רשת', name: id, address: '', city: 'עיר', location: { lat: 0, lng: 0 }, locationPrecision: 'exact' },
    distanceKm: 1,
    finalTotal: total,
    complete,
    clubSavings: 0,
    missingItems: [],
    ...extra,
  } as unknown as CompareOption;
}
function result(options: CompareOption[], meta: Record<string, unknown> = {}, rest: Partial<CompareResponse> = {}): CompareResponse {
  return {
    options,
    unlocatedOptions: [],
    partial: false,
    pending: [],
    meta: {
      generatedAt: new Date(NOW - 60_000).toISOString(),
      provider: 'priceil',
      storesLoading: false,
      noStoresInRange: false,
      notFoundNearby: [],
      fullBasket: { candidateStores: 0, checkedStores: 0, completeStores: 0, excludedIncomplete: 0, blockers: [] },
      coverage: { totalStores: 10, nearestStoreKm: null, nearestStoreCity: null, cities: [] },
      clubs: { demo: false, chains: [] },
      ...meta,
    },
    ...rest,
  } as unknown as CompareResponse;
}
const ready: Persisted = { ...DEFAULTS, location: here, basket };

describe('launch: the 0-tap and 1-tap journeys', () => {
  it('a new user: onboarding, nothing compared, the starter basket is fetched', () => {
    expect(launchPlan(DEFAULTS, NOW)).toEqual({ action: 'onboarding', compare: 'none', fetchSampleBasket: true });
  });
  it('no place but a basket or recent places: onboarding without a starter basket', () => {
    expect(launchPlan({ ...DEFAULTS, basket }, NOW).fetchSampleBasket).toBe(false);
    expect(launchPlan({ ...DEFAULTS, recentLocations: [here] }, NOW).fetchSampleBasket).toBe(false);
  });
  it('a place and an empty basket: the basket tab', () => {
    expect(launchPlan({ ...DEFAULTS, location: here }, NOW)).toMatchObject({ action: 'basket', compare: 'none' });
  });
  it('a returning user: compares at once (0 taps)', () => {
    expect(launchPlan(ready, NOW)).toMatchObject({ action: 'compare', compare: 'refresh' });
  });
  it('a recent result for exactly these settings is shown without a request', () => {
    const s = { ...ready, last: result([]), lastRequestKey: requestKeyOf(ready) };
    expect(savedResultIsFresh(s, NOW)).toBe(true);
    expect(launchPlan(s, NOW).compare).toBe('show');
  });
  it('an old result, or one for other settings, is compared again', () => {
    const old = { ...ready, last: result([], { generatedAt: new Date(NOW - RESULT_FRESH_MS - 1).toISOString() }), lastRequestKey: requestKeyOf(ready) };
    expect(launchPlan(old, NOW).compare).toBe('refresh');
    const other = { ...ready, last: result([]), lastRequestKey: requestKeyOf({ ...ready, radiusKm: 9 }) };
    expect(launchPlan(other, NOW).compare).toBe('refresh');
  });
});

describe('auto-refresh after a settings change', () => {
  const shown = { ...ready, last: result([]), lastRequestKey: requestKeyOf(ready) };
  it('nothing before the first comparison, or when the request cannot run', () => {
    expect(refreshDecision(ready, null)).toBe('none');
    expect(refreshDecision({ ...shown, basket: [] }, null)).toBe('none');
  });
  it('a changed setting schedules a run, unless that run is already going', () => {
    const changed = { ...shown, radiusKm: 9 };
    expect(refreshDecision(changed, null)).toBe('schedule');
    expect(refreshDecision(changed, requestKeyOf(changed))).toBe('wait');
  });
  it('changing back to what is on screen cancels the run in between', () => {
    expect(refreshDecision(shown, requestKeyOf({ ...shown, radiusKm: 9 }))).toBe('cancel-running');
    expect(refreshDecision(shown, null)).toBe('none');
  });
});

describe('results', () => {
  it('splits full and partial stores and marks every cheapest full basket', () => {
    const r = result([option('a', 50), option('b', 40), option('c', 40), option('d', 10, false)]);
    const { full, partial, cheapestIds } = splitOptions(r);
    expect(full.map((o) => o.store.id)).toEqual(['a', 'b', 'c']);
    expect(partial.map((o) => o.store.id)).toEqual(['d']);
    expect([...cheapestIds]).toEqual(['b', 'c']);
    expect(splitOptions(null).cheapestIds.size).toBe(0);
  });
  it('finds a store by its route parameter, ranked or without a location', () => {
    const u = option('u', 5);
    const r = result([option('a', 1)], {}, { unlocatedOptions: [u as never] });
    expect(storeAt(r, '0')?.option.store.id).toBe('a');
    expect(storeAt(r, 'u0')).toEqual({ option: u, unlocated: true });
    for (const bad of ['1', 'u1', 'x', '', '-1', '0.5', undefined]) expect(storeAt(r, bad)).toBeNull();
    expect(storeAt(null, '0')).toBeNull();
  });
  it('announces the cheapest full basket, partial stores, or nothing', () => {
    expect(resultsAnnouncement(result([option('a', 12.5), option('b', 10)]))).toContain('2 חנויות עם כל הסל. הזולה: רשת b');
    expect(resultsAnnouncement(result([option('d', 10, false)]))).toContain('אין חנות עם כל הסל; 1 חנויות');
    expect(resultsAnnouncement(result([]))).toBe('התוצאות עודכנו: לא נמצאו חנויות.');
  });
  it('picks the empty or problem state in the web order', () => {
    expect(resultsState(result([option('a', 1)]))).toBeNull();
    expect(resultsState(result([], { storesLoading: true }))).toBe('stores-loading');
    expect(resultsState(result([], {}, { partial: true }))).toBe('still-loading');
    const blockers = [{ productId: 'p1', nameHe: 'חלב', missingInStores: 2, checkedStores: 2 }];
    expect(resultsState(result([option('d', 1, false)], { fullBasket: { checkedStores: 2, blockers } }))).toBe('no-full-basket');
    expect(resultsState(result([], { notFoundNearby: [{ productId: 'p1', nameHe: 'חלב' }] }))).toBe('nothing-found');
    expect(resultsState(result([], { noStoresInRange: true, provider: 'mock' }))).toBe('no-stores-demo');
    expect(resultsState(result([], { noStoresInRange: true, coverage: { totalStores: 0, nearestStoreKm: null, nearestStoreCity: null, cities: [] } }))).toBe('no-stores-data');
    expect(resultsState(result([], { noStoresInRange: true }))).toBe('no-stores');
    expect(resultsState(result([]))).toBe('no-results');
  });
  it('says why chosen clubs changed nothing', () => {
    expect(clubsNote(result([option('a', 1)]), 0)).toBeNull();
    expect(clubsNote(result([option('a', 1)], { clubs: { demo: false, chains: [{ chainId: 'c', chainName: 'רשת', clubData: false }] } }), 1)).toContain('אין נתוני מועדון');
    expect(clubsNote(result([option('a', 1)]), 1)).toContain('לא שינו את המחירים');
    expect(clubsNote(result([option('a', 1, true, { clubSavings: 3 })]), 1)).toBeNull();
  });
  it('one sentence per club state', () => {
    expect(clubStateSentence(0)).toContain('אין מבצעי מועדון');
    expect(clubStateSentence(5)).toContain('(5)');
    expect(clubStateSentence(undefined)).toContain('נכללים');
    expect(clubStateSentence(200)).toContain('נכללים');
  });
  it('says ₪ amounts in the server sentences as words, with their sign', () => {
    expect(speakable('+₪12.5 מהזול ביותר')).toBe('פלוס 12.5 שקלים מהזול ביותר');
    expect(speakable('זול ב-₪3 · −₪4 בנסיעה')).toBe('זול ב-3 שקלים · מינוס 4 שקלים בנסיעה');
    expect(speakable('בלי סכומים')).toBe('בלי סכומים');
  });
  it('offline: the saved result stays with a note, only for connection errors', () => {
    const r = result([option('a', 1)]);
    expect(offlineNote('NETWORK', r)).toContain('אין חיבור לשרת');
    expect(offlineNote('TIMEOUT', r)).not.toBeNull();
    expect(offlineNote('INTERNAL', r)).toBeNull();
    expect(offlineNote('NETWORK', null)).toBeNull();
  });
});

describe('device location: asked only on the tap, explained first', () => {
  it('explains before the first system prompt, then asks', () => {
    expect(locationStep({ status: 'undetermined', canAskAgain: true }, false)).toBe('explain');
    expect(locationStep({ status: 'undetermined', canAskAgain: true }, true)).toBe('request');
  });
  it('reads the position when allowed; points to Settings when refused for good', () => {
    expect(locationStep({ status: 'granted', canAskAgain: true }, false)).toBe('locate');
    expect(locationStep({ status: 'denied', canAskAgain: false }, true)).toBe('blocked');
    expect(locationStep({ status: 'denied', canAskAgain: true }, false)).toBe('request');
  });
  it('turns coordinates into the place to compare from', () => {
    expect(deviceLocation({ latitude: 31.5, longitude: 34.9 })).toEqual({ lat: 31.5, lng: 34.9, label: 'המיקום הנוכחי שלי' });
  });
});

describe('preferences and account', () => {
  it('steps the radius within 1–30 km and the weight in tenths within 0–1', () => {
    expect(stepRadius(5, 1)).toBe(6);
    expect(stepRadius(1, -1)).toBe(1);
    expect(stepRadius(30, 1)).toBe(30);
    expect(stepWeight(0.5, 1)).toBe(0.6);
    expect(stepWeight(0.95, 1)).toBe(1);
    expect(stepWeight(0, -1)).toBe(0);
    expect(weightText(0.3)).toBe('70% מחיר, 30% מרחק');
  });
  it('shows the borrowed-price threshold, falling back to the server default, and steps it by 0.5', () => {
    const range = { default: 3, min: 1.5, max: 10 };
    expect(ratioShown(null, range)).toBe(3);
    expect(ratioShown(4, range)).toBe(4);
    expect(ratioShown(20, range)).toBe(3);
    expect(ratioShown(null, { ...range, default: 0 })).toBeNull();
    expect(stepRatio(null, range, 1)).toBe(3.5);
    expect(stepRatio(10, range, 1)).toBe(10);
    expect(stepRatio(null, { ...range, default: 0 }, -1)).toBe(9.5);
  });
  it('logging out clears the places and the result, keeps the basket', () => {
    expect(LOGOUT_PATCH).toEqual({ location: null, recentLocations: [], last: null, lastRequestKey: null, clubs: [] });
    expect('basket' in LOGOUT_PATCH).toBe(false);
  });
  it('the note after signing up or in names what was carried over', () => {
    expect(signedInNote('register', {})).toContain('החשבון נוצר');
    expect(signedInNote('login', {})).toBe('התחברתם. ההעדפות שלכם נטענו.');
    expect(signedInNote('login', { merged: { baskets: 2, preferences: true } })).toBe('התחברתם. 2 סלים והעדפות מהמכשיר הזה צורפו לחשבון.');
    expect(signedInNote('login', { merged: { baskets: 0, preferences: true } })).toBe('התחברתם. העדפות מהמכשיר הזה צורפו לחשבון.');
  });
  it('enables sign-in for an e-mail and a password of 8+ characters', () => {
    expect(canSubmitCredentials('a@b.co', '12345678')).toBe(true);
    expect(canSubmitCredentials('a@b', '12345678')).toBe(false);
    expect(canSubmitCredentials('a@b.co', '1234567')).toBe(false);
  });
});
