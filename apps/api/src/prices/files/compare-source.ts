import type { PriceFileRepository } from './repo';

/** A price as a store's file gives it: per unit, or per 100 g when weighted (the `price_cache` convention). */
export interface FilePrice {
  price: number;
  priceUpdatedAt: string | null;
}

/**
 * The compare path's view of the chains' price files (docs/PHASE11_LAYER1_DESIGN.md, section 7): which stores are priced from
 * `store_prices` now, and their prices. Only wired in when `PRICE_FILES_MODE=on`, which is not offered yet (DECISIONS.md, D-41).
 */
export interface FilePriceSource {
  /**
   * Of these stores, those served from files now, each with the publish time of the newest file its rows come from. A store
   * qualifies when its chain is enabled and on files (`chain_source`), and the store itself is on files (`store_price_state`) with
   * a file within the age limit.
   */
  filesStores(stores: ReadonlyArray<{ id: string; chainId: string }>, now: Date): Map<string, Date>;
  /** store id → barcode → price; a barcode a store's file does not list is absent (not sold there, owner decision 1) */
  pricesAt(storeIds: readonly string[], barcodes: readonly string[]): Map<string, Map<string, FilePrice>>;
}

export function filePriceSource(repo: Pick<PriceFileRepository, 'chainSourceOf' | 'stateOf' | 'pricesAt'>, opts: { chains: ReadonlySet<string>; maxAgeHours: number }): FilePriceSource {
  return {
    filesStores(stores, now) {
      const out = new Map<string, Date>();
      const chainOn = new Map<string, boolean>();
      // one primary-key read per chain in play: a handful per comparison
      const onFiles = (chainId: string) => chainOn.get(chainId) ?? chainOn.set(chainId, opts.chains.has(chainId) && repo.chainSourceOf(chainId).servedFrom === 'files').get(chainId)!;
      const wanted = stores.filter((s) => onFiles(s.chainId));
      if (!wanted.length) return out;
      const states = repo.stateOf(wanted.map((s) => s.id));
      const maxAgeMs = opts.maxAgeHours * 3_600_000;
      for (const s of wanted) {
        const st = states.get(s.id);
        if (!st || st.servedFrom !== 'files') continue;
        const newest = [st.fullPublishedAt, st.deltaPublishedAt].filter((x): x is string => !!x).sort().at(-1)!;
        const at = new Date(newest);
        if (now.getTime() - at.getTime() <= maxAgeMs) out.set(s.id, at);
      }
      return out;
    },
    pricesAt: (storeIds, barcodes) => repo.pricesAt(storeIds, barcodes),
  };
}

/**
 * The barcodes a product's GTIN may be listed under in a chain's file: the registry keeps GTINs without leading zeros, while a file's
 * `ItemCode` sometimes carries them (EAN-13 padding).
 */
export function barcodeVariants(gtin: string): string[] {
  const out = [gtin];
  if (gtin.length < 13) out.push(gtin.padStart(13, '0'));
  return out;
}
