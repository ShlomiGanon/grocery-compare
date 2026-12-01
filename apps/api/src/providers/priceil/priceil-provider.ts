import type { Club } from '@grocery/shared';
import { cleanSearch, type SourceItem } from '../../catalog/registry';
import type { BasketCompareRow, BasketPriceProvider, BasketRef, BasketTotal, ChainInfo, ProviderStore, SourceCallOptions, SourcePromo, SourceQuote } from '../price-provider';
import { CityResolver } from './cities';
import { parseSize, type Size } from '../normalize/size';
import { sizeFromFields } from '../normalize/size-fields';
import { PriceIlClient, PriceIlError, type ClientLog } from './client';

/* ------------------------------ wire types (PriceIL docs) ------------------------------ */

interface WireChain { chainId: string; chainName: string | null; storeCount?: number }
interface WireStore {
  id: number;
  chainId: string;
  /** the chain's own branch number (as in the price-transparency files), not unique across chains */
  storeId?: string | null;
  subchainName?: string | null;
  storeName?: string | null;
  address?: string | null;
  city?: string | null;
  latitude?: string | number | null;
  longitude?: string | number | null;
  zipcode?: string | null;
  /** price-transparency store type: 1 = physical, 2 = online only, 3 = physical + online, 0 = head office / logistics */
  storeType?: number | null;
  lastUpdateDate?: string | null;
  chain?: { chainId: string; chainName: string | null } | null;
}
interface WireStoresPage { items: WireStore[]; total: number; page: number; limit: number }
interface WireProduct {
  itemCode: string;
  itemName: string;
  manufacturerName?: string | null;
  isWeighted?: boolean | null;
  quantity?: string | null;
  unitQty?: string | null;
  unitOfMeasure?: string | null;
  qtyInPackage?: number | string | null;
}
interface WireGroup { id: number; name: string; products: Array<WireProduct & { groupId?: number }> }
interface WireGroupsPage { bestMatch: WireGroup | null; allOthers: WireGroup[]; total: number; page: number; limit: number }
interface WireCompareRow { storeId: number; storeName?: string; chain?: string; city?: string | null; address?: string | null; total: number | string; found: number; missing: string[] }
interface WireTotal extends WireCompareRow { items: Array<{ name?: string; itemCode: string; price: number | string; fallback: string | null }> }

/* ------------------------------ helpers ------------------------------ */

export const PRICEIL_CHAIN = 'priceil';
export const groupCode = (id: number | string) => `g:${id}`;
export const barcodeCode = (barcode: string) => `b:${barcode}`;

