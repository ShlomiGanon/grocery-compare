import { dateTime, fixed2, type CompareOption, type CompareResponse, type UnlocatedOption } from '@grocery/client';

/** the stores with the whole basket, the ones missing items (always after them, never compared as full totals), and "הכי זול" */
export function splitOptions(last: CompareResponse | null) {
  const full = last?.options.filter((o) => o.complete) ?? [];
  const partial = last?.options.filter((o) => !o.complete) ?? [];
  // "הכי זול": the full basket(s) with the lowest total, whatever the ranking mode
  const min = full.length ? Math.min(...full.map((o) => o.finalTotal)) : null;
  const cheapestIds = new Set(full.filter((o) => o.finalTotal === min).map((o) => o.store.id));
  return { full, partial, cheapestIds };
}

/**
 * The store-detail route parameter: a plain number is an option of the main ranking, "u3" the 4th store with no known location.
 * Anything else, or an index past the end, is null.
 */
export function storeAt(last: CompareResponse | null, param: string | undefined): { option: CompareOption | UnlocatedOption; unlocated: boolean } | null {
  if (!last || !param) return null;
  const m = /^(u?)(\d+)$/.exec(param);
  if (!m) return null;
  const unlocated = m[1] === 'u';
  const option = (unlocated ? last.unlocatedOptions : last.options)[Number(m[2])];
  return option ? { option, unlocated } : null;
}

/** what a screen reader hears when a comparison ends (VoiceOver / TalkBack announcement; same text as the web's live region) */
export function resultsAnnouncement(last: CompareResponse): string {
  const full = last.options.filter((o) => o.complete);
  const best = full.length ? full.reduce((a, b) => (b.finalTotal < a.finalTotal ? b : a)) : null;
  if (best) return `התוצאות עודכנו: ${full.length} חנויות עם כל הסל. הזולה: ${best.store.chainName} ${best.store.name}, ${fixed2(best.finalTotal)} שקלים.`;
  if (last.options.length) return `התוצאות עודכנו: אין חנות עם כל הסל; ${last.options.length} חנויות עם חלק מהסל.`;
  return 'התוצאות עודכנו: לא נמצאו חנויות.';
}

/** which empty or problem state the results show instead of the list (null = the list) */
export type ResultsState = 'stores-loading' | 'still-loading' | 'no-full-basket' | 'nothing-found' | 'no-stores-demo' | 'no-stores-data' | 'no-stores' | 'no-results' | null;
export function resultsState(last: CompareResponse): ResultsState {
  const { meta } = last;
  const full = last.options.filter((o) => o.complete);
  if (meta.storesLoading && last.options.length === 0) return 'stores-loading';
  if (last.partial && last.options.length === 0) return 'still-loading';
  if (full.length === 0 && meta.fullBasket.blockers.length > 0) return 'no-full-basket';
  if (last.options.length === 0 && meta.notFoundNearby.length > 0) return 'nothing-found';
  if (meta.noStoresInRange && meta.provider === 'mock') return 'no-stores-demo';
  if (meta.noStoresInRange && meta.coverage.totalStores === 0) return 'no-stores-data';
  if (meta.noStoresInRange) return 'no-stores';
  if (last.options.length === 0) return 'no-results';
  return null;
}

/** the note under the results when the clubs the user chose changed nothing (never a silent no-op), else null */
export function clubsNote(last: CompareResponse, chosenClubs: number): string | null {
  if (chosenClubs === 0) return null;
  const chains = last.meta.clubs.chains;
  if (chains.length > 0 && chains.every((c) => !c.clubData)) return 'לרשתות שבאזור אין נתוני מועדון במקור המחירים, ולכן המועדונים שבחרתם לא השפיעו על המחירים.';
  if (last.options.length > 0 && last.options.every((o) => o.clubSavings === 0)) return 'המועדונים שבחרתם לא שינו את המחירים כאן: בחנויות שנמצאו אין הנחות מועדון על מוצרי הסל.';
  return null;
}

/**
 * Offline (owner: the last result and the basket): when a comparison cannot reach the server and a saved result exists, that result
 * stays on screen with this note instead of a bare error; null when the error is not about the connection or nothing is saved.
 */
export function offlineNote(errorCode: string | null, last: CompareResponse | null): string | null {
  if (!last || (errorCode !== 'NETWORK' && errorCode !== 'TIMEOUT')) return null;
  return `אין חיבור לשרת. מוצגת התוצאה האחרונה, מ-${dateTime(last.meta.generatedAt)}; היא תתעדכן כשהחיבור יחזור.`;
}

/** below this many club deals a chain's club is described as having few (same threshold and text as the web's clubs settings) */
const FEW_CLUB_DEALS = 20;
export function clubStateSentence(clubDeals: number | undefined): string {
  if (clubDeals === 0) return 'כרגע אין מבצעי מועדון במחירים שהרשת מפרסמת.';
  if (clubDeals !== undefined && clubDeals < FEW_CLUB_DEALS) return `כרגע מעט מבצעי מועדון ברשת (${clubDeals}), ולכן ההשפעה על המחיר קטנה.`;
  return 'מבצעי מועדון של הרשת נכללים במחירים.';
}

/** "₪12" amounts inside the server's sentences (comparison line, explanation), said as "12 שקלים" by VoiceOver / TalkBack */
export const speakable = (text: string) =>
  text.replace(/(?:(?<=^|\s)([+−-]))?₪(\d+(?:\.\d+)?)/g, (_m, sign: string | undefined, n: string) => `${sign === '+' ? 'פלוס ' : sign ? 'מינוס ' : ''}${n} שקלים`);
