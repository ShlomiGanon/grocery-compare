import type { CompareOption, UnlocatedOption } from '@grocery/shared';

const money = (n: number) => `₪${n.toFixed(2).replace(/\.00$/, '')}`;
const km = (n: number) => `${n.toFixed(1).replace(/\.0$/, '')} ק"מ`;

/** Sort by score (ties: total, then distance), assign ranks, keep top N, write explanations. */
export function rankOptions(options: CompareOption[], topN: number): CompareOption[] {
  const sorted = [...options].sort(
    (a, b) => a.score - b.score || a.finalTotal - b.finalTotal || a.distanceKm - b.distanceKm || a.store.id.localeCompare(b.store.id),
  );
  const top = sorted.slice(0, topN);
  top.forEach((o, i) => {
    o.rank = i + 1;
    o.explanation = explain(o, top[0], i === 0 ? top[1] : undefined);
  });
  return top;
}

/** city-level stores have no real position inside the city: never quote a precise distance for them */
const approx = (o: CompareOption) => o.store.locationPrecision === 'city';

export function explain(o: CompareOption, best: CompareOption, runnerUp?: CompareOption): string {
  const parts: string[] = [];
  if (o.rank === 1) {
    parts.push(`הבחירה המשתלמת ביותר: סל ב-${money(o.finalTotal)}, ${approx(o) ? `ב${o.store.city || 'עיר'} (מיקום משוער)` : `${km(o.distanceKm)} מהמיקום שלך`}.`);
    if (runnerUp) {
      const d = runnerUp.score - o.score;
      parts.push(d > 0.005 ? `ציון טוב ב-${money(d)} מהאפשרות הבאה (${runnerUp.store.chainName}).` : `שוויון בציון מול ${runnerUp.store.chainName}.`);
    }
  } else {
    const dTotal = o.finalTotal - best.finalTotal;
    const dKm = o.distanceKm - best.distanceKm;
    const why: string[] = [];
    if (dTotal > 0.005) why.push(`סל יקר ב-${money(dTotal)}`);
    else if (dTotal < -0.005) why.push(`סל זול ב-${money(-dTotal)}`);
    if (!approx(o) && !approx(best)) {
      if (dKm > 0.05) why.push(`רחוק ב-${km(dKm)}`);
      else if (dKm < -0.05) why.push(`קרוב ב-${km(-dKm)}`);
    }
    parts.push(`מדורג ${o.rank}º (ציון גבוה ב-${money(o.score - best.score)} מהמוביל)${why.length ? ': ' + why.join(', ') : ''}.`);
  }
  if (o.savings > 0.005) {
    parts.push(`מבצעים חוסכים ${money(o.savings)}${o.clubSavings > 0.005 ? ` (מתוכם ${money(o.clubSavings)} ממועדון)` : ''}.`);
  }
  if (o.unreliableItemCount > 0) parts.push(`${o.unreliableItemCount} מחירים פחות אמינים (לפי שם המוצר או מסניף אחר ברשת).`);
  if (o.staleItemCount > 0) parts.push(`שימו לב: ${o.staleItemCount} מחירים לא עודכנו לאחרונה.`);
  return parts.join(' ');
}

/**
 * Stores whose location is unknown: ranked among themselves by score, which for them is price + the reliability penalty only (no
 * travel cost can be computed), never merged into the main ranking. Explanations say why and compare with the main recommendation.
 */
export function rankUnlocated(options: UnlocatedOption[], bestLocated?: CompareOption): UnlocatedOption[] {
  const sorted = [...options].sort((a, b) => a.score - b.score || a.finalTotal - b.finalTotal || a.store.id.localeCompare(b.store.id));
  sorted.forEach((o, i) => {
    o.rank = i + 1;
    const parts = [`מיקום הסניף לא ידוע (במקור הנתונים אין לו עיר או מיקום), ולכן הוא מדורג לפי מחיר בלבד, בלי עלות נסיעה: סל ב-${money(o.finalTotal)}.`];
    if (bestLocated) {
      const d = o.finalTotal - bestLocated.finalTotal;
      if (d > 0.005) parts.push(`יקר ב-${money(d)} מההמלצה הראשית (${bestLocated.store.chainName}).`);
      else if (d < -0.005) parts.push(`זול ב-${money(-d)} מההמלצה הראשית (${bestLocated.store.chainName}), אך לא ידוע כמה רחוק הוא.`);
      else parts.push(`באותו מחיר כמו ההמלצה הראשית (${bestLocated.store.chainName}).`);
    }
    if (o.savings > 0.005) parts.push(`מבצעים חוסכים ${money(o.savings)}${o.clubSavings > 0.005 ? ` (מתוכם ${money(o.clubSavings)} ממועדון)` : ''}.`);
    if (o.unreliableItemCount > 0) parts.push(`${o.unreliableItemCount} מחירים פחות אמינים (לפי שם המוצר או מסניף אחר ברשת).`);
    if (o.staleItemCount > 0) parts.push(`שימו לב: ${o.staleItemCount} מחירים לא עודכנו לאחרונה.`);
    o.explanation = parts.join(' ');
  });
  return sorted;
}
