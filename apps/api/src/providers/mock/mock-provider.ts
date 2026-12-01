import type { Club } from '@grocery/shared';
import type { SourceItem } from '../../catalog/registry';
import type { Promo } from '../../engine/types';
import type { ChainInfo, PriceProvider, ProviderStore, SourcePromo, SourceQuote } from '../price-provider';

/**
 * Deterministic mock data source with realistic Hebrew product names, ~8 cities × 6 chains of
 * branches, per-chain price levels, missing items, stale prices, and promos that exercise the
 * engine (mix-and-match, overlapping promos, club-only, min-purchase, basket-level, expired).
 * All barcodes are SAMPLE values. Not real price data.
 */

function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

type Raw = { gtin?: string; name: string; brand?: string; cat: string; size?: [number, 'kg' | 'l' | 'unit']; price: number; weighted?: boolean };

const RAW: Raw[] = [
  { gtin: '7290000100011', name: 'חלב טרי 3% 1 ליטר', brand: 'תנובה', cat: 'dairy', size: [1, 'l'], price: 6.4 },
  { gtin: '7290000100028', name: 'חלב 1% 1 ליטר', brand: 'תנובה', cat: 'dairy', size: [1, 'l'], price: 6.4 },
  { gtin: '7290000100035', name: "קוטג' 5% 250 גרם", brand: 'תנובה', cat: 'dairy-small', size: [0.25, 'kg'], price: 6.2 },
  { gtin: '7290000100042', name: 'יוגורט טבעי 200 גרם', brand: 'שטראוס', cat: 'dairy-small', size: [0.2, 'kg'], price: 4.9 },
  { gtin: '7290000100059', name: 'שמנת מתוקה 250 מ"ל', brand: 'תנובה', cat: 'dairy-small', size: [0.25, 'l'], price: 7.1 },
  { gtin: '7290000100066', name: 'גבינה צהובה עמק 200 גרם', brand: 'תנובה', cat: 'cheese', size: [0.2, 'kg'], price: 14.5 },
  { gtin: '7290000100073', name: 'ביצים L תריסר', brand: 'מהדרין', cat: 'eggs', size: [12, 'unit'], price: 13.9 },
  { gtin: '7290000100080', name: 'חמאה 200 גרם', brand: 'תנובה', cat: 'dairy', size: [0.2, 'kg'], price: 9.9 },
  { gtin: '7290000200017', name: 'לחם אחיד פרוס', brand: 'אנג\'ל', cat: 'bakery', size: [0.75, 'kg'], price: 7.6 },
  { gtin: '7290000200024', name: 'פיתות 10 יחידות', brand: 'אנג\'ל', cat: 'bakery', size: [10, 'unit'], price: 9.5 },
  { gtin: '7290000300014', name: 'אורז בסמטי 1 ק"ג', brand: 'סוגת', cat: 'pantry', size: [1, 'kg'], price: 12.5 },
  { gtin: '7290000300021', name: 'פסטה ספגטי 500 גרם', brand: 'אסם', cat: 'pantry', size: [0.5, 'kg'], price: 6.3 },
  { gtin: '7290000300038', name: 'קמח לבן 1 ק"ג', brand: 'סוגת', cat: 'pantry', size: [1, 'kg'], price: 5.4 },
  { gtin: '7290000300045', name: 'סוכר 1 ק"ג', brand: 'סוגת', cat: 'pantry', size: [1, 'kg'], price: 6.7 },
  { gtin: '7290000300052', name: 'שמן קנולה 1 ליטר', brand: 'יד מרדכי', cat: 'oil', size: [1, 'l'], price: 11.9 },
  { gtin: '7290000300069', name: 'טונה בשמן 4 יחידות', brand: 'סטארקיסט', cat: 'canned', size: [4, 'unit'], price: 17.9 },
  { gtin: '7290000300076', name: 'קפה נמס 200 גרם', brand: 'עלית', cat: 'coffee', size: [0.2, 'kg'], price: 26.9 },
  { gtin: '7290000400011', name: 'קולה 1.5 ליטר', brand: 'קוקה קולה', cat: 'drinks', size: [1.5, 'l'], price: 8.9 },
  { gtin: '7290000400028', name: 'מים מינרליים 1.5 ליטר', brand: 'נביעות', cat: 'water', size: [1.5, 'l'], price: 3.9 },
  { gtin: '7290000400035', name: 'מיץ תפוזים 1 ליטר', brand: 'פרימור', cat: 'drinks', size: [1, 'l'], price: 10.5 },
  { gtin: '7290000500018', name: 'נייר טואלט 32 גלילים', brand: 'לילי', cat: 'cleaning-paper', size: [32, 'unit'], price: 38.9 },
  { gtin: '7290000500025', name: 'אבקת כביסה 3 ק"ג', brand: 'אריאל', cat: 'cleaning', size: [3, 'kg'], price: 36.9 },
  { gtin: '7290000500032', name: 'נוזל כלים 750 מ"ל', brand: 'פיירי', cat: 'cleaning', size: [0.75, 'l'], price: 9.9 },
  { gtin: '7290000600015', name: 'במבה 80 גרם', brand: 'אסם', cat: 'snacks', size: [0.08, 'kg'], price: 5.4 },
  { gtin: '7290000600022', name: 'שוקולד חלב 100 גרם', brand: 'עלית', cat: 'snacks', size: [0.1, 'kg'], price: 8.2 },
  { name: 'עגבניות', cat: 'produce', price: 6.5, weighted: true },
  { name: 'מלפפונים', cat: 'produce', price: 5.5, weighted: true },
  { name: 'בננות', cat: 'produce', price: 7.9, weighted: true },
  { name: 'תפוחי אדמה', cat: 'produce', price: 4.5, weighted: true },
  { name: 'בצל יבש', cat: 'produce', price: 3.9, weighted: true },
  { name: 'גזר', cat: 'produce', price: 4.2, weighted: true },
  { name: 'תפוחים', cat: 'produce', price: 9.9, weighted: true },
  { name: 'לימונים', cat: 'produce', price: 8.5, weighted: true },
];

