import { describe, expect, it } from 'vitest';
import type { CompareOption } from '@grocery/client';
import { fitRegion, mapPins, mapSummary } from './map';

function opt(id: string, rank: number, lat: number, lng: number, distanceKm: number | null = 1): CompareOption {
  return { rank, distanceKm, store: { id, location: { lat, lng } } } as unknown as CompareOption;
}

describe('the results map', () => {
  const user = { lat: 32.08, lng: 34.78 };

  it('pins full baskets with their rank, then partial stores, and never a store with no known location', () => {
    const pins = mapPins([opt('a', 1, 32.09, 34.79), opt('x', 2, 0, 0, null)], [opt('b', 3, 32.07, 34.77)]);
    expect(pins).toEqual([
      { key: 'a', coordinate: { latitude: 32.09, longitude: 34.79 }, label: '1', partial: false },
      { key: 'b', coordinate: { latitude: 32.07, longitude: 34.77 }, label: '3', partial: true },
    ]);
  });

  it('fits the user and every pin with padding', () => {
    const r = fitRegion(user, mapPins([opt('a', 1, 32.12, 34.86)], []));
    expect(r.latitude).toBeCloseTo(32.1);
    expect(r.longitude).toBeCloseTo(34.82);
    expect(r.latitudeDelta).toBeCloseTo(0.06);
    expect(r.longitudeDelta).toBeCloseTo(0.12);
  });

  it('keeps a minimum span around one point', () => {
    const r = fitRegion(user, []);
    expect(r).toEqual({ latitude: 32.08, longitude: 34.78, latitudeDelta: 0.01, longitudeDelta: 0.01 });
  });

  it('says what the map shows, in the web words', () => {
    const pins = mapPins([opt('a', 1, 32.09, 34.79), opt('c', 2, 32.1, 34.8)], [opt('b', 3, 32.07, 34.77)]);
    expect(mapSummary(pins)).toBe('מפה: המיקום שלך ו-2 החנויות עם כל הסל, ועוד 1 חנויות שחסרים בהן מוצרים. פרטי כל חנות ברשימה שאחרי המפה.');
    expect(mapSummary(pins.slice(0, 2))).toBe('מפה: המיקום שלך ו-2 החנויות עם כל הסל. פרטי כל חנות ברשימה שאחרי המפה.');
  });
});
