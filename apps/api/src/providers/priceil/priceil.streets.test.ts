import { describe, expect, it } from 'vitest';
import { CityResolver, OfficialStreets, streetKey } from './cities';

/**
 * Stores with a street address but no city, no locality code and nothing in the name (≈40 in the live feed, Nov 2026). The official
 * street list (data.gov.il, scripts/build-streets.mjs) gives the towns that have the street; a second, independent signal must agree.
 * Every case below is a real record.
 */
const streets = new OfficialStreets({
  '6400': 'שער הים|כצנלסון', // הרצליה
  '70': 'שער הים|כצנלסון', // אשדוד
  '3000': 'ים סוף|ארץ חפץ', // ירושלים
  '3641': 'ארץ חפץ', // שילה
  '5000': 'ים סוף|דיזנגוף', // תל אביב - יפו
  '2560': 'החוצבים', // ערד
});
const known = (city: string, zipcode: string | null, chainId = 'other') => ({ city, storeName: 'x', address: 'x', zipcode, chainId });

describe('streetKey', () => {
  it('reduces an address to the street name: street-type word, house number (before or after) and the rest dropped', () => {
    expect(streetKey("שד' משה דיין 160")).toBe(streetKey('משה דיין'));
    expect(streetKey("1 רח' הרצל")).toBe(streetKey('הרצל'));
    expect(streetKey('הפסגה 39 39')).toBe(streetKey('הפסגה'));
    expect(streetKey('בן יהודה 130 פינת בן גוריון')).toBe(streetKey('בן יהודה'));
    expect(streetKey('ככר דיזנגוף')).not.toBe(streetKey('דיזנגוף'));
    expect(streetKey('12')).toBeNull();
    expect(streetKey('')).toBeNull();
  });
});

describe('a store with only a street address is placed by the official street list plus a second signal', () => {
  // the feed's Herzliya and Ashdod stores teach the postcode REGIONS 466* (Herzliya) and 77* (Ashdod)
  const herzliya = [known('הרצליה', '4661101'), known('הרצליה', '4662202'), known('אשדוד', '7701101'), known('אשדוד', '7702202')];

  it('postcode region: "שער הים 10" exists in Herzliya and Ashdod, postcode 466xxxx is Herzliya (Carrefour City Nof Yam)', () => {
    const store = { city: null, storeName: 'קרפור סיטי נוף ים (4160)', address: '10 שער הים', zipcode: '4660610' };
    const r = new CityResolver([...herzliya, store], undefined, streets);
    expect(r.resolveDetailed(store)).toEqual({ city: 'הרצליה', source: 'street' });
  });

  it("the chain's own towns when there is no postcode: Zol Ubegadol is a Jerusalem chain, \"ארץ חפץ\" is also a street in Shilo", () => {
    const chain = [known('ירושלים', null, 'zol'), known('ירושלים', null, 'zol'), known('ירושלים', null, 'zol')];
    const store = { city: null, storeName: 'ארץ חפץ', address: 'ארץ חפץ 106', zipcode: null, chainId: 'zol' };
    expect(new CityResolver([...chain, store], undefined, streets).resolveDetailed(store)).toEqual({ city: 'ירושלים', source: 'street' });
  });

  it('a street that exists in only one town is NOT enough on its own ("שדרות החוצבים" is in Arad; the store is in Mevaseret Zion)', () => {
    const store = { city: null, storeName: 'סופר-פארם קניון מבשרת', address: 'שדרות החוצבים 10', zipcode: null, chainId: 'sp' };
    expect(new CityResolver([store], undefined, streets).resolveDetailed(store)).toBeNull();
  });

  it('two signals that do not single out one town leave the store unplaced', () => {
    // "ים סוף" is in Jerusalem and Tel Aviv, and the chain has stores in both
    const chain = [known('ירושלים', null, 'c'), known('ירושלים', null, 'c'), known('תל אביב - יפו', null, 'c'), known('תל אביב - יפו', null, 'c')];
    const store = { city: null, storeName: 'x', address: 'ים סוף 17', zipcode: null, chainId: 'c' };
    expect(new CityResolver([...chain, store], undefined, streets).resolveDetailed(store)).toBeNull();
    // a postcode region that has none of the street's towns: unplaced, the chain's towns are not consulted instead
    const z = { city: null, storeName: 'x', address: '10 שער הים', zipcode: '9100000' };
    const jlm = [known('ירושלים', '9101001'), known('ירושלים', '9102002')];
    expect(new CityResolver([...herzliya, ...jlm, z], undefined, streets).resolveDetailed(z)).toBeNull();
  });

  it('never overrides a city field, a locality code or a city named in the store name', () => {
    const named = { city: null, storeName: 'שופרסל דיל אשדוד', address: '10 שער הים', zipcode: null };
    expect(new CityResolver([...herzliya, named], undefined, streets).resolveDetailed(named)?.source).toBe('name');
  });

  it('the bundled official list is loaded by default and covers the real cases', () => {
    const real = new OfficialStreets();
    expect(real.citiesWith('ארלוזורוב 149').has('תל אביב - יפו')).toBe(true);
    expect(real.citiesWith('שער הים').has('הרצליה')).toBe(true);
    expect(real.citiesWith('רחוב שאינו קיים בשום מקום 3').size).toBe(0);
  });
});
