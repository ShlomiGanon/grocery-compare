import { afterEach, describe, expect, it } from 'vitest';
import { freshDb } from '../test/context';
import type { DbHandle } from '../db/database';
import { boundingBox, haversineKm, KyselyStoreRepository } from './stores';

const handles: DbHandle[] = [];
afterEach(async () => {
  while (handles.length) await handles.pop()!.close();
});

const C = { lat: 32.0809, lng: 34.7806 };
/** point `km` due north / east of C (small distances: linear is accurate enough; exact distance is asserted via haversine) */
const north = (km: number) => ({ lat: C.lat + km / 111.195, lng: C.lng });
const east = (km: number) => ({ lat: C.lat, lng: C.lng + km / (111.195 * Math.cos((C.lat * Math.PI) / 180)) });

async function repoWith(points: Array<{ id: string; lat: number; lng: number }>) {
  const h = freshDb();
  handles.push(h);
  const repo = new KyselyStoreRepository(h.db);
  await repo.upsertStores(
    [{ id: 'c', nameHe: 'רשת' }] as never,
    points.map((p) => ({ id: p.id, chainId: 'c', name: p.id, address: '', city: '', lat: p.lat, lng: p.lng })) as never,
  );
  return { repo, h };
}

describe('haversine', () => {
  it('known distances', () => {
    expect(haversineKm(C, C)).toBe(0);
    expect(haversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111.195, 2);
    expect(haversineKm({ lat: 32.0853, lng: 34.7818 }, { lat: 31.7683, lng: 35.2137 })).toBeCloseTo(54.0, 0); // Tel Aviv - Jerusalem
    expect(haversineKm({ lat: 10, lng: 179.9 }, { lat: 10, lng: -179.9 })).toBeLessThan(25); // across the antimeridian
  });
});

describe('boundingBox', () => {
  it('contains every point within the radius, in every direction, at several latitudes', () => {
    for (const lat of [0, 32, 60, 80]) {
      const box = boundingBox(lat, 34, 25);
      for (let brg = 0; brg < 360; brg += 7) {
        const d = 25 * 0.9999;
        const dLat = (d * Math.cos((brg * Math.PI) / 180)) / 111.195;
        const dLng = (d * Math.sin((brg * Math.PI) / 180)) / (111.195 * Math.cos((lat * Math.PI) / 180));
        const p = { lat: lat + dLat, lng: 34 + dLng };
        if (haversineKm({ lat, lng: 34 }, p) > 25) continue; // linear approximation drifted outside the circle
        expect(p.lat).toBeGreaterThanOrEqual(box.minLat);
        expect(p.lat).toBeLessThanOrEqual(box.maxLat);
        expect(box.lngRanges.some(([a, b]) => p.lng >= a && p.lng <= b)).toBe(true);
      }
    }
  });
  it('splits at the antimeridian and covers everything near the poles', () => {
    expect(boundingBox(0, 179.9, 50).lngRanges).toHaveLength(2);
    expect(boundingBox(0, -179.9, 50).lngRanges).toHaveLength(2);
    expect(boundingBox(89.9, 0, 50).lngRanges).toEqual([[-180, 180]]);
  });
});

