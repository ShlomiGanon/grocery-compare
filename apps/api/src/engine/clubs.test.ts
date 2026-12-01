import { describe, expect, it } from 'vitest';
import { applyClubPricing } from './clubs';
import type { Promo } from './types';

const window = { startsAt: new Date('2026-01-01'), endsAt: new Date('2027-01-01') };
const publicPromo: Promo = { id: 'p', label: 'public 10%', scope: 'item', rule: 'percent', productIds: ['a'], percent: 10, ...window };
const clubPromo: Promo = { id: 'c', label: 'club 20%', scope: 'item', rule: 'percent', productIds: ['a'], percent: 20, clubId: 'club-1', ...window };
const otherClub: Promo = { id: 'o', label: 'other club', scope: 'basket', rule: 'basket_percent', percent: 5, clubId: 'club-2', ...window };

describe('applyClubPricing: the one place that decides which club pricing counts', () => {
  it('a member of a chain with club data gets that club\'s promotions; public ones always count', () => {
    const r = applyClubPricing([publicPromo, clubPromo, otherClub], { chainHasClubData: true, userClubs: new Set(['club-1']) });
    expect(r.promos.map((p) => p.id)).toEqual(['p', 'c']);
    expect(r.ignoredClubPromos).toBe(1);
  });

  it('not a member: no club promotion counts', () => {
    expect(applyClubPricing([publicPromo, clubPromo], { chainHasClubData: true, userClubs: new Set() }).promos.map((p) => p.id)).toEqual(['p']);
  });

  it('a chain without club data never has a price changed by a club, whatever the user ticked', () => {
    const r = applyClubPricing([publicPromo, clubPromo, otherClub], { chainHasClubData: false, userClubs: new Set(['club-1', 'club-2']) });
    expect(r.promos.map((p) => p.id)).toEqual(['p']);
    expect(r.ignoredClubPromos).toBe(2);
  });
});
