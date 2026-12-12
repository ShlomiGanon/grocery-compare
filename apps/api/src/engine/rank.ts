import type { CompareOption, RankingMode, UnlocatedOption } from '@grocery/shared';

const money = (n: number) => `₪${n.toFixed(2).replace(/\.00$/, '')}`;
const km = (n: number) => `${n.toFixed(1).replace(/\.0$/, '')} ק"מ`;
/** the comparison line uses the same km sign as the web UI */
const kmLine = (n: number) => `${n.toFixed(1).replace(/\.0$/, '')} ק״מ`;

/** what the ranking orders by: an evaluated store, or the fast path's priced store before its detail is built */
export interface Rankable {
  store: { id: string; locationPrecision: CompareOption['store']['locationPrecision'] };
  finalTotal: number;
  distanceKm: number;
  score: number;
  complete: boolean;
  missingItems: { length: number };
}

/** city-level stores have no real position inside the city: never quote a precise distance for them */
const approx = (o: Rankable) => o.store.locationPrecision === 'city';

/** the order of one ranking mode; every chain ends in the store id, so the order is fully deterministic */
export function compareByMode(mode: RankingMode): (a: Rankable, b: Rankable) => number {
  const id = (a: Rankable, b: Rankable) => a.store.id.localeCompare(b.store.id);
  if (mode === 'cheapest') return (a, b) => a.finalTotal - b.finalTotal || a.distanceKm - b.distanceKm || a.score - b.score || id(a, b);
  if (mode === 'nearest') return (a, b) => a.distanceKm - b.distanceKm || a.finalTotal - b.finalTotal || a.score - b.score || id(a, b);
  return (a, b) => a.score - b.score || a.finalTotal - b.finalTotal || a.distanceKm - b.distanceKm || id(a, b);
}

/** partial stores: fewest missing items first, then the mode's order (their totals cover different items, so they are never mixed with full ones) */
const comparePartial = (mode: RankingMode) => {
  const byMode = compareByMode(mode);
  return (a: Rankable, b: Rankable) => a.missingItems.length - b.missingItems.length || byMode(a, b);
};

/**
 * The stores `rankOptions` reads beyond their totals: the listed ones (at most topN full and topN partial) and the two references
 * (the cheapest and the nearest precise store). Ranking only these gives the same answer as ranking all of them, so the fast path
 * builds the per-line detail for these alone (Phase 11 Layer 3).
 */
export function storesToDetail<T extends Rankable>(options: readonly T[], topN: number, mode: RankingMode): Set<T> {
  const full = options.filter((o) => o.complete).sort(compareByMode(mode));
  const partial = options.filter((o) => !o.complete).sort(comparePartial(mode));
  const out = new Set<T>([...full.slice(0, topN), ...partial.slice(0, topN)]);
  const cheapest = full.length ? [...full].sort(compareByMode('cheapest'))[0] : [...partial].sort(comparePartial('cheapest'))[0];
  if (cheapest) out.add(cheapest);
  const precise = options.filter((o) => !approx(o));
  if (precise.length) out.add([...precise].sort(compareByMode('nearest'))[0]);
  return out;
}

/**
 * Orders the evaluated stores for one ranking mode: every full-basket store first (the mode's order, at most topN), then the stores
 * with missing items (fewest missing first, then the mode's order, at most topN). Assigns ranks over both groups, the relative
 * figures (vs. the cheapest total and the nearest store) and the Hebrew explanations.
 */