/** "5.90" | 5.9 -> 5.9; anything else (null, "", "abc", NaN, Infinity) -> null */
export function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Valid WGS84 coordinates, not the (0,0) placeholder. PriceIL delivers them as decimal STRINGS (or null). */
export function parseCoordinates(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const a = toNumber(lat);
  const b = toNumber(lng);
  if (a === null || b === null) return null;
  if (Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  if (a === 0 && b === 0) return null;
  return { lat: a, lng: b };
}

/** City values like "10018" (a code) or "unknown" / "" cannot be geocoded. */
export function usableCity(city: string | null | undefined): string | null {
  const c = (city ?? '').replace(/["'״׳]/g, '').replace(/\s*-\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (!c || /^\d+$/.test(c) || /^(unknown|null|undefined|n\/a)$/i.test(c)) return null;
  return c;
}

/**
 * Many PriceIL stores have no usable city field but name the city in the store name or address
 * ("... עין גנים 65 פתח תקווה"). Find the longest known city name (a city that appears in the same data set) as whole words.
 */
export function inferCity(text: string, knownCities: string[]): string | null {
  const norm = (s: string) => s.replace(/["'״׳]/g, '').replace(/[-,.|/()]/g, ' ').replace(/וו/g, 'ו').replace(/\s+/g, ' ').trim(); // תקווה = תקוה
  const hay = ` ${norm(text)} `;
  let best: string | null = null;
  for (const c of knownCities) {
    if (c.length < 3 || (best && c.length <= best.length)) continue;
    if (hay.includes(` ${norm(c)} `)) best = c;
  }
  return best;
}

/**
 * Chains PriceIL delivers without a chain name: Shufersal (7290027600007), and 7290700100008, whose 13 stores are all named
 * "כל בו חצי חינם ..." / "חצי חינם משלוחים" (shown as "רשת 7290700100008" before).
 */
const KNOWN_CHAIN_NAMES: Record<string, string> = {
  '7290027600007': 'שופרסל',
  '7290700100008': 'חצי חינם',
  // ח.כהן סוכנות מזון ומשקאות בע"מ (StoreNext EDI branch directory, storenext.co.il/en/service-support, Nov 2026)
  '7290455000004': 'ח. כהן',
};

/**
 * Branch addresses for records the feed delivers with no address and no city at all, keyed "chainId/storeId" (the chain's own branch
 * number). Only fills EMPTY fields; anything the feed delivers wins. Source: StoreNext EDI branch directory (Nov 2026).
 */
export const KNOWN_STORE_ADDRESSES: Record<string, { address: string; city: string }> = {
  '7290455000004/1': { address: 'בעלי המלאכה', city: 'נתיבות' },
  '7290455000004/45': { address: 'גני טל 1', city: 'נתיבות' },
  '7290455000004/65': { address: 'מנחם בגין', city: 'שדרות' },
  '7290455000004/75': { address: 'הרימון', city: 'נתיבות' }, // "הרימון 429" in the directory: 429 is not a street number in Netivot
};
const withKnownAddress = <T extends { chainId: string; storeId?: string | null; address?: string | null; city?: string | null }>(s: T): T => {
  const known = KNOWN_STORE_ADDRESSES[`${s.chainId}/${s.storeId ?? ''}`];
  if (!known) return s;
  return { ...s, address: s.address?.trim() ? s.address : known.address, city: s.city?.trim() ? s.city : known.city };
};

/**
 * Feed records that are not a shop a customer can walk into: online-only stores, delivery/picking centres, dark stores and head
 * offices. In the live feed (Nov 2026) storeType 2 is exactly the online/pickup records ("שופרסל ONLINE", "חצי חינם משלוחים",
 * "ליקוט נתניה", "הדרים פיקאפ", "וולט מרקט" dark stores) and 0 the "מרכז רשת" / "מרלוג" records; most records have no type at all, so a
 * website as the address or an online/internet store name marks them too. Shown as a nearby branch they send people to a warehouse.
 */
export function isNonPhysicalStore(s: Pick<WireStore, 'storeType' | 'storeName' | 'address'>): boolean {
  if (s.storeType === 2 || s.storeType === 0) return true;
  const name = s.storeName ?? '';
  const address = (s.address ?? '').trim();
  const url = /(https?:\/\/|www\.|\.co\.il|\.com|\.org)/i;
  // a website INSTEAD of an address (not "האורגים http://ww 1", a street with junk appended)
  if (url.test(address) && !/[א-ת]{2,}.*\d|\d.*[א-ת]{2,}/.test(address.replace(url, ''))) return true;
  return /(אונליין|online|אינטרנט|משלוחים|מרלוג|מרכז רשת|מרכז הפצה|קליק וסע)/i.test(name);
}

export const cleanName = (s: string) => s.replace(/^[\s*!&@.#]+/, '').replace(/\s+/g, ' ').trim();

/**
 * PriceIL's name search returns loosely matching groups in alphabetical order. Rank them: groups containing every query
 * word as a whole word first, then groups that merely contain every word; within a class prefer groups with more barcodes
 * (wider coverage = sold by more chains), then a name starting with the first word, then shorter names.
 */
export function rankGroups(q: string, groups: WireGroup[]): WireGroup[] {
  const tokens = cleanSearch(q).split(' ').filter(Boolean);
  const scored = groups.map((g) => {
    const name = cleanSearch(g.name);
    const words = name.split(/[\s"'()*\-,.+/%]+/).filter(Boolean);
    const allSub = tokens.every((t) => name.includes(t));
    const allWhole = tokens.every((t) => words.includes(t));
    const starts = tokens.length > 0 && name.startsWith(tokens[0]);
    // match class first (whole-word hits, then substring hits); within a class WIDER COVERAGE wins: groups with more barcodes
    // are sold by more chains, so they are far more likely to be found in the user's stores
    return { g, allSub, cls: (allWhole ? 0 : 1) + (allSub ? 0 : 2), starts: starts ? 0 : 1, len: name.length };
  });
  const pool = scored.some((s) => s.allSub) ? scored.filter((s) => s.allSub) : scored;
  return pool.sort((a, b) => a.cls - b.cls || b.g.products.length - a.g.products.length || a.starts - b.starts || a.len - b.len).map((s) => s.g);
}

const sameSize = (a: Size, b: Size) => a.unit === b.unit && Math.abs(a.value / b.value - 1) <= 0.02;

/**
 * The pack size of a product GROUP, only when it is unambiguous. PriceIL groups often mix pack sizes under one generic name: group 14758
 * "קוקה קולה" holds a 330 ml can, a 12-pack (3.96 l) and three barcodes without size data. Taking the first member's size made the
 * group "3.96 l", and every store whose name-matched item was a 0.5 l bottle at ₪6.90 was then priced ₪54.65 for "the same amount".
 *   - every member has the same size                      -> that size
 *   - the group name states a size no member contradicts  -> the name's size (members without data are that product)
 *   - otherwise (sizes differ, or unknown members and no size in the name) -> null: nothing is normalized by size
 */
export function groupSize(g: { name: string; products: WireProduct[] }): Size | null {
  const sizes = g.products.map((p) => sizeFromFields(p));
  const known = sizes.filter((x): x is Size => x !== null);
  const named = parseSize(g.name);
  if (named) return known.every((k) => sameSize(k, named)) ? named : null;
  if (known.length && known.length === sizes.length && known.every((k) => sameSize(k, known[0]))) return known[0];
  return null;
}

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};
const refKey = (refs: BasketRef[]) => hash([...refs].map((r) => (r.kind === 'group' ? `g${r.id}` : `b${r.code}`)).sort().join(','));
const split = (refs: BasketRef[]) => ({
  groupIds: refs.flatMap((r) => (r.kind === 'group' ? [r.id] : [])),
  barcodes: refs.flatMap((r) => (r.kind === 'barcode' ? [r.code] : [])),
});

export interface PriceIlProviderOptions {
  client: PriceIlClient;
  ttl: { search: number; groups: number; basket: number };
  log?: ClientLog;
  pageSize?: number;
}

/** a store breakdown that failed after all retries is not asked again for this long: it would hold up every comparison until the time budget runs out */
const BREAKDOWN_FAILURE_MS = 60_000;

/**
 * PriceIL provider. PriceIL is a basket-comparison API, not a per-chain price feed, so besides the generic
 * PriceProvider surface (chains, stores) it implements BasketPriceProvider: product-group search, one
 * nationwide basket comparison, and a per-store basket breakdown. It has NO promotion or club data.
 */
export class PriceIlProvider implements BasketPriceProvider {
  readonly name = 'priceil';
  readonly capabilities = { basketCompare: true as const, promotions: false as const, clubs: false as const };
  private snapshot: Promise<{ chains: ChainInfo[]; stores: ProviderStore[]; centres: Map<string, { lat: number; lng: number }> }> | null = null;

  constructor(private o: PriceIlProviderOptions) {}

  /* ---------------------------- chains & stores ---------------------------- */

  async listChains(): Promise<ChainInfo[]> {
    return (await this.load()).chains;
  }
  async listStores(): Promise<ProviderStore[]> {
    return (await this.load()).stores;
  }
  /** forget the memoised chains/stores snapshot (a new sync run re-fetches) */
  resetSnapshot() {
    this.snapshot = null;
  }
  private load() {
    return (this.snapshot ??= this.fetchSnapshot().catch((e) => {
      this.snapshot = null;
      throw e;
    }));
  }

  private async fetchSnapshot() {
    const { client, log } = this.o;
    const wireChains = await client.get<WireChain[]>('/stores/chains');
    const limit = this.o.pageSize ?? 1000;
    const wire: WireStore[] = [];
    for (let page = 1; ; page++) {
      const res = await client.get<WireStoresPage>('/stores', { query: { page, limit } });
      wire.push(...res.items.map(withKnownAddress));
      if (res.items.length === 0 || wire.length >= res.total || page >= 100) break;
    }

    // chain names: the chains endpoint, else the store's nested chain, else a known name, else the most common sub-chain name
    const names = new Map<string, string>();
    for (const c of wireChains) if (c.chainName) names.set(c.chainId, c.chainName);
    const sub = new Map<string, Map<string, number>>();
    for (const s of wire) {
      if (!names.has(s.chainId) && s.chain?.chainName) names.set(s.chainId, s.chain.chainName);
      if (s.subchainName) {
        const m = sub.get(s.chainId) ?? sub.set(s.chainId, new Map()).get(s.chainId)!;
        m.set(s.subchainName, (m.get(s.subchainName) ?? 0) + 1);
      }
    }
    const chainIds = new Set([...wireChains.map((c) => c.chainId), ...wire.map((s) => s.chainId)]);
    for (const id of chainIds) {
      if (names.has(id)) continue;
      const common = [...(sub.get(id) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0];
      names.set(id, KNOWN_CHAIN_NAMES[id] ?? common ?? `רשת ${id}`);
    }
    const chains: ChainInfo[] = [...chainIds].map((id) => ({ id, nameHe: names.get(id)! }));

    // one canonical city per store: official names, CBS locality codes, typos and abbreviations, postcodes, the store's name/address
    const cities = new CityResolver(wire);
    const stores: ProviderStore[] = [];
    const centres = new Map<string, { lat: number; lng: number }>();
    const bySource: Record<string, number> = {};
    let exact = 0, noCoords = 0, noCity = 0, changed = 0, nonPhysical = 0;
    for (const s of wire) {
      if (isNonPhysicalStore(s)) {
        nonPhysical++;
        continue;
      }
      const resolved = cities.resolveDetailed(s);
      const city = resolved?.city ?? null;
      if (!city) noCity++;
      else {
        bySource[resolved!.source] = (bySource[resolved!.source] ?? 0) + 1;
        if (city !== (s.city ?? '').trim()) changed++;
        const c = cities.centre(city);
        if (c) centres.set(city, c);
      }
      const c = parseCoordinates(s.latitude, s.longitude);
      c ? exact++ : noCoords++;
      stores.push({
        id: String(s.id),
        chainId: s.chainId,
        name: cleanName(s.storeName ?? s.subchainName ?? '') || `${names.get(s.chainId)}`,
        address: (s.address ?? '').trim(),
        city: city ?? '',
        // PriceIL delivers coordinates as decimal strings, and in practice as null: the store sync locates such stores
        lat: c?.lat ?? null,
        lng: c?.lng ?? null,
        precision: c ? 'exact' : undefined,
      });
    }
    log?.info(
      { chains: chains.length, stores: stores.length, nonPhysicalSkipped: nonPhysical, exactCoordinates: exact, withoutCoordinates: noCoords, cityBySource: bySource, cityNormalizedOrInferred: changed, withoutCity: noCity, officialCentres: centres.size, postcodePrefixesLearned: cities.learnedPostcodes.size },
      `stores loaded: ${stores.length} (${nonPhysical} online/office records skipped; ${exact} with coordinates, ${noCoords} without; city normalized/inferred for ${changed}, no city for ${noCity})`,
    );
    return { chains, stores, centres };
  }

  /** official centres (CBS list) of the cities the stores are in: the store sync uses them instead of geocoding city names */
  async cityCentres(): Promise<Map<string, { lat: number; lng: number }>> {
    return (await this.load()).centres;
  }

  /** PriceIL has no loyalty-club or promotion data. */
  async listClubs(): Promise<Club[]> {
    return [];
  }
  async getPromotions(): Promise<SourcePromo[]> {
    return [];
  }
  /** PriceIL cannot list its whole catalogue; products enter the registry through search. */
  async listCatalog(): Promise<SourceItem[]> {
    return [];
  }
  async getPrices(): Promise<SourceQuote[]> {
    throw new Error('PriceIL prices are fetched through the basket API (compareBasket / basketTotal), not per chain');
  }

  /* ---------------------------- products ---------------------------- */

  async searchProducts(q: string, limit: number): Promise<SourceItem[]> {
    const text = q.trim();
    if (!text) return [];
    if (/^\d{6,14}$/.test(text)) {
      try {
        const p = await this.o.client.get<WireProduct>(`/products/${encodeURIComponent(text)}`, { cache: { key: `priceil:product:${text}`, ttl: this.o.ttl.groups } });
        return [this.barcodeItem(p)];
      } catch (e) {
        if (e instanceof PriceIlError && e.status === 404) return [];
        throw e;
      }
    }
    const res = await this.o.client.get<WireGroupsPage>('/products/groups', {
      query: { q: text, limit: Math.max(limit * 4, 40) },
      cache: { key: `priceil:groups:${hash(cleanSearch(text))}:${Math.max(limit * 4, 40)}`, ttl: this.o.ttl.search },
    });
    const all = [res.bestMatch, ...res.allOthers].filter((g): g is WireGroup => !!g);
    return rankGroups(text, all).slice(0, limit).map((g) => this.groupItem(g));
  }

  private groupItem(g: WireGroup): SourceItem {
    const first = g.products[0];
    return {
      chainId: PRICEIL_CHAIN,
      itemCode: groupCode(g.id),
      gtin: null,
      nameHe: cleanName(g.name),
      brand: first?.manufacturerName ?? null,
      category: 'misc',
      size: groupSize(g),
      isWeighted: g.products.some((p) => p.isWeighted === true),
      strictIdentity: true,
      extraCodes: g.products.map((p) => barcodeCode(p.itemCode)),
    };
  }
  private barcodeItem(p: WireProduct): SourceItem {
    return {
      chainId: PRICEIL_CHAIN,
      itemCode: barcodeCode(p.itemCode),
      gtin: null,
      nameHe: cleanName(p.itemName),
      brand: p.manufacturerName ?? null,
      category: 'misc',
      size: sizeFromFields(p),
      isWeighted: p.isWeighted === true,
      strictIdentity: true,
    };
  }

  waitForCapacity(reserve: number) {
    return this.o.client.waitForCapacity(reserve);
  }

  requestCount() {
    return this.o.client.stats.network;
  }

  /** GET /products/:barcode (cached): name and pack size from the source's own fields; null when the barcode is unknown (404) */
  private unknownBarcodes = new Set<string>();
  async productDetails(barcode: string, opts: SourceCallOptions = {}) {
    if (this.unknownBarcodes.has(barcode)) return null;
    try {
      const p = await this.o.client.get<WireProduct>(`/products/${encodeURIComponent(barcode)}`, { cache: { key: `priceil:product:${barcode}`, ttl: this.o.ttl.groups }, urgency: opts.urgency });
      return { name: cleanName(p.itemName ?? ''), size: sizeFromFields(p) };
    } catch (e) {
      if (e instanceof PriceIlError && e.status === 404) {
        this.unknownBarcodes.add(barcode);
        return null;
      }
      throw e;
    }
  }

  /* ---------------------------- basket ---------------------------- */

  /** ONE call: totals for every store nationwide that carries at least one item (no quantities, no location filter). */
  async compareBasket(refs: BasketRef[], opts: SourceCallOptions = {}): Promise<BasketCompareRow[]> {
    const rows = await this.o.client.post<WireCompareRow[]>('/basket/compare', split(refs), { cache: { key: `priceil:compare:${refKey(refs)}`, ttl: this.o.ttl.basket }, urgency: opts.urgency });
    return rows.flatMap((r) => {
      const total = toNumber(r.total);
      return total === null ? [] : [{ storeId: String(r.storeId), total, found: r.found, missing: r.missing ?? [] }];
    });
  }

  /** Per-item breakdown for ONE store. `fallback`: null = exact barcode, "name" = matched by name, "chain" = price borrowed from another branch of the chain. */
  async basketTotal(storeId: string, refs: BasketRef[], opts: SourceCallOptions = {}): Promise<BasketTotal> {
    const sid = Number(storeId);
    const r = await this.o.client.post<WireTotal>('/basket/total', { storeId: sid, ...split(refs) }, {
      cache: { key: `priceil:total:${sid}:${refKey(refs)}`, ttl: this.o.ttl.basket },
      rememberFailureMs: BREAKDOWN_FAILURE_MS,
      retryInBackground: true,
      urgency: opts.urgency,
      onFinal: opts.onFinal ? (p) => opts.onFinal!((p as Promise<WireTotal>).then((w) => this.toTotal(w, storeId))) : undefined,
    });
    return this.toTotal(r, storeId);
  }

  private toTotal(r: WireTotal, storeId: string): BasketTotal {
    const sid = Number(storeId);
    const items: BasketTotal['items'] = [];
    for (const it of r.items ?? []) {
      const price = toNumber(it.price);
      if (price === null && !it.itemCode) continue; // placeholder row for an item the store does not carry (it is also listed in `missing`)
      if (price === null || price < 0) {
        this.o.log?.warn({ storeId: sid }, 'ignoring item with invalid price');
        continue;
      }
      const fb = it.fallback === null || it.fallback === undefined ? null : it.fallback === 'name' || it.fallback === 'chain' ? it.fallback : 'name';
      items.push({ itemCode: String(it.itemCode), name: it.name ?? '', price, fallback: fb });
    }
    return { storeId: String(r.storeId ?? storeId), total: toNumber(r.total) ?? 0, found: r.found ?? items.length, missing: r.missing ?? [], items };
  }
}
