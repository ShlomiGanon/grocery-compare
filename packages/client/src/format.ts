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

/** pack size for display: 0.75 kg -> 750 גרם, 0.5 l -> 500 מ״ל */
export function sizeText(s: { value: number; unit: 'kg' | 'l' | 'unit' } | null | undefined): string {
  if (!s) return '';
  if (s.unit === 'kg') return s.value < 1 ? `${num(s.value * 1000)} גרם` : `${num(s.value)} ק״ג`;
  if (s.unit === 'l') return s.value < 1 ? `${num(s.value * 1000)} מ״ל` : `${num(s.value)} ליטר`;
  return `${num(s.value)} יח׳`;
}

/** "street, city" for display; the city is not repeated when the source's address already ends with it ("בעלי המלאכה 3 , נתיבות") */
export const storeAddress = (s: { address?: string | null; city: string }) => {
  const a = (s.address ?? '').replace(/[\s,]+$/, '').trim();
  if (!a) return s.city || 'כתובת לא ידועה';
  const norm = (x: string) => x.replace(/["'״׳-]/g, ' ').replace(/\s+/g, ' ').trim();
  return norm(a).endsWith(norm(s.city)) ? a.replace(/\s+,/g, ',') : `${a}, ${s.city}`;
};

export const dateTime = (iso: string) => {
  try {
    return new Date(iso).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return iso;
  }
};

/** the time alone when it is today ("06:30"), else the date and time */
export const timeOrDateTime = (iso: string, now = new Date()) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString('he-IL', { timeStyle: 'short' }) : dateTime(iso);
};
