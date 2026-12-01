import { describe, expect, it } from 'vitest';
import { PriceIlClient } from './client';
import { PriceIlProvider } from './priceil-provider';

/**
 * OPTIONAL live smoke test against the real PriceIL API. Runs only with PRICEIL_LIVE=1 (never in CI by default).
 * Uses about 6 requests, well inside the free tier (20 / 60 s); PRICEIL_API_KEY is used when set.
 */
describe.skipIf(process.env.PRICEIL_LIVE !== '1')('PriceIL live smoke test', () => {
  const client = new PriceIlClient({ baseUrl: process.env.PRICEIL_BASE_URL ?? 'https://api.priceil.dev', apiKey: process.env.PRICEIL_API_KEY || undefined, timeoutMs: 20_000, maxRetries: 3 });
  const provider = new PriceIlProvider({ client, ttl: { search: 60, groups: 60, basket: 60 } });

  it('chains, group search, basket compare and per-store total work end to end', { timeout: 120_000 }, async () => {
    const chains = await client.get<Array<{ chainId: string }>>('/stores/chains');
    expect(chains.length).toBeGreaterThan(5);

    const items = await provider.searchProducts('ביצים', 5);
    expect(items.length).toBeGreaterThan(0);
    const groupIds = items.slice(0, 2).map((i) => Number(i.itemCode.slice(2)));
    const refs = groupIds.map((id) => ({ kind: 'group' as const, id }));

    const rows = await provider.compareBasket(refs);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => Number.isFinite(r.total) && r.total >= 0)).toBe(true);

    const best = rows.sort((a, b) => b.found - a.found || a.total - b.total)[0];
    const total = await provider.basketTotal(best.storeId, refs);
    expect(total.items.length).toBeGreaterThan(0);
    expect(total.items.every((i) => Number.isFinite(i.price) && [null, 'name', 'chain'].includes(i.fallback))).toBe(true);
    console.log(`[live] ${client.stats.network} requests; best store ${best.storeId} found ${best.found}/${refs.length}`);
  });
});
