import { afterEach, describe, expect, it } from 'vitest';
import { mergePreferences } from '../repos/accounts';
import { createTestContext } from './context';

/**
 * Phase 7: preferences follow the user across sessions, and logging in from a device that was used anonymously MERGES that
 * anonymous account into the account (the account's values win on conflict, the anonymous data fills gaps) instead of dropping it.
 */
type Ctx = Awaited<ReturnType<typeof createTestContext>>;
const open: Ctx[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});
const ctx = async () => {
  const c = await createTestContext();
  open.push(c);
  return c;
};

const TLV = { lat: 32.0809, lng: 34.7806, label: 'תל אביב', area: 'תל אביב' };
const HAIFA = { lat: 32.794, lng: 34.9896, label: 'חיפה', area: 'חיפה' };
const JLM = { lat: 31.7683, lng: 35.2137, label: 'ירושלים', area: 'ירושלים' };
const CREDS = { email: 'dana@example.com', password: 'correct-horse' };

async function anonymous(c: Ctx) {
  return (await c.app.inject({ method: 'POST', url: '/v1/auth/anonymous' })).json().token as string;
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const putPrefs = (c: Ctx, t: string, p: Record<string, unknown>) => c.app.inject({ method: 'PUT', url: '/v1/me/preferences', headers: bearer(t), payload: p });
const getPrefs = async (c: Ctx, t: string) => (await c.app.inject({ method: 'GET', url: '/v1/me/preferences', headers: bearer(t) })).json();
const login = (c: Ctx, t?: string) => c.app.inject({ method: 'POST', url: '/v1/auth/login', headers: t ? bearer(t) : {}, payload: CREDS });
const register = async (c: Ctx, t?: string) => (await c.app.inject({ method: 'POST', url: '/v1/auth/register', headers: t ? bearer(t) : {}, payload: CREDS })).json().token as string;
const item = (productId: string) => ({ productId, nameHe: productId, qty: 1 });

describe('preferences', () => {
  it('ranking mode, radius, last and recent locations round-trip; the server stamps savedAt', async () => {
    const c = await ctx();
    const t = await anonymous(c);
    const before = await getPrefs(c, t);
    expect(before).toMatchObject({ rankingMode: 'cheapest', radiusKm: 5, lastLocation: null, recentLocations: [] });
    expect(before.savedAt).toBeUndefined();
    const r = await putPrefs(c, t, { rankingMode: 'nearest', radiusKm: 8, lastLocation: TLV, recentLocations: [TLV, HAIFA] });
    expect(r.statusCode).toBe(200);
    const after = await getPrefs(c, t);
    expect(after).toMatchObject({ rankingMode: 'nearest', radiusKm: 8, lastLocation: TLV, recentLocations: [TLV, HAIFA] });
    expect(typeof after.savedAt).toBe('string');
  });

  it('more than 3 recent locations is rejected', async () => {
    const c = await ctx();
    const t = await anonymous(c);
    const r = await putPrefs(c, t, { recentLocations: [TLV, HAIFA, JLM, TLV] });
    expect(r.statusCode).toBe(400);
  });

  it('set in one session, read in another after login (two devices)', async () => {
    const c = await ctx();
    const deviceA = await register(c, await anonymous(c));
    await putPrefs(c, deviceA, { rankingMode: 'balanced', radiusKm: 12, distanceWeight: 0.8, lastLocation: HAIFA, recentLocations: [HAIFA] });
    // device B: a fresh anonymous session that never set anything, then logs in
    const deviceB = (await login(c, await anonymous(c))).json().token as string;
    expect(await getPrefs(c, deviceB)).toMatchObject({ rankingMode: 'balanced', radiusKm: 12, distanceWeight: 0.8, lastLocation: HAIFA, recentLocations: [HAIFA] });
  });

  it('GET /v1/me: anonymous, then the logged-in email', async () => {
    const c = await ctx();
    const t = await anonymous(c);
    expect((await c.app.inject({ method: 'GET', url: '/v1/me', headers: bearer(t) })).json()).toMatchObject({ email: null, isAnonymous: true });
    const reg = await register(c, t);
    expect((await c.app.inject({ method: 'GET', url: '/v1/me', headers: bearer(reg) })).json()).toMatchObject({ email: CREDS.email, isAnonymous: false });
    expect((await c.app.inject({ method: 'GET', url: '/v1/me' })).statusCode).toBe(401);
  });
});

describe('login merges the anonymous account', () => {
  it('the account wins on conflict, the anonymous preferences fill gaps, recent locations are joined', async () => {
    const c = await ctx();
    const acct = await register(c);
    await putPrefs(c, acct, { rankingMode: 'nearest', radiusKm: 10, clubs: [], lastLocation: null, recentLocations: [HAIFA] });
    const anon = await anonymous(c);
    await putPrefs(c, anon, { rankingMode: 'balanced', radiusKm: 3, clubs: ['shufersal'], lastLocation: TLV, recentLocations: [TLV, HAIFA, JLM] });
    const r = await login(c, anon);
    expect(r.statusCode).toBe(200);
    expect(r.json().merged).toEqual({ baskets: 0, preferences: true });
    const p = await getPrefs(c, r.json().token);
    expect(p.rankingMode).toBe('nearest'); // conflict: the account's
    expect(p.radiusKm).toBe(10);
    expect(p.clubs).toEqual(['shufersal']); // gap (empty list) filled
    expect(p.lastLocation).toEqual(TLV); // gap (null) filled
    expect(p.recentLocations).toEqual([HAIFA, TLV, JLM]); // the account's first, no duplicates, at most 3
  });

  it('an account that never saved preferences takes the anonymous ones as they are', async () => {
    const c = await ctx();
    await register(c);
    const anon = await anonymous(c);
    await putPrefs(c, anon, { rankingMode: 'balanced', radiusKm: 7, lastLocation: JLM, recentLocations: [JLM] });
    const r = await login(c, anon);
    expect(await getPrefs(c, r.json().token)).toMatchObject({ rankingMode: 'balanced', radiusKm: 7, lastLocation: JLM, recentLocations: [JLM] });
  });

  it('anonymous baskets survive: moved over, exact duplicates dropped, same name with other items renamed', async () => {
    const c = await ctx();
    const acct = await register(c);
    const post = (t: string, b: Record<string, unknown>) => c.app.inject({ method: 'POST', url: '/v1/baskets', headers: bearer(t), payload: b });
    await post(acct, { name: 'שבועי', items: [item('a')] });
    await post(acct, { name: 'שישי', items: [item('b')] });
    const anon = await anonymous(c);
    await post(anon, { name: 'שבועי', items: [item('a')] }); // exact duplicate
    await post(anon, { name: 'שישי', items: [item('c')] }); // same name, other items
    await post(anon, { name: 'מסיבה', items: [item('d')] }); // new
    const r = await login(c, anon);
    expect(r.json().merged).toMatchObject({ baskets: 2 });
    const names = (await c.app.inject({ method: 'GET', url: '/v1/baskets', headers: bearer(r.json().token) })).json().items.map((b: { name: string }) => b.name).sort();
    expect(names).toEqual(['מסיבה', 'שבועי', 'שישי', 'שישי (2)'].sort());
    // the anonymous account is gone; its token no longer reaches any data
    expect((await c.app.inject({ method: 'GET', url: '/v1/me', headers: bearer(anon) })).statusCode).toBe(401);
  });

  it('login without a token, or with the same account\'s token, merges nothing; a wrong password merges nothing', async () => {
    const c = await ctx();
    const acct = await register(c);
    expect((await login(c)).json().merged).toBeUndefined();
    expect((await login(c, acct)).json().merged).toBeUndefined();
    const anon = await anonymous(c);
    await c.app.inject({ method: 'POST', url: '/v1/baskets', headers: bearer(anon), payload: { name: 'x', items: [] } });
    const bad = await c.app.inject({ method: 'POST', url: '/v1/auth/login', headers: bearer(anon), payload: { ...CREDS, password: 'wrong-password' } });
    expect(bad.statusCode).toBe(401);
    expect((await c.app.inject({ method: 'GET', url: '/v1/baskets', headers: bearer(anon) })).json().items).toHaveLength(1);
  });

  it('a registered (not anonymous) account is never merged into another one', async () => {
    const c = await ctx();
    await register(c);
    const other = (await c.app.inject({ method: 'POST', url: '/v1/auth/register', payload: { email: 'other@example.com', password: 'another-pass' } })).json().token;
    await c.app.inject({ method: 'POST', url: '/v1/baskets', headers: bearer(other), payload: { name: 'שלי', items: [] } });
    const r = await login(c, other);
    expect(r.json().merged).toEqual({ baskets: 0, preferences: false });
    expect((await c.app.inject({ method: 'GET', url: '/v1/baskets', headers: bearer(other) })).json().items).toHaveLength(1);
  });
});

describe('mergePreferences (rules)', () => {
  it('gaps are missing, null or empty lists; scalars set on the account win', () => {
    const { merged, changed } = mergePreferences({ savedAt: 'x', radiusKm: 5, clubs: [], lastLocation: null }, { savedAt: 'y', radiusKm: 9, clubs: ['a'], lastLocation: TLV, includeUnlocated: true });
    expect(merged).toMatchObject({ radiusKm: 5, clubs: ['a'], lastLocation: TLV, includeUnlocated: true, savedAt: 'x' });
    expect(changed).toBe(true);
    expect(mergePreferences({ savedAt: 'x', radiusKm: 5 }, {}).changed).toBe(false);
  });
});

describe('onboarding endpoints (demo data)', () => {
  it('GET /v1/baskets/sample: a few everyday products the source carries', async () => {
    const c = await ctx();
    const r = await c.app.inject({ method: 'GET', url: '/v1/baskets/sample' });
    expect(r.statusCode).toBe(200);
    const items = r.json().items as Array<{ productId: string; nameHe: string; qty: number }>;
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(new Set(items.map((i) => i.productId)).size).toBe(items.length);
    for (const i of items) expect(i.qty).toBe(1);
  });

  it('GET /v1/baskets/sample: the curated staples by barcode come first, in their order; unknown barcodes are skipped', async () => {
    // demo barcodes: eggs, bread, milk, plus one the source does not carry
    const c = await createTestContext({ sampleBasket: { barcodes: ['7290000100073', '7290000200017', '0000000000000', '7290000100011'] } });
    open.push(c);
    const items = (await c.app.inject({ method: 'GET', url: '/v1/baskets/sample' })).json().items as Array<{ nameHe: string }>;
    expect(items.map((i) => i.nameHe)).toEqual([expect.stringContaining('ביצים'), expect.stringContaining('לחם'), expect.stringContaining('חלב')]);
  });

  it('GET /v1/baskets/sample: fewer than 3 known staples → the search fallback fills the basket', async () => {
    const c = await createTestContext({ sampleBasket: { barcodes: ['7290000100073', '0000000000000'], queries: ['חלב', 'לחם', 'במבה'] } });
    open.push(c);
    const items = (await c.app.inject({ method: 'GET', url: '/v1/baskets/sample' })).json().items as Array<{ nameHe: string }>;
    expect(items).toHaveLength(3);
    expect(items[2]!.nameHe).toContain('במבה');
  });

  it('POST /v1/areas/prepare: area name; no pre-warm with demo data (nothing to fetch)', async () => {
    const c = await ctx();
    const r = await c.app.inject({ method: 'POST', url: '/v1/areas/prepare', payload: { location: { lat: TLV.lat, lng: TLV.lng }, radiusKm: 5 } });
    expect(r.statusCode).toBe(200);
    expect(r.json().prewarm).toEqual({ enabled: false, queued: 0 });
    expect(typeof r.json().area).toBe('string');
  });
});
