import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { InjectOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext } from './context';

/**
 * Phase 9: one integration test per endpoint of docs/API.md, on the real app (Fastify + SQLite, demo data): the success answer and
 * its typical error. The list below must equal both the OpenAPI document (every route the app registers) and the endpoints
 * docs/API.md documents, so a new route cannot go untested or undocumented. Deeper behaviour of each endpoint has its own suites
 * (compare.integration, compare-shape, price-cache-compare, account-merge, clubs, settings-unlocated, health, ...).
 */
export const ENDPOINTS = [
  'GET /v1/health',
  'GET /v1/status',
  'GET /v1/settings',
  'GET /v1/clubs',
  'GET /v1/products/search',
  'GET /v1/stores/near',
  'GET /v1/geocode',
  'POST /v1/areas/prepare',
  'POST /v1/baskets/compare',
  'GET /v1/compare/stream',
  'GET /v1/baskets/sample',
  'POST /v1/auth/anonymous',
  'POST /v1/auth/register',
  'POST /v1/auth/login',
  'POST /v1/auth/google',
  'GET /v1/me',
  'GET /v1/me/preferences',
  'PUT /v1/me/preferences',
  'GET /v1/baskets',
  'POST /v1/baskets',
  'GET /v1/baskets/{id}',
  'PUT /v1/baskets/{id}',
  'DELETE /v1/baskets/{id}',
] as const;

const TLV = { lat: 32.0809, lng: 34.7806 };
const prewarmed: unknown[] = [];
let ctx: Awaited<ReturnType<typeof createTestContext>>;
const inject = (o: InjectOptions) => ctx.app.inject(o);
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const anonymous = async () => (await inject({ method: 'POST', url: '/v1/auth/anonymous' })).json().token as string;
const productIds = async (q: string, n = 2) => (await inject({ url: `/v1/products/search?q=${encodeURIComponent(q)}&limit=${n}` })).json().items.map((p: any) => p.id) as string[];
const covered = new Set<string>();
const hit = (e: (typeof ENDPOINTS)[number]) => covered.add(e);

beforeAll(async () => {
  ctx = await createTestContext({
    geocoder: { search: async (q) => (q.includes('דיזנגוף') ? [{ label: 'דיזנגוף 50, תל אביב-יפו', location: TLV, kind: 'street' } as any] : []) },
    refresher: { status: async () => ({ running: false, lastPlan: null }), prewarm: async (area) => (prewarmed.push(area), 7) },
  });
});
afterAll(async () => {
  await ctx.close();
  // every endpoint of the list was called by a test below
  expect([...ENDPOINTS].filter((e) => !covered.has(e))).toEqual([]);
});