export function rankOptions(options: CompareOption[], topN: number, mode: RankingMode = 'balanced'): CompareOption[] {
  const full = options.filter((o) => o.complete).sort(compareByMode(mode));
  const partial = options.filter((o) => !o.complete).sort(comparePartial(mode));
  const listed = [...full.slice(0, topN), ...partial.slice(0, topN)];
  // references are taken over every evaluated store, not only the listed ones: "the cheapest" is the cheapest there is
  const cheapest = full.length ? [...full].sort(compareByMode('cheapest'))[0] : [...partial].sort(comparePartial('cheapest'))[0];
  const precise = options.filter((o) => !approx(o));
  const nearest = precise.length ? [...precise].sort(compareByMode('nearest'))[0] : undefined;
  const firstFull = listed.find((o) => o.complete);
  listed.forEach((o, i) => {
    o.rank = i + 1;
    o.relative = relativeTo(o, cheapest, nearest);
    o.comparisonLine = comparisonLine(o, cheapest, nearest);
    o.explanation = o.complete
      ? explain(o, listed[0], mode, i === 0 ? listed.find((x, j) => j > 0 && x.complete) : undefined)
      : explainPartial(o, firstFull);
  });
  return listed;
}

/** sum of the line totals of the given products at this store */
const linesTotal = (o: CompareOption, ids: ReadonlySet<string>) => o.items.filter((i) => ids.has(i.productId)).reduce((s, i) => s + i.finalTotal, 0);

/**
 * Total difference vs. the cheapest store. Two full baskets compare their whole totals (basket-level promotions included); when
 * either is partial only the items both carry are compared, so a partial total is never set against a full one.
 */
function relativeTo(o: CompareOption, cheapest: CompareOption, nearest: CompareOption | undefined): CompareOption['relative'] {
  let totalDiff: number;
  let sameItemsOnly = false;
  if (o === cheapest || (o.complete && cheapest.complete)) totalDiff = o.finalTotal - cheapest.finalTotal;
  else {
    sameItemsOnly = true;
    const mine = new Set(o.items.map((i) => i.productId));
    const shared = new Set(cheapest.items.map((i) => i.productId).filter((id) => mine.has(id)));
    totalDiff = linesTotal(o, shared) - linesTotal(cheapest, shared);
  }
  const distanceDiffKm = nearest && !approx(o) ? Math.round((o.distanceKm - nearest.distanceKm) * 100) / 100 : null;
  return { totalDiff: Math.round(totalDiff * 100) / 100, sameItemsOnly, distanceDiffKm };
}

/** "+₪12 מהזול ביותר · +3 ק״מ מהקרוב ביותר": the price vs. the cheapest store, the distance vs. the nearest one */
export function comparisonLine(o: CompareOption, cheapest: CompareOption, nearest: CompareOption | undefined): string {
  const { totalDiff, sameItemsOnly, distanceDiffKm } = o.relative;
  const parts: string[] = [];
  const same = sameItemsOnly ? ' על אותם מוצרים' : '';
  if (o === cheapest) parts.push(o.complete ? 'הזול ביותר' : 'הסכום החלקי הנמוך ביותר');
  else if (sameItemsOnly && !o.items.some((i) => cheapest.items.some((c) => c.productId === i.productId))) parts.push('אין מוצרים משותפים להשוואת מחיר');
  else if (totalDiff > 0.005) parts.push(`+${money(totalDiff)} מהזול ביותר${same}`);
  else if (totalDiff < -0.005) parts.push(`זול ב-${money(-totalDiff)} מהזול ביותר${same}`);
  else parts.push(`באותו מחיר כמו הזול ביותר${same}`);
  if (approx(o)) parts.push('מיקום משוער');
  else if (nearest && distanceDiffKm !== null) parts.push(distanceDiffKm < 0.05 ? 'הקרוב ביותר' : `+${kmLine(distanceDiffKm)} מהקרוב ביותר`);
  return parts.join(' · ');
}

const MODE_FIRST: Record<RankingMode, string> = {
  cheapest: 'הסל המלא הזול ביותר',
  nearest: 'החנות הקרובה ביותר עם הסל המלא',
  balanced: 'הבחירה המשתלמת ביותר',
};
const MODE_ORDER: Record<RankingMode, string> = {
  cheapest: 'לפי מחיר הסל',
  nearest: 'לפי מרחק',
  balanced: 'לפי ציון משוקלל של מחיר ומרחק',
};

