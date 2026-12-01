import { cleanSearch, type ProductRegistry } from '../catalog/registry';
import type { BasketPriceProvider, BasketRef, BasketTotal, BasketTotalItem } from '../providers/price-provider';
import { barcodeCode, cleanName } from '../providers/priceil/priceil-provider';
import type { CachedPrice, PriceCacheRepository } from './price-cache';

/** a product as the price source knows it: its PriceIL group when it has one, else its barcode */
export interface SourceProduct {
  id: string;
  nameHe: string;
  ref: BasketRef;
}

export interface FetchOptions {
  urgency: { level: number };
  /** wait through the background retries too (background jobs); default: answer after the first attempt */
  waitFinal?: boolean;
}

interface Logger {
  warn(obj: unknown, msg?: string): void;
}

const refName = (r: BasketRef) => (r.kind === 'group' ? `group:${r.id}` : r.code);
const isRetrying = (e: unknown) => !!(e as { retrying?: boolean })?.retrying;

/**
 * Prices products at one store through the source's per-store breakdown and stores every answer in the price cache, per (store,
 * product). The source prices a whole list per call; calls are cut into batches of at most `batchSize` products (larger calls take
 * 15–30 s or never answer, docs/PRICEIL_NOTES.md).
 */
export class PriceFetcher {
  constructor(
    private d: { source: BasketPriceProvider; registry: ProductRegistry; cache: PriceCacheRepository; batchSize: number; now?: () => Date; log?: Logger },
  ) {}

  /** source references of products; products the source has never been asked about have none (they cannot be priced) */
  async sourceProducts(products: Array<{ id: string; nameHe: string }>): Promise<{ priced: SourceProduct[]; unreferenced: string[] }> {
    const codes = await this.d.registry.codesFor(this.d.source.name, products.map((p) => p.id));
    const priced: SourceProduct[] = [];
    const unreferenced: string[] = [];
    for (const p of products) {
      const list = codes.get(p.id) ?? [];
      const g = list.find((c) => c.startsWith('g:'));
      const b = list.find((c) => c.startsWith('b:'));
      if (g) priced.push({ id: p.id, nameHe: p.nameHe, ref: { kind: 'group', id: Number(g.slice(2)) } });
      else if (b) priced.push({ id: p.id, nameHe: p.nameHe, ref: { kind: 'barcode', code: b.slice(2) } });
      else unreferenced.push(p.id);
    }
    return { priced, unreferenced };
  }

  /**
   * Prices `products` at `storeId`. Resolves with the cached rows once the first attempt of every batch has answered. When a first
   * attempt fails and the source retries in the background, it rejects with that "retrying" error (the store is then pending), and
   * the late answer is still written to the cache when it comes. With `waitFinal` it waits for the retries instead.
   */
  async fetchStore(storeId: string, products: SourceProduct[], o: FetchOptions): Promise<CachedPrice[]> {
    const size = Math.max(1, this.d.batchSize);
    const batches: SourceProduct[][] = [];
    for (let i = 0; i < products.length; i += size) batches.push(products.slice(i, i + size));
    const rows = await Promise.all(batches.map((b) => this.fetchBatch(storeId, b, o)));
    return rows.flat();
  }

  private async fetchBatch(storeId: string, batch: SourceProduct[], o: FetchOptions): Promise<CachedPrice[]> {
    let written: Promise<CachedPrice[]> | undefined;
    const first = this.d.source.basketTotal(
      storeId,
      batch.map((p) => p.ref),
      {
        urgency: o.urgency,
        // the whole call, retries included: its answer goes to the cache even when nobody waits for it any more
        onFinal: (final) => {
          written = final.then((t) => this.store(storeId, batch, t));
          written.catch(() => undefined);
        },
      },
    );
    try {
      const t = await first;
      return written ? await written : await this.store(storeId, batch, t); // no `written`: answered from the client's cache
    } catch (e) {
      if (o.waitFinal && isRetrying(e) && written) return written;
      throw e;
    }
  }

  /** which product each answer line belongs to; writes and returns one row per product the answer covers */
  async store(storeId: string, batch: SourceProduct[], t: BasketTotal): Promise<CachedPrice[]> {
    const at = (this.d.now ?? (() => new Date()))();
    const matched = pairItems(batch, t, await this.d.registry.productIdsFor(this.d.source.name, t.items.map((i) => barcodeCode(i.itemCode))));
    if (matched.unmapped) this.d.log?.warn({ storeId, unmappedItems: matched.unmapped }, 'breakdown lines that match no requested product were not cached');
    const rows: CachedPrice[] = [];
    for (const p of batch) {
      const it = matched.found.get(p.id);
      if (it) rows.push({ storeId, productId: p.id, price: it.price, matchKind: it.fallback === 'chain' ? 'borrowed' : it.fallback === 'name' ? 'name' : 'exact', itemCode: it.itemCode || null, itemName: it.name || null, fetchedAt: at });
      else if (matched.missing.has(p.id)) rows.push({ storeId, productId: p.id, price: null, matchKind: 'missing', itemCode: null, itemName: null, fetchedAt: at });
    }
    await this.d.cache.write(rows);
    return rows;
  }
}

/**
 * Pairs a breakdown's lines with the requested products (the lines come back unordered and without the group they answer): by
 * barcode through the product registry, then by name, then by elimination (one open product, one unpaired line). Products the source
 * lists as missing are "not carried".
 */
export function pairItems(batch: SourceProduct[], t: BasketTotal, byCode: Map<string, string>) {
  const ids = batch.map((p) => p.id);
  const byRef = new Map(batch.map((p) => [refName(p.ref), p.id]));
  const missing = new Set(t.missing.map((m) => byRef.get(m)).filter((x): x is string => !!x));
  const nameKey = new Map(batch.map((p) => [cleanSearch(cleanName(p.nameHe)), p.id] as const));
  const found = new Map<string, BasketTotalItem>();
  const unmapped: BasketTotalItem[] = [];
  for (const it of t.items) {
    const pid = byCode.get(barcodeCode(it.itemCode));
    if (pid && ids.includes(pid) && !found.has(pid)) found.set(pid, it);
    else unmapped.push(it);
  }
  const open = ids.filter((id) => !found.has(id) && !missing.has(id));
  for (const it of [...unmapped]) {
    const byName = nameKey.get(cleanSearch(cleanName(it.name)));
    const pid = byName && open.includes(byName) ? byName : open.length === 1 && unmapped.length === 1 ? open[0] : undefined;
    if (!pid) continue;
    found.set(pid, it);
    open.splice(open.indexOf(pid), 1);
    unmapped.splice(unmapped.indexOf(it), 1);
  }
  return { found, missing, unmapped: unmapped.length };
}
