/**
 * Number formatting for display (Phase 8): every number, price and distance through Intl.NumberFormat('he-IL'), never toFixed.
 * Display only: no calculation on prices happens here.
 */
export const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' });
export const ILS_SIGNED = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', signDisplay: 'exceptZero' });
const KM = new Intl.NumberFormat('he-IL', { style: 'unit', unit: 'kilometer', minimumFractionDigits: 1, maximumFractionDigits: 1 });
const NUM = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 });
const FIXED2 = new Intl.NumberFormat('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const plain = (s: string) => s.replace(/[‎‏]/g, '');
/** "12.90 ₪" as plain text (attributes, the count-up copy); in JSX prefer <Money>, which a screen reader reads as "שקלים" */
export const money = (n: number) => plain(ILS.format(n));
/** "1.3 ק״מ" */
export const km = (n: number) => plain(KM.format(n));
/** a plain number, at most 2 decimals */
export const num = (n: number) => plain(NUM.format(n));
/** a number with exactly 2 decimals (the score) */
export const fixed2 = (n: number) => plain(FIXED2.format(n));