export function explain(o: CompareOption, best: CompareOption, mode: RankingMode = 'balanced', runnerUp?: CompareOption): string {
  const parts: string[] = [];
  if (o.rank === 1) {
    parts.push(`${MODE_FIRST[mode]}: סל ב-${money(o.finalTotal)}, ${approx(o) ? `ב${o.store.city || 'עיר'} (מיקום משוער)` : `${km(o.distanceKm)} מהמיקום שלך`}.`);
    if (runnerUp && mode === 'balanced') {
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
    const head = mode === 'balanced' ? `מדורג ${o.rank}º (ציון גבוה ב-${money(o.score - best.score)} מהמוביל)` : `מדורג ${o.rank}º ${MODE_ORDER[mode]}`;
    parts.push(`${head}${why.length ? ': ' + why.join(', ') : ''}.`);
  }
  if (o.savings > 0.005) {
    parts.push(`מבצעים חוסכים ${money(o.savings)}${o.clubSavings > 0.005 ? ` (מתוכם ${money(o.clubSavings)} ממועדון)` : ''}.`);
  }
  if (o.unreliableItemCount > 0) parts.push(`${o.unreliableItemCount} מחירים פחות אמינים (לפי שם המוצר או מסניף אחר ברשת).`);
  if (o.staleItemCount > 0) parts.push(`שימו לב: ${o.staleItemCount} מחירים לא עודכנו לאחרונה.`);
  return parts.join(' ');
}

/** a store with missing items: what is missing, and that its total covers the available items only */
export function explainPartial(o: CompareOption, firstFull: CompareOption | undefined): string {
  const n = o.missingItems.length;
  const parts = [
    `${n === 1 ? 'חסר מוצר אחד' : `חסרים ${n} מוצרים`} מתוך ${o.basketItemCount}: ${o.missingItems.map((m) => m.nameHe).join(', ')}.`,
    `הסכום ${money(o.finalTotal)} הוא רק עבור ${o.items.length} המוצרים הזמינים, ולכן הוא אינו סכום של סל מלא.`,
  ];
  if (firstFull) parts.push(`כל הסל זמין ב${firstFull.store.chainName} (${firstFull.store.name}).`);
  if (o.savings > 0.005) parts.push(`מבצעים חוסכים ${money(o.savings)}${o.clubSavings > 0.005 ? ` (מתוכם ${money(o.clubSavings)} ממועדון)` : ''}.`);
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
    const d = bestLocated ? o.finalTotal - bestLocated.finalTotal : 0;
    if (bestLocated) {
      if (d > 0.005) parts.push(`יקר ב-${money(d)} מההמלצה הראשית (${bestLocated.store.chainName}).`);
      else if (d < -0.005) parts.push(`זול ב-${money(-d)} מההמלצה הראשית (${bestLocated.store.chainName}), אך לא ידוע כמה רחוק הוא.`);
      else parts.push(`באותו מחיר כמו ההמלצה הראשית (${bestLocated.store.chainName}).`);
    }
    if (o.savings > 0.005) parts.push(`מבצעים חוסכים ${money(o.savings)}${o.clubSavings > 0.005 ? ` (מתוכם ${money(o.clubSavings)} ממועדון)` : ''}.`);
    if (o.unreliableItemCount > 0) parts.push(`${o.unreliableItemCount} מחירים פחות אמינים (לפי שם המוצר או מסניף אחר ברשת).`);
    if (o.staleItemCount > 0) parts.push(`שימו לב: ${o.staleItemCount} מחירים לא עודכנו לאחרונה.`);
    o.explanation = parts.join(' ');
    o.relative = { totalDiff: Math.round(d * 100) / 100, sameItemsOnly: false, distanceDiffKm: null };
    o.comparisonLine = [
      !bestLocated ? 'אין המלצה ראשית להשוואה' : d > 0.005 ? `+${money(d)} מההמלצה הראשית` : d < -0.005 ? `זול ב-${money(-d)} מההמלצה הראשית` : 'באותו מחיר כמו ההמלצה הראשית',
      'מרחק לא ידוע',
    ].join(' · ');
  });
  return sorted;
}