describe('KyselyStoreRepository.near (bbox prefilter → exact haversine → radius → sort)', () => {
  it('radius edges: just inside is returned, just outside is not', async () => {
    const { repo } = await repoWith([
      { id: 'in', ...north(4.99) },
      { id: 'edge-out', ...north(5.02) },
      { id: 'in-e', ...east(4.99) },
      { id: 'out-e', ...east(5.02) },
      { id: 'here', ...C },
    ]);
    const ids = (await repo.near(C.lat, C.lng, 5, 50)).map((s) => s.id);
    expect(ids).toContain('in');
    expect(ids).toContain('in-e');
    expect(ids).toContain('here');
    expect(ids).not.toContain('edge-out');
    expect(ids).not.toContain('out-e');
  });

  it('stores inside the bounding-box corner but outside the circle are rejected by the exact test', async () => {
    const r = 10;
    const corner = { lat: C.lat + (r * 0.95) / 111.195, lng: C.lng + (r * 0.95) / (111.195 * Math.cos((C.lat * Math.PI) / 180)) };
    expect(haversineKm(C, corner)).toBeGreaterThan(r); // outside the circle
    const box = boundingBox(C.lat, C.lng, r);
    expect(corner.lat).toBeLessThanOrEqual(box.maxLat); // ...but inside the box
    expect(box.lngRanges.some(([a, b]) => corner.lng >= a && corner.lng <= b)).toBe(true);
    const { repo } = await repoWith([{ id: 'corner', ...corner }, { id: 'near', ...north(1) }]);
    expect((await repo.near(C.lat, C.lng, r, 50)).map((s) => s.id)).toEqual(['near']);
  });

  it('stores outside the box are never returned', async () => {
    const { repo } = await repoWith([{ id: 'far-n', ...north(30) }, { id: 'far-e', ...east(30) }, { id: 'far-away', lat: 40, lng: 10 }, { id: 'ok', ...north(2) }]);
    expect((await repo.near(C.lat, C.lng, 20, 50)).map((s) => s.id)).toEqual(['ok']);
  });

  it('sorts by distance (nearest first), reports km, breaks ties by id, and applies the limit', async () => {
    const { repo } = await repoWith([
      { id: 'c', ...north(3) },
      { id: 'a', ...north(1) },
      { id: 'b', ...east(2) },
      { id: 'd1', ...north(4) },
      { id: 'd0', ...north(4) },
    ]);
    const all = await repo.near(C.lat, C.lng, 10, 50);
    expect(all.map((s) => s.id)).toEqual(['a', 'b', 'c', 'd0', 'd1']);
    expect(all[0].distanceKm).toBeCloseTo(1, 2);
    expect(all[1].distanceKm).toBeCloseTo(2, 2);
    expect(all.map((s) => s.distanceKm)).toEqual([...all.map((s) => s.distanceKm)].sort((x, y) => x - y));
    expect((await repo.near(C.lat, C.lng, 10, 2)).map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('works across the antimeridian', async () => {
    const { repo } = await repoWith([{ id: 'w', lat: 0, lng: -179.95 }, { id: 'e', lat: 0, lng: 179.95 }, { id: 'far', lat: 0, lng: 170 }]);
    expect((await repo.near(0, 179.99, 20, 10)).map((s) => s.id).sort()).toEqual(['e', 'w']);
  });

  it('uses the (lat, lng) index; upserts update in place', async () => {
    const { repo, h } = await repoWith([{ id: 's', ...north(1) }]);
    await repo.upsertStores([{ id: 'c', nameHe: 'רשת חדשה' }] as never, [{ id: 's', chainId: 'c', name: 'moved', address: 'x', city: 'y', lat: north(50).lat, lng: C.lng }] as never);
    expect(await repo.near(C.lat, C.lng, 5, 10)).toEqual([]);
    expect((await repo.near(C.lat, C.lng, 60, 10))[0].name).toBe('moved');
    const plan = h.raw.prepare('EXPLAIN QUERY PLAN SELECT id FROM stores WHERE lat >= 1 AND lat <= 2 AND lng >= 3 AND lng <= 4').all() as Array<{ detail: string }>;
    expect(plan.map((p) => p.detail).join(' ')).toContain('stores_lat_lng_idx');
  });
});

describe('pruneExcept', () => {
  it('keeps only the listed stores', async () => {
    const { repo } = await repoWith([{ id: 'a', ...north(1) }, { id: 'b', ...north(2) }, { id: 'c', ...north(3) }]);
    expect(await repo.pruneExcept(['a', 'c'])).toBe(1);
    expect((await repo.near(C.lat, C.lng, 10, 10)).map((s) => s.id)).toEqual(['a', 'c']);
    expect(await repo.count()).toBe(2);
  });
});
