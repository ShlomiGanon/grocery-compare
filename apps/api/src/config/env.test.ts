import { describe, expect, it } from 'vitest';
import { loadEnv } from './env';

describe('loadEnv', () => {
  it('defaults to the mock provider; PriceIL settings have defaults', () => {
    const e = loadEnv({ NODE_ENV: 'test' });
    expect(e.PRICE_PROVIDER).toBe('mock');
    expect(e.PRICEIL_BASE_URL).toBe('https://api.priceil.dev');
    expect(e.PRICEIL_API_KEY).toBeUndefined();
    expect(e.PRICEIL_RATE_LIMIT).toBeUndefined(); // 20 without a key, 500 with a key: decided by the client
    expect(e.PRICEIL_TOP_CANDIDATES).toBe(5);
    expect(e.PRICEIL_STORE_GEOCODE).toBe('address');
    expect(e.STORE_SYNC_INTERVAL_HOURS).toBe(24);
  });
  it('an empty value ("KEY=" in .env) means unset', () => {
    const e = loadEnv({ NODE_ENV: 'test', PRICEIL_BASE_URL: '', PRICEIL_API_KEY: '', PRICEIL_RATE_LIMIT: '', REDIS_URL: '' });
    expect(e.PRICEIL_BASE_URL).toBe('https://api.priceil.dev');
    expect(e.PRICEIL_API_KEY).toBeUndefined();
    expect(e.PRICEIL_RATE_LIMIT).toBeUndefined();
    expect(e.REDIS_URL).toBeUndefined();
  });
  it('rejects an unknown provider', () => {
    expect(() => loadEnv({ NODE_ENV: 'test', PRICE_PROVIDER: 'nope' })).toThrow(/Invalid environment/);
  });
  it('the borrowed-price ratio: default 3 within the range 1.5-10, all configurable; inconsistent values are rejected at startup', () => {
    expect(loadEnv({ NODE_ENV: 'test' })).toMatchObject({ PRICEIL_MAX_BORROWED_PRICE_RATIO: 3, PRICEIL_MIN_BORROWED_PRICE_RATIO: 1.5, PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT: 10, MAX_UNLOCATED_STORES: 3 });
    expect(loadEnv({ NODE_ENV: 'test', PRICEIL_MAX_BORROWED_PRICE_RATIO: '0' }).PRICEIL_MAX_BORROWED_PRICE_RATIO).toBe(0); // 0 = off is always allowed
    expect(() => loadEnv({ NODE_ENV: 'test', PRICEIL_MIN_BORROWED_PRICE_RATIO: '5', PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT: '4' })).toThrow(/PRICEIL_MIN_BORROWED_PRICE_RATIO/);
    expect(() => loadEnv({ NODE_ENV: 'test', PRICEIL_MAX_BORROWED_PRICE_RATIO: '12' })).toThrow(/must be 0 \(off\) or within 1.5-10/);
    expect(() => loadEnv({ NODE_ENV: 'test', PRICEIL_MAX_BORROWED_PRICE_RATIO: '1' })).toThrow(/within 1.5-10/);
  });
});
