import type { StoreSegment } from '../src/index/segment';
import { AreaSnapshot } from '../src/index/snapshot';

/**
 * pnpm --filter @grocery/api index:memory [-- --stores 300 --products 7700 --universe 60000]
 *
 * Builds a synthetic area in this process and prints its memory as JSON (docs/PHASE11_LAYER2_DESIGN.md, sections 6 and 8): segments
 * of `--products` items each for `--stores` files stores, drawn from a universe of `--universe` products, and the area snapshot over
 * them. Run it alone, as the only heavy process (a few hundred MB at most). No database, no network.
 */
const arg = (n: string, d: number) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
const stores = arg('stores', 300);
const perStore = arg('products', 7700);
const universe = arg('universe', 60000);
const gc = (globalThis as { gc?: () => void }).gc;

let seed = 42;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

const mem = () => {
  gc?.();
  const m = process.memoryUsage();
  return m.heapUsed + m.arrayBuffers;
};
const base = mem();
const segs: StoreSegment[] = [];
for (let s = 0; s < stores; s++) {
  const set = new Set<number>();
  // a shared core (everyday items most stores carry) plus a random tail
  for (let i = 0; i < perStore * 0.6; i++) set.add(1 + i);
  while (set.size < perStore) set.add(1 + Math.floor(rand() * universe));
  const products = Int32Array.from([...set].sort((a, b) => a - b));
  segs.push({ storeId: `s${s}`, chainId: 'c', source: 'files', version: 'v', validUntil: 0, products, price: new Float32Array(products.length).fill(9.9), flags: new Uint8Array(products.length), updatedAt: new Uint32Array(products.length) });
}
const afterSegments = mem();
const t0 = performance.now();
const snap = AreaSnapshot.build('measure', segs, new Float32Array(stores), Date.now());
const buildMs = performance.now() - t0;
const afterSnapshot = mem();
const t1 = performance.now();
const basket = Array.from({ length: 50 }, (_, i) => 1 + i * 7);
for (let i = 0; i < 1000; i++) snap.coverage(basket);
const coverageUs = ((performance.now() - t1) / 1000) * 1000;
const MB = (b: number) => Math.round((b / 1048576) * 10) / 10;
console.log(
  JSON.stringify({
    stores,
    productsPerStore: perStore,
    universe: snap.universe.size,
    segmentsMB: MB(afterSegments - base),
    snapshotMB: MB(afterSnapshot - afterSegments),
    totalMB: MB(afterSnapshot - base),
    buildMs: Math.round(buildMs),
    coverage50ItemsUs: Math.round(coverageUs * 10) / 10,
    gcExposed: !!gc,
  }),
);