const rawIdx = (n: string) => RAW.findIndex((r) => r.name.includes(n));
/** The chain's own item code for a raw product (chains use unrelated code schemes). */
const codeOf = (chainId: string, i: number) => `${chainId.slice(0, 3).toUpperCase()}-${1000 + i * 7}`;
const parseIdx = (chainId: string, code: string) => {
  const n = Number(code.split('-')[1]);
  return code.startsWith(chainId.slice(0, 3).toUpperCase() + '-') && (n - 1000) % 7 === 0 ? (n - 1000) / 7 : -1;
};
/** Chains name the same item differently — exactly what the registry has to cope with. */
const PRODUCE_NAMES: Record<string, Record<string, string>> = {
  עגבניות: { rami_levy: 'עגבנייה', victory: 'עגבניות ארוז', yochananof: 'עגבנייה טרייה', osher_ad: 'עגבניות במשקל' },
  מלפפונים: { rami_levy: 'מלפפון', yochananof: 'מלפפונים טריים', mega: 'מלפפון ארוז' },
  'תפוחי אדמה': { rami_levy: 'תפוח אדמה', victory: 'תפוחי-אדמה', osher_ad: 'תפוחי אדמה במשקל' },
  בננות: { victory: 'בננה', yochananof: 'בננות טריות' },
};
const nameFor = (chainId: string, r: Raw) =>
  r.weighted ? (PRODUCE_NAMES[r.name]?.[chainId] ?? r.name) : ['victory', 'mega'].includes(chainId) && r.brand ? `${r.brand} ${r.name}` : r.name;
const BASE_PRICE = new Map(RAW.map((r, i) => [i, r.price]));

const CHAINS: Array<ChainInfo & { factor: number }> = [
  { id: 'shufersal', nameHe: 'שופרסל', factor: 1.0 },
  { id: 'rami_levy', nameHe: 'רמי לוי', factor: 0.9 },
  { id: 'victory', nameHe: 'ויקטורי', factor: 1.03 },
  { id: 'yochananof', nameHe: 'יוחננוף', factor: 0.97 },
  { id: 'osher_ad', nameHe: 'אושר עד', factor: 0.88 },
  { id: 'mega', nameHe: 'מגה', factor: 1.06 },
];

const CLUBS: Club[] = [
  { id: 'shufersal_club', chainId: 'shufersal', nameHe: 'מועדון שופרסל (דמו)' },
  { id: 'victory_club', chainId: 'victory', nameHe: 'מועדון ויקטורי (דמו)' },
  { id: 'mega_club', chainId: 'mega', nameHe: 'מועדון מגה (דמו)' },
];

