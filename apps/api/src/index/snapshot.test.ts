import { describe, expect, it } from 'vitest';
import type { StoreSegment } from './segment';
import { AreaSnapshot, areaKey } from './snapshot';

/** a small seeded PRNG (mulberry32), so property tests are repeatable */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** a segment with `products` carried and `missing` listed as not carried (NaN, as PriceIL "missing") */
function seg(storeId: string, products: number[], missing: number[] = [], version = 'v1'): StoreSegment {
  const all = [...new Set([...products, ...missing])].sort((a, b) => a - b);
  const miss = new Set(missing.filter((m) => !products.includes(m)));
  return {
    storeId,
    chainId: 'c',
    source: missing.length ? 'priceil' : 'files',
    version,
    validUntil: 0,
    products: Int32Array.from(all),
    price: Float32Array.from(all.map((p) => (miss.has(p) ? NaN : 1))),
    flags: new Uint8Array(all.length),
    updatedAt: new Uint32Array(all.length),
  };
}

function randomArea(r: () => number, stores: number, products: number) {
  return Array.from({ length: stores }, (_, s) => {
    const carried = Array.from({ length: products }, (_, p) => p + 1).filter(() => r() < 0.4);
    const missing = Array.from({ length: products }, (_, p) => p + 1).filter((p) => !carried.includes(p) && r() < 0.1);
    return seg(`s${s}`, carried, missing);
  });
}

/** the naive answer: per product, the set of stores carrying it */
function naive(segs: StoreSegment[]) {
  const m = new Map<number, Set<number>>();
  segs.forEach((s, i) => s.products.forEach((p, k) => !Number.isNaN(s.price[k]) && (m.get(p) ?? m.set(p, new Set()).get(p)!).add(i)));
  return m;
}

const rows = (snap: AreaSnapshot) => new Map([...snap.universe.keys()].map((p) => [p, new Set(snap.stores.map((_, i) => i).filter((i) => (snap.carriedBy[snap.universe.get(p)! * snap.words + (i >>> 5)] >>> (i & 31)) & 1))]));

describe('area snapshots (Layer 2, section 4)', () => {
  it('the cell key rounds to 0.01° and keeps the radius', () => {
    expect(areaKey(32.08891, 34.88642, 5)).toBe('32.09,34.89,r5');
  });

  it('carriedBy equals a naive set computation on random areas (seeded), across word boundaries', () => {
    for (const [seed, stores] of [[1, 5], [2, 32], [3, 33], [4, 70], [5, 300]] as const) {
      const segs = randomArea(rng(seed), stores, 60);
      const snap = AreaSnapshot.build('a', segs, new Float32Array(stores), 0);
      const want = naive(segs);
      expect(rows(snap)).toEqual(want);
      for (const [p, set] of want) expect([snap.carriedIn(p), snap.rowCount(p)]).toEqual([set.size, set.size]);
    }
  });

  it('coverage: the stores carrying the whole basket, and per store how many basket items it lacks', () => {
    const r = rng(7);
    const segs = randomArea(r, 70, 40);
    const snap = AreaSnapshot.build('a', segs, new Float32Array(70), 0);
    const want = naive(segs);
    for (let trial = 0; trial < 50; trial++) {
      const basket = [...new Set(Array.from({ length: 1 + Math.floor(r() * 5) }, () => 1 + Math.floor(r() * 45)))]; // some outside the universe
      const { all, missing } = snap.coverage(basket);
      const lacks = segs.map((_, i) => basket.filter((p) => !want.get(p)?.has(i)).length);
      expect([...missing]).toEqual(lacks);
      expect(AreaSnapshot.members(all)).toEqual(lacks.flatMap((n, i) => (n === 0 ? [i] : [])));
    }
  });

  it('replacing stores one by one gives exactly the bits of a full rebuild; the universe only grows (property test)', () => {
    const r = rng(11);
    let segs = randomArea(r, 40, 50);
    let snap = AreaSnapshot.build('a', segs, new Float32Array(40), 0);
    for (let step = 0; step < 200; step++) {
      const s = Math.floor(r() * segs.length);
      const next = randomArea(r, 1, 70)[0];
      const replaced = { ...next, storeId: segs[s].storeId, version: `v${step}` };
      const before = new Set(snap.universe.keys());
      snap = snap.withSegment(replaced);
      segs = segs.map((x, i) => (i === s ? replaced : x));
      for (const p of before) expect(snap.universe.has(p)).toBe(true);
      // the same carriers as a full rebuild (products no store carries any more keep an empty row)
      const full = naive(segs);
      for (const [p, set] of rows(snap)) expect(set).toEqual(full.get(p) ?? new Set());
      for (const [p, set] of full) expect(snap.carriedIn(p)).toBe(set.size);
    }
    expect(snap.versions.get(segs[0].storeId)).toBe(segs[0].version);
  });

  it('a reader holding a snapshot keeps it across a swap', () => {
    const old = AreaSnapshot.build('a', [seg('s0', [1, 2]), seg('s1', [2])], new Float32Array(2), 0);
    const next = old.withSegment(seg('s1', [1, 3], [], 'v2'));
    expect(AreaSnapshot.members(old.coverage([1]).all)).toEqual([0]);
    expect(AreaSnapshot.members(next.coverage([1]).all)).toEqual([0, 1]);
    expect(old.universe.has(3)).toBe(false);
    expect(next.universe.get(3)).toBe(2);
    expect(old.versions.get('s1')).toBe('v1');
    expect(() => old.withSegment(seg('elsewhere', [1]))).toThrow('not in area');
  });

  it('asks for a whole rebuild once the universe has grown by more than 20 %', () => {
    let snap = AreaSnapshot.build('a', [seg('s0', Array.from({ length: 10 }, (_, i) => i))], new Float32Array(1), 0);
    snap = snap.withSegment(seg('s0', Array.from({ length: 12 }, (_, i) => i)));
    expect(snap.needsCompaction).toBe(false);
    snap = snap.withSegment(seg('s0', Array.from({ length: 13 }, (_, i) => i)));
    expect(snap.needsCompaction).toBe(true);
  });
});
