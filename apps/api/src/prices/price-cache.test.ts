import { describe, expect, it } from 'vitest';
import { freshDb } from '../test/context';
import { basketHash, PriceCacheRepository } from './price-cache';

const T0 = new Date('2026-12-01T10:00:00Z');
const later = (ms: number) => new Date(T0.getTime() + ms);

describe('price cache repository (migration 007)', () => {
  it('writes and reads per (store, product), including "not carried" answers; a rewrite replaces the row', async () => {
    const h = freshDb();
    const repo = new PriceCacheRepository(h.db);
    await repo.write([
      { storeId: 's1', productId: 'p1', price: 5.9, matchKind: 'exact', itemCode: '729001', itemName: 'milk', fetchedAt: T0 },
      { storeId: 's1', productId: 'p2', price: null, matchKind: 'missing', itemCode: null, itemName: null, fetchedAt: T0 },
      { storeId: 's2', productId: 'p1', price: 6.4, matchKind: 'name', itemCode: '729002', itemName: 'milk 1 l', fetchedAt: T0 },
    ]);
    await repo.write([{ storeId: 's1', productId: 'p1', price: 6.1, matchKind: 'exact', itemCode: '729001', itemName: 'milk', fetchedAt: later(1000) }]);
    const got = await repo.read(['s1', 's2', 's3'], ['p1', 'p2']);
    expect(got.get('s1')!.get('p1')).toMatchObject({ price: 6.1, matchKind: 'exact', fetchedAt: later(1000) });
    expect(got.get('s1')!.get('p2')).toMatchObject({ price: null, matchKind: 'missing' });
    expect(got.get('s2')!.get('p1')).toMatchObject({ price: 6.4, matchKind: 'name' });
    expect(got.has('s3')).toBe(false);
    expect((await repo.count()).rows).toBe(3);
    await h.close();
  });

  it('the database refuses a price on a "missing" row and a missing price on a priced row', async () => {
    const h = freshDb();
    const repo = new PriceCacheRepository(h.db);
    await expect(repo.write([{ storeId: 's', productId: 'p', price: 3, matchKind: 'missing', itemCode: null, itemName: null, fetchedAt: T0 }])).rejects.toThrow();
    await expect(repo.write([{ storeId: 's', productId: 'p', price: null, matchKind: 'exact', itemCode: null, itemName: null, fetchedAt: T0 }])).rejects.toThrow();
    await h.close();
  });

  it('jobs: due ones come out most valuable first; enqueueing again keeps the better priority; failures back off, then fail for good', async () => {
    const h = freshDb();
    const repo = new PriceCacheRepository(h.db);
    await repo.enqueue([{ storeId: 'a', productIds: ['p2', 'p1'], priority: 50 }, { storeId: 'b', productIds: ['p1'], priority: 10 }], T0);
    await repo.enqueue([{ storeId: 'a', productIds: ['p1', 'p2'], priority: 5 }], T0); // same set, another order: one job, priority 5
    expect(await repo.jobCounts()).toEqual({ queued: 2 });
    const due = await repo.takeDue(10, T0);
    expect(due.map((j) => [j.storeId, j.priority])).toEqual([['a', 5], ['b', 10]]);
    expect(due[0].basketHash).toBe(basketHash(['p1', 'p2']));
    expect(await repo.takeDue(10, T0)).toEqual([]); // both are running now
    await repo.fail(due[0], 'timeout', T0, 60_000, 2);
    await repo.finish(due[1], T0);
    expect(await repo.takeDue(10, later(30_000))).toEqual([]); // backing off
    const again = await repo.takeDue(10, later(60_000));
    expect(again.map((j) => j.storeId)).toEqual(['a']);
    await repo.fail(again[0], 'timeout', later(60_000), 60_000, 2);
    expect(await repo.jobCounts()).toEqual({ done: 1, failed: 1 });
    await repo.enqueue([{ storeId: 'a', productIds: ['p1', 'p2'], priority: 7 }], later(120_000)); // a failed job can be asked for again
    expect((await repo.takeDue(10, later(120_000))).map((j) => [j.storeId, j.attempts])).toEqual([['a', 0]]);
    await h.close();
  });

  it('compare log: recent compares, and pruning of old ones', async () => {
    const h = freshDb();
    const repo = new PriceCacheRepository(h.db);
    await repo.logCompare(['p2', 'p1', 'p1'], 32.08, 34.78, 5, T0);
    await repo.logCompare(['p3'], 31.77, 35.21, 3, later(10 * 86_400_000));
    expect((await repo.comparesSince(later(-1))).map((c) => c.productIds)).toEqual([['p3'], ['p1', 'p2']]);
    await repo.pruneLog(later(86_400_000));
    expect((await repo.comparesSince(later(-1))).length).toBe(1);
    await h.close();
  });
});
