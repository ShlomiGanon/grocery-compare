import { createHash } from 'node:crypto';
import type { ProductRegistry } from '../catalog/registry';
import type { PriceQuote, Promo } from '../engine/types';
import type { Product } from '@grocery/shared';
import { isBasketProvider, type PriceProvider, type SourcePromo, type SourceQuote } from '../providers/price-provider';
import type { Cache } from './cache';

export interface Ttls {
  prices: number;
  promos: number;
  products: number;
}

const NOT_STOCKED = '0';
const revive = (_k: string, v: unknown) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v) : v);

/**
 * Read-through Redis cache in front of a PriceProvider (TTL configurable per kind) + translation
 * between the chain's item codes (provider/cache vocabulary) and stable product ids
 * (engine/API vocabulary) through the ProductRegistry. The cache only ever holds chain-native data,
 * so a registry merge/rename never leaves stale ids in Redis.
 */
export class PriceDataService {
  constructor(
    readonly provider: PriceProvider,
    readonly registry: ProductRegistry,
    private cache: Cache,
    private ttl: Ttls,
  ) {}

  private chainIds?: string[];

  /**
   * Product search for autocomplete. Basket-style sources (PriceIL) cannot list their catalogue, so the source is
   * searched and every hit is matched into the registry (stable prd_ ids); otherwise the local registry is searched.
   */
  async searchProducts(q: string, limit: number): Promise<Product[]> {
    if (!isBasketProvider(this.provider)) {
      // the registry is shared by every source that ever ran against this database: offer only what the current chains carry
      const chainIds = (this.chainIds ??= (await this.provider.listChains()).map((c) => c.id));
      return this.registry.search(q, limit, chainIds);
    }
    const items = await this.provider.searchProducts(q, limit);
    const ids: string[] = [];
    for (const it of items) ids.push((await this.registry.resolve(it)).productId);
    const byId = new Map((await this.registry.getProducts(ids)).map((p) => [p.id, p]));
    const seen = new Set<string>();
    return ids.flatMap((id) => (byId.has(id) && !seen.has(id) && seen.add(id) ? [byId.get(id)!] : []));
  }

  /** Quotes for stores × products of ONE chain, keyed by stable product id. Throws if the chain fails. */
  async getPrices(chainId: string, storeIds: string[], productIds: string[]): Promise<PriceQuote[]> {
    const codesByProduct = await this.registry.codesFor(chainId, productIds);
    const productByCode = new Map<string, string>();
    for (const [pid, codes] of codesByProduct) for (const c of codes) productByCode.set(c, pid);
    const raw = await this.rawPrices(chainId, storeIds, [...productByCode.keys()]);
    // a product may have several codes in a chain: keep the cheapest per store
    const best = new Map<string, PriceQuote>();
    for (const q of raw) {
      const productId = productByCode.get(q.itemCode);
      if (!productId) continue;
      const k = `${q.storeId}|${productId}`;
      const cur = best.get(k);
      if (!cur || q.price < cur.price) best.set(k, { storeId: q.storeId, productId, price: q.price, priceUpdatedAt: q.priceUpdatedAt });
    }
    return [...best.values()];
  }

  async getPromotions(chainId: string, storeIds: string[], productIds: string[]): Promise<Array<{ storeId: string; promo: Promo }>> {
    const codesByProduct = await this.registry.codesFor(chainId, productIds);
    const codes = [...codesByProduct.values()].flat();
    const raw = await this.rawPromos(chainId, storeIds, codes);
    const allCodes = [...new Set(raw.flatMap((r) => (r.promo.scope === 'item' ? r.promo.productIds : [])))];
    const map = await this.registry.productIdsFor(chainId, allCodes);
    const out: Array<{ storeId: string; promo: Promo }> = [];
    for (const { storeId, promo } of raw) {
      if (promo.scope === 'basket') out.push({ storeId, promo });
      else {
        const ids = [...new Set(promo.productIds.map((c) => map.get(c)).filter((x): x is string => !!x))];
        if (ids.length) out.push({ storeId, promo: { ...promo, productIds: ids } });
      }
    }
    return out;
  }

  /* ----------------------------- chain-native cached fetches ----------------------------- */

  private async rawPrices(chainId: string, storeIds: string[], codes: string[]): Promise<SourceQuote[]> {
    const pairs = storeIds.flatMap((s) => codes.map((c) => [s, c] as const));
    const keys = pairs.map(([s, c]) => `price:${this.provider.name}:${s}:${c}`);
    const hits = await this.cache.getMany(keys);
    const quotes: SourceQuote[] = [];
    const missStores = new Set<string>();
    const missCodes = new Set<string>();
    hits.forEach((h, i) => {
      const [storeId, itemCode] = pairs[i];
      if (h === null) {
        missStores.add(storeId);
        missCodes.add(itemCode);
      } else if (h !== NOT_STOCKED) {
        const v = JSON.parse(h) as { p: number; t: string };
        quotes.push({ storeId, itemCode, price: v.p, priceUpdatedAt: new Date(v.t) });
      }
    });
    if (missStores.size) {
      const fetched = await this.provider.getPrices(chainId, [...missStores], [...missCodes]);
      const got = new Set(fetched.map((q) => `${q.storeId}|${q.itemCode}`));
      const writes: Array<[string, string]> = fetched.map((q) => [
        `price:${this.provider.name}:${q.storeId}:${q.itemCode}`,
        JSON.stringify({ p: q.price, t: q.priceUpdatedAt.toISOString() }),
      ]);
      pairs.forEach(([s, c], i) => {
        if (hits[i] === null && !got.has(`${s}|${c}`)) writes.push([keys[i], NOT_STOCKED]); // negative cache
      });
      await this.cache.setMany(writes, this.ttl.prices);
      const have = new Set(quotes.map((q) => `${q.storeId}|${q.itemCode}`));
      for (const q of fetched) if (!have.has(`${q.storeId}|${q.itemCode}`)) quotes.push(q);
    }
    return quotes;
  }

  private async rawPromos(chainId: string, storeIds: string[], codes: string[]): Promise<SourcePromo[]> {
    const ph = createHash('sha1').update([...codes].sort().join(',')).digest('hex').slice(0, 12);
    const keys = storeIds.map((s) => `promos:${this.provider.name}:${s}:${ph}`);
    const hits = await this.cache.getMany(keys);
    const out: SourcePromo[] = [];
    const miss: string[] = [];
    hits.forEach((h, i) => {
      if (h) for (const promo of JSON.parse(h, revive) as Promo[]) out.push({ storeId: storeIds[i], promo });
      else miss.push(storeIds[i]);
    });
    if (miss.length) {
      const fetched = await this.provider.getPromotions(chainId, miss, codes);
      out.push(...fetched);
      await this.cache.setMany(
        miss.map((s) => [`promos:${this.provider.name}:${s}:${ph}`, JSON.stringify(fetched.filter((f) => f.storeId === s).map((f) => f.promo))]),
        this.ttl.promos,
      );
    }
    return out;
  }
}
