import { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { NominatimGeocoder } from '../geocode/geocoder';
import { PriceIlClient } from '../providers/priceil/client';
import { NOW, setup } from '../providers/priceil/priceil-test-helpers';
import { straightLineDistance } from '../repos/stores';
import { createTestContext } from './context';

/**
 * Phase 9 observability: GET /v1/health reports the database, store data, the price source's rate limit and queue, price-cache
 * freshness and the last background refresh; error responses are logged with their code; /health, /status, /settings and the
 * OpenAPI document never contain a secret.
 */
const closers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

const H = 3_600_000;

/** an app on the real-source wiring (price cache, PriceIL client limiter), with a fixed refresher status */
async function realSourceApp(env: Record<string, string> = {}, apiKey?: string) {
  const s = setup({ env });
  const client = new PriceIlClient({ baseUrl: 'https://api.priceil.dev', apiKey, timeoutMs: 1000, maxRetries: 0, fetchImpl: s.fake.fetchImpl, sleep: async () => {} });
  const app = await buildApp({
    env: s.env, data: s.data, stores: s.stores, distance: straightLineDistance, accounts: s.accounts, geocoder: new NominatimGeocoder('http://127.0.0.1:1'),
    now: () => NOW, prices: s.prices, priceSource: { health: () => client.health() },
    refresher: { status: async () => ({ running: false, lastPlan: { at: '2026-06-10T09:50:00.000Z', jobs: 12 }, jobs: {}, cache: {} }) },
    storeSync: { status: () => ({ ready: true, storeCount: 2, geocoding: null }), prioritize: () => undefined },
  });
  closers.push(() => app.close());
  return { s, client, app };
}

describe('GET /v1/health', () => {
  it('demo data: database round trip and store count; no price source, queue or cache', async () => {
    const ctx = await createTestContext();
    closers.push(ctx.close);
    const res = await ctx.app.inject({ url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    const h = res.json();
    expect(h).toMatchObject({ status: 'ok', provider: 'mock', database: { ok: true }, stores: { ready: true }, priceSource: null, queue: null, cache: null, lastRefresh: null });
    expect(h.stores.count).toBeGreaterThan(0);
    expect(h.database.latencyMs).toBeGreaterThanOrEqual(0);
    expect(h.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('real source: queue depth, cache freshness against PRICE_CACHE_TTL_HOURS, rate-limit state and the last refresh', async () => {
    const { s, app } = await realSourceApp({ PRICE_CACHE_TTL_HOURS: '6' });
    const row = (storeId: string, ageH: number) => ({ storeId, productId: 'prd_1', price: 5, matchKind: 'exact' as const, itemCode: '1', itemName: 'x', fetchedAt: new Date(NOW.getTime() - ageH * H) });
    await s.prices.cache.write([row('1', 1), row('2', 7), row('3', 30)]);
    await s.prices.cache.enqueue([{ storeId: '1', productIds: ['prd_1'], priority: 1 }, { storeId: '2', productIds: ['prd_1'], priority: 1 }], NOW);
    await s.prices.cache.takeDue(1, NOW); // one of them is running

    const h = (await app.inject({ url: '/v1/health' })).json();
    expect(h.status).toBe('ok');
    expect(h.queue).toEqual({ depth: 2, byStatus: { queued: 1, running: 1 } });
    expect(h.cache).toMatchObject({ rows: 3, stale: 2, staleAfterHours: 6 });
    expect(h.cache.oldest).toBe(new Date(NOW.getTime() - 30 * H).toISOString());
    expect(h.cache.newest).toBe(new Date(NOW.getTime() - 1 * H).toISOString());
    expect(h.priceSource).toEqual({ limit: 18, windowSeconds: 60, available: 18, blockedForSeconds: 0, waiting: 0, inFlight: 0, maxInFlight: 2, keyed: false });
    expect(h.lastRefresh).toEqual({ at: '2026-06-10T09:50:00.000Z', jobs: 12 });
  });

  it('degraded while the price source blocks us after a 429; the limiter counts spent requests', async () => {
    const { client, app } = await realSourceApp();
    await client.bucket.acquire();
    await client.bucket.acquire();
    client.bucket.blockFor(30_000);
    const h = (await app.inject({ url: '/v1/health' })).json();
    expect(h.status).toBe('degraded');
    expect(h.priceSource).toMatchObject({ available: 16, blockedForSeconds: 30 });
  });

  it('degraded while the store data is still loading', async () => {
    const ctx = await createTestContext({ storeSync: { status: () => ({ ready: false, storeCount: 0, geocoding: null }), prioritize: () => undefined } });
    closers.push(ctx.close);
    const h = (await ctx.app.inject({ url: '/v1/health' })).json();
    expect(h).toMatchObject({ status: 'degraded', stores: { ready: false, count: 0 } });
  });

  it('503 with status "error" when the database does not answer', async () => {
    const ctx = await createTestContext();
    await ctx.handle.close();
    const res = await ctx.app.inject({ url: '/v1/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ status: 'error', database: { ok: false } });
    await ctx.app.close();
  });
});

describe('no secret in /health, /status, /settings or the OpenAPI document', () => {
  it('the API key, JWT secret, Google key and Redis password appear nowhere', async () => {
    const secrets = { JWT_SECRET: 'jwt-SECRET-0123456789abcdef', GOOGLE_GEOCODING_API_KEY: 'google-SECRET-key-123', REDIS_URL: 'redis://:redis-SECRET-pass@cache.internal:6379' };
    const apiKey = 'priceil-SECRET-key-456';
    const { app } = await realSourceApp({ ...secrets, PRICEIL_API_KEY: apiKey }, apiKey);
    const bodies: string[] = [];
    for (const url of ['/v1/health', '/v1/status', '/v1/settings', '/docs/json']) {
      const res = await app.inject({ url });
      expect(res.statusCode, url).toBe(200);
      bodies.push(res.body);
    }
    for (const body of bodies) {
      for (const secret of [...Object.values(secrets), apiKey, 'redis-SECRET-pass', 'cache.internal']) expect(body).not.toContain(secret);
      expect(body).not.toMatch(/SECRET/);
    }
    expect(JSON.parse(bodies[0]!).priceSource.keyed).toBe(true); // that a key is set is shown, never the key
  });
});

describe('request log: one line per request with duration and, for an error, its code', () => {
  it('logs method, path, status, ms and the stable error code', async () => {
    const lines: any[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        for (const l of String(chunk).split('\n').filter(Boolean)) lines.push(JSON.parse(l));
        cb();
      },
    });
    const ctx = await createTestContext({ logStream: stream });
    closers.push(ctx.close);
    await ctx.app.inject({ url: '/v1/health' });
    await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: 'x' } });
    await ctx.app.inject({ url: '/v1/baskets' });
    await ctx.app.inject({ url: '/v1/nope' });
    const req = lines.filter((l) => l.path);
    const ok = req.find((l) => l.path === '/v1/health')!;
    expect(ok).toMatchObject({ method: 'GET', status: 200 });
    expect(ok.code).toBeUndefined();
    expect(ok.msg).toMatch(/^GET \/v1\/health 200 \d+ms$/);
    expect(typeof ok.ms).toBe('number');
    expect(req.find((l) => l.path === '/v1/baskets/compare')).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', level: 40 });
    expect(req.find((l) => l.path === '/v1/baskets/compare')!.msg).toMatch(/^POST \/v1\/baskets\/compare 400 \d+ms VALIDATION_ERROR$/);
    expect(req.find((l) => l.path === '/v1/baskets')).toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
    expect(req.find((l) => l.path === '/v1/nope')).toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});