const CITIES = [
  { n: 'תל אביב-יפו', lat: 32.0809, lng: 34.7806 },
  { n: 'רמת גן', lat: 32.0684, lng: 34.8248 },
  { n: 'גבעתיים', lat: 32.0714, lng: 34.8127 },
  { n: 'חולון', lat: 32.0158, lng: 34.7874 },
  { n: 'פתח תקווה', lat: 32.0841, lng: 34.8878 },
  { n: 'ירושלים', lat: 31.7683, lng: 35.2137 },
  { n: 'חיפה', lat: 32.794, lng: 34.9896 },
  { n: 'באר שבע', lat: 31.253, lng: 34.7915 },
];
const STREETS = ['הרצל', 'ויצמן', 'ביאליק', 'רוטשילד', 'אלנבי', 'ז׳בוטינסקי', 'סוקולוב', 'הנשיא', 'בן גוריון', 'הגפן'];

export interface MockOptions {
  now?: () => Date;
  /** chains whose price/promo calls throw (to test partial failures) */
  failChains?: string[];
}

export class MockPriceProvider implements PriceProvider {
  readonly name = 'mock';
  private readonly now: () => Date;
  private readonly fail: Set<string>;
  private readonly stores: ProviderStore[];

  constructor(opts: MockOptions = {}) {
    this.now = opts.now ?? (() => new Date());
    this.fail = new Set(opts.failChains ?? []);
    this.stores = [];
    for (const c of CHAINS)
      for (const city of CITIES) {
        if (hash01(`${c.id}|${city.n}|exists`) < 0.15) continue;
        const copies = hash01(`${c.id}|${city.n}|two`) < 0.35 ? 2 : 1;
        for (let k = 0; k < copies; k++) {
          const key = `${c.id}|${city.n}|${k}`;
          this.stores.push({
            id: `${c.id}:${this.stores.length + 1}`,
            chainId: c.id,
            name: `${c.nameHe} ${city.n}${copies > 1 ? ' ' + (k + 1) : ''}`,
            address: `${STREETS[Math.floor(hash01(key + 's') * STREETS.length)]} ${1 + Math.floor(hash01(key + 'n') * 90)}`,
            city: city.n,
            lat: city.lat + (hash01(key + 'a') - 0.5) * 0.04,
            lng: city.lng + (hash01(key + 'b') - 0.5) * 0.04,
          });
        }
      }
  }

  async listChains() { return CHAINS.map(({ id, nameHe }) => ({ id, nameHe })); }
  async listClubs() { return CLUBS; }
  async listStores() { return this.stores; }

  async listCatalog(): Promise<SourceItem[]> {
    return CHAINS.flatMap((c) =>
      RAW.map((r, i) => ({
        chainId: c.id,
        itemCode: codeOf(c.id, i),
        gtin: r.gtin ?? null,
        nameHe: nameFor(c.id, r),
        brand: r.brand ?? null,
        category: r.cat,
        size: r.size ? { value: r.size[0], unit: r.size[1] } : null,
        isWeighted: !!r.weighted,
      })),
    );
  }

  async getPrices(chainId: string, storeIds: string[], itemCodes: string[]): Promise<SourceQuote[]> {
    if (this.fail.has(chainId)) throw new Error(`mock: chain ${chainId} unavailable`);
    const chain = CHAINS.find((c) => c.id === chainId);
    if (!chain) return [];
    const now = this.now().getTime();
    const out: SourceQuote[] = [];
    for (const sid of storeIds) {
      for (const pid of itemCodes) {
        const idx = parseIdx(chainId, pid);
        const base = BASE_PRICE.get(idx);
        if (base === undefined) continue;
        if (hash01(`${sid}|${pid}|missing`) < 0.06) continue; // not stocked
        const jitter = 0.97 + hash01(`${sid}|${pid}|j`) * 0.06;
        const price = Math.round(base * chain.factor * jitter * 10) / 10;
        // osher_ad publishes slowly: half its prices are ~4 days old
        const slow = chainId === 'osher_ad' && hash01(`${sid}|${pid}|age`) < 0.5;
        const ageH = slow ? 90 + hash01(`${sid}|${pid}|h`) * 30 : hash01(`${sid}|${pid}|h`) * 30;
        out.push({ storeId: sid, itemCode: pid, price, priceUpdatedAt: new Date(now - ageH * 3_600_000) });
      }
    }
    return out;
  }

