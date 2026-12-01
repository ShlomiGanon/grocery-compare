import { describe, expect, it, vi } from 'vitest';
import { addVat, matchKey, normalizeGtin, normalizeHebrewName, normalizeUnit } from './normalize/canonical';
import { HttpError, ResilientHttpClient } from './http';

describe('normalisation helpers', () => {
  it('normalises GTINs (leading zeros ignored, junk rejected)', () => {
    expect(normalizeGtin('07290000100011')).toBe('7290000100011');
    expect(normalizeGtin('abc')).toBeNull();
  });
  it('matchKey equates produce names across chains', () => {
    const k = (n: string) => matchKey({ nameHe: n, category: 'Produce', unit: 'kg' });
    expect(k('עגבניות')).toBe(k('עגבנייה טרייה במשקל'));
    expect(k('עגבניות')).toBe(k('עגבניות (ארוז)'));
    expect(k('מלפפונים')).not.toBe(k('עגבניות'));
  });
  it('normalises Hebrew names (niqqud, quotes, plural, multi-word synonyms)', () => {
    expect(normalizeHebrewName('תפוחי אדמה')).toBe(normalizeHebrewName('תפוח-אדמה טרי'));
    expect(normalizeHebrewName('גֶּזֶר')).toBe('גזר');
  });
  it('normalises units and VAT', () => {
    expect(normalizeUnit(500, 'גרם')).toEqual({ value: 0.5, unit: 'kg' });
    expect(normalizeUnit(750, 'מ"ל')).toEqual({ value: 0.75, unit: 'l' });
    expect(normalizeUnit(6, 'יח')).toEqual({ value: 6, unit: 'unit' });
    expect(addVat(10)).toBe(11.8);
  });
});

const res = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

describe('ResilientHttpClient', () => {
  const mk = (fetchImpl: typeof fetch, extra = {}) => {
    const sleep = vi.fn(async () => {});
    return { sleep, c: new ResilientHttpClient({ baseUrl: 'http://x.test/api/', fetchImpl, sleep, rps: 0, maxRetries: 3, ...extra }) };
  };

  it('retries 5xx and 429 with backoff, then succeeds', async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValueOnce(res(503)).mockResolvedValueOnce(res(429, {}, { 'retry-after': '2' })).mockResolvedValueOnce(res(200, { ok: 1 }));
    const { c, sleep } = mk(f);
    expect(await c.getJson('items', { q: 'a' })).toEqual({ ok: 1 });
    expect(f).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledWith(2000); // Retry-After honoured
  });
  it('does not retry 4xx', async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(res(404));
    const { c } = mk(f);
    await expect(c.getJson('x')).rejects.toBeInstanceOf(HttpError);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('gives up after maxRetries and retries network errors', async () => {
    const f = vi.fn<typeof fetch>().mockRejectedValue(new Error('ECONNRESET'));
    const { c } = mk(f, { maxRetries: 2 });
    await expect(c.getJson('x')).rejects.toThrow('ECONNRESET');
    expect(f).toHaveBeenCalledTimes(3);
  });
  it('aborts on timeout', async () => {
    const f: typeof fetch = (_u, init) => new Promise((_r, rej) => init!.signal!.addEventListener('abort', () => rej(new Error('aborted'))));
    const { c } = mk(f, { timeoutMs: 20, maxRetries: 0 });
    await expect(c.getJson('x')).rejects.toThrow('aborted');
  });
});