describe('the endpoint list matches the app and the documentation', () => {
  it('equals the routes in the OpenAPI document', async () => {
    const doc = (await inject({ url: '/docs/json' })).json();
    const routes = Object.entries(doc.paths as Record<string, Record<string, unknown>>).flatMap(([path, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${path}`));
    expect(routes.sort()).toEqual([...ENDPOINTS].sort());
  });
  it('every endpoint is documented in docs/API.md, and nothing else is', () => {
    const md = readFileSync(resolve(__dirname, '../../../../docs/API.md'), 'utf8');
    const documented = [...md.matchAll(/^### `(GET|POST|PUT|DELETE) (\/v1\/[^`]+)`/gm)].map((m) => `${m[1]} ${m[2]}`);
    expect(documented.sort()).toEqual([...ENDPOINTS].sort());
  });
});

describe('meta', () => {
  it('GET /v1/health', async () => {
    hit('GET /v1/health');
    const res = await inject({ url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', provider: 'mock', database: { ok: true } });
  });
  it('GET /v1/status', async () => {
    hit('GET /v1/status');
    const res = await inject({ url: '/v1/status' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ provider: 'mock', stores: { ready: true }, prices: { running: false } });
    expect(res.json().stores.count).toBeGreaterThan(0);
  });
  it('GET /v1/settings', async () => {
    hit('GET /v1/settings');
    const s = (await inject({ url: '/v1/settings' })).json();
    expect(s.borrowedPriceRatio.min).toBeLessThanOrEqual(s.borrowedPriceRatio.default);
    expect(s.borrowedPriceRatio.default).toBeLessThanOrEqual(s.borrowedPriceRatio.max);
  });
});

describe('catalog and location', () => {
  it('GET /v1/clubs', async () => {
    hit('GET /v1/clubs');
    const c = (await inject({ url: '/v1/clubs' })).json();
    expect(c.demo).toBe(true);
    expect(c.items.length).toBeGreaterThan(0);
    expect(c.chains.length).toBeGreaterThan(0);
  });
  it('GET /v1/products/search: results, and 400 for a too-short query', async () => {
    hit('GET /v1/products/search');
    const res = await inject({ url: `/v1/products/search?q=${encodeURIComponent('חלב')}&limit=3` });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.length).toBeGreaterThan(0);
    expect(res.json().items.length).toBeLessThanOrEqual(3);
    const bad = await inject({ url: '/v1/products/search?q=' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION_ERROR');
  });
  it('GET /v1/stores/near: nearest first, within the radius; 400 without coordinates', async () => {
    hit('GET /v1/stores/near');
    const items = (await inject({ url: `/v1/stores/near?lat=${TLV.lat}&lng=${TLV.lng}&radiusKm=3` })).json().items;
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((s: any) => s.distanceKm <= 3)).toBe(true);
    expect(items.map((s: any) => s.distanceKm)).toEqual([...items.map((s: any) => s.distanceKm)].sort((a: number, b: number) => a - b));
    expect((await inject({ url: '/v1/stores/near' })).statusCode).toBe(400);
  });
  it('GET /v1/geocode: matches, and 400 for a one-letter query', async () => {
    hit('GET /v1/geocode');
    const res = await inject({ url: `/v1/geocode?q=${encodeURIComponent('דיזנגוף 50 תל אביב')}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().items[0]).toMatchObject({ label: 'דיזנגוף 50, תל אביב-יפו', location: TLV });
    expect((await inject({ url: '/v1/geocode?q=a' })).statusCode).toBe(400);
  });
  it('POST /v1/areas/prepare: the area name and the pre-warm it queued', async () => {
    hit('POST /v1/areas/prepare');
    const ids = await productIds('חלב', 1);
    const res = await inject({ method: 'POST', url: '/v1/areas/prepare', payload: { location: TLV, radiusKm: 4, productIds: ids } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ prewarm: { enabled: true, queued: 7 } });
    expect(typeof res.json().area).toBe('string');
    expect(prewarmed.at(-1)).toEqual({ lat: TLV.lat, lng: TLV.lng, radiusKm: 4, productIds: ids });
    expect((await inject({ method: 'POST', url: '/v1/areas/prepare', payload: { location: { lat: 200, lng: 0 } } })).statusCode).toBe(400);
  });
});

describe('comparison', () => {
  const body = async () => ({ items: (await productIds('חלב')).map((productId) => ({ productId, qty: 1 })), location: TLV, radiusKm: 5 });
  it('POST /v1/baskets/compare: ranked stores; 400 for an empty basket', async () => {
    hit('POST /v1/baskets/compare');
    const res = await inject({ method: 'POST', url: '/v1/baskets/compare', payload: await body() });
    expect(res.statusCode).toBe(200);
    const r = res.json();
    expect(r.options.length).toBeGreaterThan(0);
    expect(r.options.map((o: any) => o.rank)).toEqual(r.options.map((_: unknown, i: number) => i + 1));
    expect(r.meta.provider).toBe('mock');
    const bad = await inject({ method: 'POST', url: '/v1/baskets/compare', payload: { ...(await body()), items: [] } });
    expect(bad.statusCode).toBe(400);
  });
  it('GET /v1/compare/stream: progress events, then "done" with the same answer as the POST; 400 for a bad q', async () => {
    hit('GET /v1/compare/stream');
    const b = await body();
    const res = await inject({ url: `/v1/compare/stream?q=${Buffer.from(JSON.stringify(b)).toString('base64url')}` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    const done = JSON.parse(/event: done\ndata: (.*)/.exec(res.body)![1]!);
    const post = (await inject({ method: 'POST', url: '/v1/baskets/compare', payload: b })).json();
    expect(done.options.map((o: any) => [o.store.id, o.finalTotal])).toEqual(post.options.map((o: any) => [o.store.id, o.finalTotal]));
    expect((await inject({ url: '/v1/compare/stream?q=not-json' })).statusCode).toBe(400);
  });
  it('GET /v1/baskets/sample: a starter basket of products the source carries', async () => {
    hit('GET /v1/baskets/sample');
    const items = (await inject({ url: '/v1/baskets/sample' })).json().items;
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items.every((i: any) => i.productId && i.nameHe && i.qty === 1)).toBe(true);
  });
});

describe('auth and account', () => {
  const email = `endpoints-${Date.now()}@example.com`;
  it('POST /v1/auth/anonymous', async () => {
    hit('POST /v1/auth/anonymous');
    const res = await inject({ method: 'POST', url: '/v1/auth/anonymous' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ user: { email: null, isAnonymous: true } });
    expect(res.json().token).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
  });
  it('POST /v1/auth/register: upgrades the anonymous account; 409 for a taken email; 400 for a short password', async () => {
    hit('POST /v1/auth/register');
    const anon = await anonymous();
    const res = await inject({ method: 'POST', url: '/v1/auth/register', headers: bearer(anon), payload: { email, password: 'password-1' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ email, isAnonymous: false });
    const again = await inject({ method: 'POST', url: '/v1/auth/register', payload: { email, password: 'password-1' } });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('EMAIL_TAKEN');
    expect((await inject({ method: 'POST', url: '/v1/auth/register', payload: { email: 'x@example.com', password: 'short' } })).statusCode).toBe(400);
  });
  it('POST /v1/auth/login: a token; 401 INVALID_CREDENTIALS for a wrong password', async () => {
    hit('POST /v1/auth/login');
    const ok = await inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password: 'password-1' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.email).toBe(email);
    const bad = await inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password: 'password-2' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('INVALID_CREDENTIALS');
  });
  it('POST /v1/auth/google: reserved, 501 NOT_IMPLEMENTED', async () => {
    hit('POST /v1/auth/google');
    const res = await inject({ method: 'POST', url: '/v1/auth/google' });
    expect(res.statusCode).toBe(501);
    expect(res.json().error.code).toBe('NOT_IMPLEMENTED');
  });
  it('GET /v1/me: the token’s account; 401 without a token', async () => {
    hit('GET /v1/me');
    const token = (await inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password: 'password-1' } })).json().token;
    expect((await inject({ url: '/v1/me', headers: bearer(token) })).json()).toMatchObject({ email, isAnonymous: false });
    const anon = await inject({ url: '/v1/me' });
    expect(anon.statusCode).toBe(401);
    expect(anon.json().error.code).toBe('UNAUTHORIZED');
  });
  it('GET and PUT /v1/me/preferences: defaults, a saved round trip, 400 for an out-of-range radius, 401 without a token', async () => {
    hit('GET /v1/me/preferences');
    hit('PUT /v1/me/preferences');
    const token = await anonymous();
    const fresh = (await inject({ url: '/v1/me/preferences', headers: bearer(token) })).json();
    expect(fresh.savedAt).toBeUndefined();
    const prefs = { ...fresh, clubs: ['shufersal_club'], rankingMode: 'nearest', radiusKm: 7, lastLocation: { ...TLV, label: 'בית', area: 'תל אביב-יפו' }, recentLocations: [{ ...TLV, label: 'בית', area: 'תל אביב-יפו' }] };
    const put = await inject({ method: 'PUT', url: '/v1/me/preferences', headers: bearer(token), payload: prefs });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ clubs: ['shufersal_club'], rankingMode: 'nearest', radiusKm: 7 });
    expect(put.json().savedAt).toEqual(expect.any(String));
    expect((await inject({ url: '/v1/me/preferences', headers: bearer(token) })).json()).toMatchObject({ radiusKm: 7, lastLocation: { label: 'בית' } });
    expect((await inject({ method: 'PUT', url: '/v1/me/preferences', headers: bearer(token), payload: { ...prefs, radiusKm: 500 } })).statusCode).toBe(400);
    expect((await inject({ url: '/v1/me/preferences' })).statusCode).toBe(401);
  });
});

describe('saved baskets', () => {
  it('POST, GET (list and one), PUT and DELETE /v1/baskets; 404 for another account’s basket; 401 without a token', async () => {
    for (const e of ['GET /v1/baskets', 'POST /v1/baskets', 'GET /v1/baskets/{id}', 'PUT /v1/baskets/{id}', 'DELETE /v1/baskets/{id}'] as const) hit(e);
    const token = await anonymous();
    const [a] = await productIds('חלב', 1);
    const created = await inject({ method: 'POST', url: '/v1/baskets', headers: bearer(token), payload: { name: 'שבועי', items: [{ productId: a, qty: 2, nameHe: 'חלב' }] } });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    expect((await inject({ url: '/v1/baskets', headers: bearer(token) })).json().items.map((b: any) => b.id)).toEqual([id]);
    expect((await inject({ url: `/v1/baskets/${id}`, headers: bearer(token) })).json()).toMatchObject({ name: 'שבועי', items: [{ productId: a, qty: 2 }] });
    const put = await inject({ method: 'PUT', url: `/v1/baskets/${id}`, headers: bearer(token), payload: { name: 'שבת', items: [] } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ id, name: 'שבת', items: [] });
    // another account cannot see, change or delete it
    const other = await anonymous();
    expect((await inject({ url: `/v1/baskets/${id}`, headers: bearer(other) })).statusCode).toBe(404);
    expect((await inject({ method: 'DELETE', url: `/v1/baskets/${id}`, headers: bearer(other) })).statusCode).toBe(404);
    expect((await inject({ method: 'DELETE', url: `/v1/baskets/${id}`, headers: bearer(token) })).statusCode).toBe(204);
    expect((await inject({ url: `/v1/baskets/${id}`, headers: bearer(token) })).json().error.code).toBe('NOT_FOUND');
    expect((await inject({ url: '/v1/baskets/not-a-uuid', headers: bearer(token) })).statusCode).toBe(400);
    expect((await inject({ url: '/v1/baskets' })).statusCode).toBe(401);
  });
});
