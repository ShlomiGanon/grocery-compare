import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES } from '@grocery/shared';
import { ProviderUnavailableError } from '../compare/service';
import { PriceIlError } from '../providers/priceil/client';
import { createTestContext } from './context';

/** Every error response carries { error: { code, message } } with a code from API_ERROR_CODES and the status documented for it. */
function expectCode(res: { statusCode: number; json(): any }, code: keyof typeof API_ERROR_CODES) {
  expect(res.json()).toMatchObject({ error: { code, message: expect.any(String) } });
  expect(res.statusCode).toBe(API_ERROR_CODES[code]);
}

describe('stable error codes', () => {
  it('validation, unknown route, missing token, unknown basket, wrong login', async () => {
    const ctx = await createTestContext({ empty: true });
    expectCode(await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [] } }), 'VALIDATION_ERROR');
    expectCode(await ctx.app.inject({ url: '/v1/no-such-route' }), 'NOT_FOUND');
    expectCode(await ctx.app.inject({ url: '/v1/baskets' }), 'UNAUTHORIZED');
    const token = (await ctx.app.inject({ method: 'POST', url: '/v1/auth/anonymous' })).json().token;
    expectCode(await ctx.app.inject({ url: '/v1/baskets/00000000-0000-4000-8000-000000000000', headers: { authorization: `Bearer ${token}` } }), 'NOT_FOUND');
    expectCode(await ctx.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'nobody@example.com', password: 'wrong-password' } }), 'INVALID_CREDENTIALS');
    await ctx.close();
  });

  it('the API rate limit is RATE_LIMITED', async () => {
    const ctx = await createTestContext({ empty: true, env: { RATE_LIMIT_MAX: '1' } });
    await ctx.app.inject({ url: '/v1/settings' });
    expectCode(await ctx.app.inject({ url: '/v1/settings' }), 'RATE_LIMITED');
    await ctx.close();
  });

  it('price-source failures are PROVIDER_UNAVAILABLE (502) or PROVIDER_RATE_LIMIT (503), never INTERNAL', async () => {
    const ctx = await createTestContext({ empty: true });
    ctx.app.get('/test/source-down', async () => { throw new PriceIlError(503, 'down'); });
    ctx.app.get('/test/source-quota', async () => { throw new PriceIlError(429, 'quota'); });
    ctx.app.get('/test/no-breakdown', async () => { throw new ProviderUnavailableError('nothing answered'); });
    ctx.app.get('/test/bug', async () => { throw new Error('a bug'); });
    expectCode(await ctx.app.inject({ url: '/test/source-down' }), 'PROVIDER_UNAVAILABLE');
    expectCode(await ctx.app.inject({ url: '/test/source-quota' }), 'PROVIDER_RATE_LIMIT');
    expectCode(await ctx.app.inject({ url: '/test/no-breakdown' }), 'PROVIDER_UNAVAILABLE');
    const bug = await ctx.app.inject({ url: '/test/bug' });
    expectCode(bug, 'INTERNAL');
    expect(bug.json().error.message).toBe('Internal server error'); // internal details never leak
    await ctx.close();
  });
});