  async getPromotions(chainId: string, storeIds: string[], itemCodes: string[]): Promise<SourcePromo[]> {
    if (this.fail.has(chainId)) throw new Error(`mock: chain ${chainId} unavailable`);
    const wanted = new Set(itemCodes);
    const promos = this.chainPromos(chainId).filter((p) => p.scope === 'basket' || p.productIds.some((id) => wanted.has(id)));
    return storeIds.flatMap((storeId) => promos.map((promo) => ({ storeId, promo })));
  }

  private chainPromos(chainId: string): Promo[] {
    const now = this.now().getTime();
    const d = (days: number) => new Date(now + days * 86_400_000);
    const w = { startsAt: d(-7), endsAt: d(7) };
    const byName = (n: string) => codeOf(chainId, rawIdx(n));
    const small = [byName("קוטג'"), byName('יוגורט'), byName('שמנת')];
    const cleaning = [byName('אבקת כביסה'), byName('נוזל כלים')];
    const produce = RAW.map((r, i) => (r.weighted ? codeOf(chainId, i) : null)).filter((c): c is string => !!c);
    switch (chainId) {
      case 'shufersal':
        return [
          { ...w, id: 'shufersal:dairy3', label: '3 מוצרי חלב קטנים ב-15 ₪', scope: 'item', rule: 'bundle', productIds: small, quantity: 3, price: 15 },
          { ...w, id: 'shufersal:clean-club', label: '20% הנחה על ניקיון (חברי מועדון)', scope: 'item', rule: 'percent', productIds: cleaning, percent: 20, clubId: 'shufersal_club' },
          { startsAt: d(-30), endsAt: d(-2), id: 'shufersal:expired', label: 'מבצע שפג תוקפו', scope: 'item', rule: 'percent', productIds: [byName('קולה')], percent: 50 },
        ];
      case 'rami_levy':
        return [
          { ...w, id: 'rami:bamba', label: '2 במבה ב-9 ₪', scope: 'item', rule: 'bundle', productIds: [byName('במבה')], quantity: 2, price: 9 },
          { ...w, id: 'rami:basket', label: '20 ₪ הנחה בקנייה מעל 300 ₪', scope: 'basket', rule: 'basket_fixed', amount: 20, minPurchase: 300 },
        ];
      case 'victory':
        return [
          { ...w, id: 'victory:dairy3', label: '3 מוצרי חלב קטנים ב-14 ₪', scope: 'item', rule: 'bundle', productIds: small, quantity: 3, price: 14 },
          { ...w, id: 'victory:yogurt', label: '25% הנחה על יוגורט', scope: 'item', rule: 'percent', productIds: [byName('יוגורט')], percent: 25 },
          { ...w, id: 'victory:snacks-club', label: '15% על חטיפים (חברי מועדון)', scope: 'item', rule: 'percent', productIds: [byName('במבה'), byName('שוקולד')], percent: 15, clubId: 'victory_club' },
        ];
      case 'yochananof':
        return [
          { ...w, id: 'yoch:pantry2', label: '2 מוצרי מזווה ב-15 ₪', scope: 'item', rule: 'bundle', productIds: [byName('פסטה'), byName('אורז'), byName('קמח')], quantity: 2, price: 15 },
        ];
      case 'osher_ad':
        return [
          { ...w, id: 'osher:produce', label: '10% על פירות וירקות בקנייה מעל 100 ₪', scope: 'item', rule: 'percent', productIds: produce, percent: 10, minPurchase: 100 },
        ];
      case 'mega':
        return [
          { ...w, id: 'mega:club5', label: '5% על כל הסל (חברי מועדון, מעל 200 ₪)', scope: 'basket', rule: 'basket_percent', percent: 5, minPurchase: 200, clubId: 'mega_club' },
          { ...w, id: 'mega:eggs', label: '2 קרטוני ביצים ב-25 ₪', scope: 'item', rule: 'bundle', productIds: [byName('ביצים')], quantity: 2, price: 25 },
        ];
      default:
        return [];
    }
  }
}
