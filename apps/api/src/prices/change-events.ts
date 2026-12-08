/**
 * "These stores' prices changed" events, per database (Phase 11 Layer 3): the price cache emits them after a write, the price-file
 * repository after a file is applied or old rows are cleaned up. The fast path's area snapshots drop what they hold for those
 * stores. Keyed by the database object each repository holds (the Kysely instance or the raw better-sqlite3 handle), so every
 * repository instance over the same database reaches the same listeners.
 */
export type PriceChange = readonly string[] | 'all';
type Listener = (stores: PriceChange) => void;

const listeners = new WeakMap<object, Set<Listener>>();

/** listen to one database's price changes; returns the unsubscribe function */
export function onPriceChange(db: object, listener: Listener): () => void {
  const set = listeners.get(db) ?? listeners.set(db, new Set()).get(db)!;
  set.add(listener);
  return () => void set.delete(listener);
}

export function emitPriceChange(db: object, stores: PriceChange) {
  if (stores !== 'all' && !stores.length) return;
  for (const l of listeners.get(db) ?? []) l(stores);
}
