import { describe, expect, it } from 'vitest';
import type { CachedPrice } from '../prices/price-cache';
import { AreaSnapshots } from './snapshots';

const NOW = Date.parse('2026-12-08T10:00:00Z');
const P = { lat: 32.0889, lng: 34.8864 };
const row = (storeId: string, productId: string, price: number): CachedPrice => ({ storeId, productId, price, matchKind: 'exact', itemCode: null, itemName: null, fetchedAt: new Date(NOW) });

/** a database of price_cache rows the snapshot reads through, counting its reads */
function db(rows: CachedPrice[]) {
  const reads: Array<{ stores: string[]; products: string[] }> = [];
  const read = async (stores: string[], products: string[]) => {
    reads.push({ stores: [...stores].sort(), products: [...products].sort() });
    const out = new Map<string, Map<string, CachedPrice>>();
    for (const r of rows) if (stores.includes(r.storeId) && products.includes(r.productId)) (out.get(r.storeId) ?? out.set(r.storeId, new Map()).get(r.storeId)!).set(r.productId, r);
    return out;
  };
  return { rows, reads, read };
}

describe('area snapshots (Phase 11 Layer 3, section 4)', () => {
  it('reads through: what is not held is read once, in one call, and a repeat reads nothing; a missing row is remembered too', async () => {
    const d = db([row('s1', 'a', 5), row('s2', 'a', 6), row('s2', 'b', 7)]);
    const snap = new AreaSnapshots({ memoryMb: 64, idleMinutes: 120 });
    expect(snap.use(P, 5, ['s1', 's2'], NOW)).toMatchObject({ ageMs: null });
    const first = await snap.prices(['s1', 's2'], ['a', 'b'], d.read);
    expect(first.fromDb).toBe(true);
    expect(d.reads).toEqual([{ stores: ['s1', 's2'], products: ['a', 'b'] }]);
    expect([...first.prices.get('s1')!.keys()]).toEqual(['a']); // (s1, b) has no row: absent, as in the database read
    const again = await snap.prices(['s1', 's2'], ['a', 'b'], d.read);
    expect(again.fromDb).toBe(false);
    expect(d.reads).toHaveLength(1);
    expect(again.prices.get('s2')!.get('b')!.price).toBe(7);
    // only the missing pair is read when a product is added
    await snap.prices(['s1', 's2'], ['a', 'c'], d.read);
    expect(d.reads[1]).toEqual({ stores: ['s1', 's2'], products: ['c'] });
    expect(snap.use(P, 5, ['s1', 's2'], NOW + 60_000)).toMatchObject({ ageMs: 60_000 });
    expect(snap.stats()).toMatchObject({ areas: 1, stores: 2, rows: 6, warm: 1, cold: 2 });
  });

  it('the maps it returns are the caller\'s own: adding to them changes nothing held', async () => {
    const d = db([row('s1', 'a', 5)]);
    const snap = new AreaSnapshots({ memoryMb: 64, idleMinutes: 120 });
    const r = await snap.prices(['s1'], ['a'], d.read);
    r.prices.get('s1')!.set('x', row('s1', 'x', 1));
    r.prices.set('s9', new Map());
    const again = await snap.prices(['s1'], ['a'], d.read);
    expect([...again.prices.keys()]).toEqual(['s1']);
    expect([...again.prices.get('s1')!.keys()]).toEqual(['a']);
  });

  it('a price change drops that store\'s rows (the next read goes to the database); "all" drops every store', async () => {
    const d = db([row('s1', 'a', 5), row('s2', 'a', 6)]);
    const snap = new AreaSnapshots({ memoryMb: 64, idleMinutes: 120 });
    await snap.prices(['s1', 's2'], ['a'], d.read);
    d.rows[0] = row('s1', 'a', 4.5);
    snap.invalidate(['s1']);
    const r = await snap.prices(['s1', 's2'], ['a'], d.read);
    expect(d.reads.at(-1)).toEqual({ stores: ['s1'], products: ['a'] });
    expect(r.prices.get('s1')!.get('a')!.price).toBe(4.5);
    snap.invalidate('all');
    expect(snap.stats()).toMatchObject({ stores: 0, rows: 0 });
    await snap.prices(['s1', 's2'], ['a'], d.read);
    expect(d.reads.at(-1)).toEqual({ stores: ['s1', 's2'], products: ['a'] });
  });

  it('a change during a read in flight: nothing read is kept for that store, and the answer comes from a fresh read', async () => {
    const d = db([row('s1', 'a', 5), row('s2', 'a', 6)]);
    const snap = new AreaSnapshots({ memoryMb: 64, idleMinutes: 120 });
    let raced = false;
    const racing = async (stores: string[], products: string[]) => {
      const out = await d.read(stores, products);
      if (!raced) {
        raced = true;
        d.rows[0] = row('s1', 'a', 3.9); // written after this read, before it returned
        snap.invalidate(['s1']);
      }
      return out;
    };
    const r = await snap.prices(['s1', 's2'], ['a'], racing);
    expect(r.prices.get('s1')!.get('a')!.price).toBe(3.9);
    expect(r.prices.get('s2')!.get('a')!.price).toBe(6);
    expect(snap.stats()).toMatchObject({ stores: 1 }); // s2 only
    const next = await snap.prices(['s1'], ['a'], d.read);
    expect(next.prices.get('s1')!.get('a')!.price).toBe(3.9);
  });

  it('file prices read through the same way, a barcode the file does not list remembered as absent', () => {
    const snap = new AreaSnapshots({ memoryMb: 64, idleMinutes: 120 });
    let reads = 0;
    const read = (stores: string[], barcodes: string[]) => {
      reads++;
      const out = new Map<string, Map<string, { price: number; priceUpdatedAt: string | null }>>();
      if (stores.includes('s1') && barcodes.includes('729')) out.set('s1', new Map([['729', { price: 9.9, priceUpdatedAt: null }]]));
      return out;
    };
    expect(snap.files(['s1'], ['729', '0729'], read).prices.get('s1')!.get('729')!.price).toBe(9.9);
    expect(snap.files(['s1'], ['729', '0729'], read)).toMatchObject({ fromDb: false });
    expect(reads).toBe(1);
    snap.invalidate(['s1']);
    snap.files(['s1'], ['729'], read);
    expect(reads).toBe(2);
  });

  it('expiry: an area idle past the limit is dropped with the stores no other area holds; shared stores stay', async () => {
    const d = db([row('s1', 'a', 5), row('s2', 'a', 6), row('s3', 'a', 7)]);
    const snap = new AreaSnapshots({ memoryMb: 64, idleMinutes: 120 });
    snap.use(P, 5, ['s1', 's2'], NOW);
    await snap.prices(['s1', 's2'], ['a'], d.read);
    snap.use({ lat: 31.5, lng: 34.8 }, 5, ['s2', 's3'], NOW + 100 * 60_000);
    await snap.prices(['s2', 's3'], ['a'], d.read);
    // 121 minutes after the first area's last use: it goes, s1 with it; s2 is still held by the second area
    snap.use({ lat: 31.5, lng: 34.8 }, 5, ['s2', 's3'], NOW + 121 * 60_000);
    expect(snap.stats()).toMatchObject({ areas: 1, stores: 2, rows: 2, evictions: 1 });
    // used again after expiry: a new area (no age), its stores read again
    expect(snap.use(P, 5, ['s1', 's2'], NOW + 122 * 60_000)).toMatchObject({ ageMs: null });
  });

  it('over the memory cap, the least recently used areas go first', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(`s${i}`, 'a', 5));
    const d = db(rows);
    // ~220 bytes per row: a cap of 0.002 MB holds about 9 rows
    const snap = new AreaSnapshots({ memoryMb: 0.002, idleMinutes: 120 });
    for (let a = 0; a < 3; a++) {
      const stores = Array.from({ length: 10 }, (_, i) => `s${a * 10 + i}`);
      snap.use({ lat: 31 + a, lng: 34.8 }, 5, stores, NOW + a);
      await snap.prices(stores, ['a'], d.read);
    }
    snap.use({ lat: 33, lng: 34.8 }, 5, ['s20'], NOW + 10); // the newest area, used again: it stays
    const st = snap.stats();
    expect(st.areas).toBe(1);
    expect(st.stores).toBe(10);
    expect(st.evictions).toBe(2);
  });

  it('paused (heap above 80 % of its limit): reads answer in full, nothing is kept; held rows still serve; kept again once below', async () => {
    const d = db([row('s1', 'a', 5), row('s1', 'b', 6), row('s2', 'a', 7)]);
    let heap = 0.5;
    let now = NOW;
    const snap = new AreaSnapshots({ memoryMb: 64, idleMinutes: 120, heapUse: () => heap, now: () => now });
    await snap.prices(['s1'], ['a'], d.read); // held
    heap = 0.85;
    const r = await snap.prices(['s1', 's2'], ['a', 'b'], d.read); // s1/a from memory, the rest read and not kept
    expect(r.prices.get('s1')!.get('a')!.price).toBe(5);
    expect(r.prices.get('s1')!.get('b')!.price).toBe(6);
    expect(r.prices.get('s2')!.get('a')!.price).toBe(7);
    expect(snap.stats()).toMatchObject({ rows: 1, paused: true, pausedSeconds: 0 });
    const files = (stores: string[], barcodes: string[]) => new Map(stores.map((st) => [st, new Map(barcodes.map((b) => [b, { price: 1, priceUpdatedAt: null }]))]));
    expect(snap.files(['s1'], ['729'], files).prices.get('s1')!.get('729')!.price).toBe(1);
    now += 300_000;
    expect(snap.stats()).toMatchObject({ rows: 1, paused: true, pausedSeconds: 300 });
    heap = 0.5;
    await snap.prices(['s1', 's2'], ['a', 'b'], d.read);
    expect(snap.stats()).toMatchObject({ rows: 4, paused: false, pausedSeconds: 0 });
  });

  it('area list: an opaque id per area (no location), most recently used first, with its radius, stores, rows and times', async () => {
    const d = db([row('s1', 'a', 5), row('s2', 'a', 6)]);
    let now = NOW;
    const snap = new AreaSnapshots({ memoryMb: 64, idleMinutes: 120, now: () => now });
    snap.use(P, 5, ['s1'], now);
    await snap.prices(['s1'], ['a'], d.read);
    now += 60_000;
    snap.use({ lat: 31.5, lng: 34.8 }, 3, ['s1', 's2'], now);
    await snap.prices(['s1', 's2'], ['a'], d.read);
    now += 30_000;
    const list = snap.areaList();
    expect(list.map((x) => [x.radiusKm, x.stores, x.rows, x.ageSeconds, x.idleSeconds])).toEqual([[3, 2, 2, 30, 30], [5, 1, 1, 90, 90]]);
    for (const x of list) expect(x.id).toMatch(/^[0-9a-f]{10}$/);
    expect(snap.stats()).toMatchObject({ oldestAgeSeconds: 90, hitRate: 0 });
  });

  it('promotions: the fixed order (key, then barcode), dates and file age filtered in memory, nothing read twice', () => {
    const iso = (h: number) => new Date(NOW + h * 3_600_000).toISOString();
    const promo = (key: string, from: number, to: number) => ({
      def: { promoKey: key, chainId: 'c', promoId: key, description: '', clubId: '0', rewardType: '3', rule: 'unit_price' as const, discountedPrice: 1, discountRate: null, minQty: null, maxQty: null, minPurchase: null, maxApplications: null, startsAt: new Date(iso(from)), endsAt: new Date(iso(to)) },
      startsAt: iso(from),
      endsAt: iso(to),
    });
    const zb = promo('c:zz', -1, 1), ab = promo('c:aa', -1, 1), later = promo('c:mm', 1, 5);
    let reads = 0;
    const read = {
      files: (stores: string[]) => {
        reads++;
        return new Map(stores.filter((x) => x !== 's3').map((x) => [x, x === 's2' ? iso(-50) : iso(-2)]));
      },
      items: (stores: string[], codes: string[]) => {
        reads++;
        const m = new Map<string, Map<string, any[]>>();
        if (stores.includes('s1')) m.set('s1', new Map([['729', [zb, ab]], ['111', [zb, later]]].filter(([c]) => codes.includes(c as string)) as any));
        return m;
      },
    };
    const snap = new AreaSnapshots({ memoryMb: 64, idleMinutes: 120 });
    const ask = () => snap.promotions(['s1', 's2', 's3'], ['729', '111', '222'], iso(0), iso(-36), read);
    const first = ask();
    expect(first.fromDb).toBe(true);
    expect([...first.promos.keys()]).toEqual(['s1']); // s2's file is past 36 h, s3 has none
    expect(first.promos.get('s1')!.promos.map((p) => [p.promoKey, p.barcodes])).toEqual([['c:aa', ['729']], ['c:zz', ['111', '729']]]); // c:mm has not started
    const again = ask();
    expect(again.fromDb).toBe(false);
    expect(reads).toBe(2);
    expect(again.promos).toEqual(first.promos);
    // the next day c:mm has started and c:aa, c:zz have ended: no read, the dates are checked here
    const next = snap.promotions(['s1'], ['729', '111', '222'], iso(2), iso(-34), read);
    expect(next.promos.get('s1')!.promos.map((p) => p.promoKey)).toEqual(['c:mm']);
    expect(reads).toBe(2);
    snap.invalidate(['s1']);
    ask();
    expect(reads).toBe(4);
  });
});
