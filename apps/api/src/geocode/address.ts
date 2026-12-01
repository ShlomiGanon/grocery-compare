import { cleanSearch } from '../catalog/registry';

/** Rough bounding box of Israel and the West Bank; a geocoder hit outside it is a wrong homonym, not a match. */
export const IL_BOUNDS = { minLat: 29.3, maxLat: 33.5, minLng: 34.1, maxLng: 35.95 };
export const inIsrael = (p: { lat: number; lng: number }) => p.lat >= IL_BOUNDS.minLat && p.lat <= IL_BOUNDS.maxLat && p.lng >= IL_BOUNDS.minLng && p.lng <= IL_BOUNDS.maxLng;

/**
 * "1 הנשיא" -> "הנשיא 1": about 7% of the live PriceIL addresses put the house number first. Everything downstream expects
 * "street number", and the street used to be cut off entirely (the geocoder got "1, דימונה" and matched anything).
 */
export const numberLast = (a: string) => a.replace(/^\.?(\d+[א-ת]?)\s+([^\d\s,][^,]*)/, (_m, num: string, street: string) => `${street.trim()} ${num}`);

/** street-type prefixes that carry no identity ("רח' הרצל" = "הרצל") */
const STREET_PREFIX = /^(רחוב|רח|שדרות|שד|דרך|כביש)\s+/;

/**
 * Normalized key of a street address: quotes/punctuation/niqqud stripped, final letters folded, street-type prefix removed.
 * Two spellings of the same address share a key, so it is geocoded once. Returns null when the text is not a usable street
 * address (empty, a bare number, or just the city name).
 */
export function addressKey(address: string | null | undefined, city: string | null | undefined): string | null {
  const c = cleanSearch(city ?? '').replace(/[-,.]/g, ' ').replace(/\s+/g, ' ').trim();
  let a = numberLast(cleanSearch(address ?? '').replace(/[-,.|()/]/g, ' ').replace(/\s+/g, ' ').trim());
  a = a.replace(STREET_PREFIX, '');
  if (a.length < 3 || /^\d+$/.test(a) || !/[a-z\u05D0-\u05EA]/.test(a)) return null;
  if (c && (a === c || a.replace(/\u05D5\u05D5/g, '\u05D5') === c.replace(/\u05D5\u05D5/g, '\u05D5'))) return null; // the "address" is just the city
  return `${a}, ${c}`;
}

/**
 * free-text query for a geocoder. No ", ישראל" suffix: the geocoder is already limited to Israel and the West Bank, and the suffix
 * steers towns in Judea and Samaria (filed under another country in OpenStreetMap) to same-named streets inside Israel.
 */
export const addressQuery = (address: string, city: string) => `${streetForGeocoding(address, city)}, ${city.trim()}`;

/**
 * The street + house number a geocoder understands, from the messy text stores deliver ("שד' הנשיאים 1", "רחוב ז'בוטינסקי 7",
 * "העצמאות 65 פינת בן גוריון", "כישור 22, חולון, ישראל"): street-type abbreviations, a repeated city/country and anything after
 * the house number are dropped. Text without a number (e.g. "מתחם ביג") is kept as is.
 */
export function streetForGeocoding(address: string, city: string): string {
  let a = address.replace(/[\u05F3\u2019`]/g, "'").replace(/[\u05F4\u201C\u201D]/g, '"').replace(/\s+/g, ' ').trim();
  a = a.replace(/,?\s*ישראל\s*$/, '');
  const c = city.trim();
  if (c && a.endsWith(c) && a.length > c.length) a = a.slice(0, a.length - c.length).replace(/[,\s]+$/, ''); // "כישור 22, חולון" in the city "חולון"
  a = numberLast(a);
  a = a.replace(/^(רחוב|רח'|רח|שדרות|שד')\s+/, '');
  const m = /^(.*?\d+[\u05D0-\u05EA]?)(?=[\s,]|$)/.exec(a);
  return (m ? m[1] : a).replace(/,\s*$/, '').trim();
}
