import { describe, expect, it } from 'vitest';
import { LruCache } from '../../cache/cache';
import { HEBREW } from '../../logging';
import { backgroundUrgency, PriceIlClient, PriceIlError, TokenBucket, URGENCY, userUrgency } from './client';
import { envelope, errorEnvelope, fakePriceIl } from './fake-priceil';

/** a virtual clock: sleeping advances time instantly */
const clock = () => {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return { now: () => t, sleep: async (ms: number) => { sleeps.push(ms); t += ms; }, sleeps, advance: (ms: number) => { t += ms; } };
};
const logSink = () => {
  const lines: Array<{ level: string; obj: any; msg: string }> = [];
  return { lines, log: { info: (obj: unknown, msg?: string) => lines.push({ level: 'info', obj, msg: msg ?? '' }), warn: (obj: unknown, msg?: string) => lines.push({ level: 'warn', obj, msg: msg ?? '' }) } };
};
const make = (over: Partial<ConstructorParameters<typeof PriceIlClient>[0]> = {}, handlers: Parameters<typeof fakePriceIl>[0] = []) => {
  const c = clock();
  const fake = fakePriceIl(handlers);
  const sink = logSink();
  const client = new PriceIlClient({ baseUrl: 'https://api.priceil.dev', timeoutMs: 1000, maxRetries: 3, fetchImpl: fake.fetchImpl, sleep: c.sleep, now: c.now, random: () => 0.5, log: sink.log, ...over });
  return { client, fake, c, sink };
};

describe('PriceIlClient: envelope, auth, query', () => {
  it('unwraps { success, data, timestamp } and sends no auth header without a key', async () => {
    const { client, fake } = make({}, [(c) => (c.path === '/x' ? { json: envelope({ ok: 1 }) } : undefined)]);
    expect(await client.get('/x')).toEqual({ ok: 1 });
    expect(fake.calls[0].headers['x-api-key']).toBeUndefined();
  });
  it('sends x-api-key when configured and encodes Hebrew query text as UTF-8', async () => {
    const { client, fake } = make({ apiKey: 'secret' }, [() => ({ json: envelope({}) })]);
    await client.get('/products/groups', { query: { q: 'חלב תנובה 3%', limit: 5 } });
    expect(fake.calls[0].headers['x-api-key']).toBe('secret');
    expect(fake.calls[0].query).toEqual({ q: 'חלב תנובה 3%', limit: '5' });
  });
  it('POST sends JSON', async () => {
    const { client, fake } = make({}, [() => ({ json: envelope([]) })]);
    await client.post('/basket/compare', { groupIds: [1, 2] });
    expect(fake.calls[0]).toMatchObject({ method: 'POST', body: { groupIds: [1, 2] } });
    expect(fake.calls[0].headers['content-type']).toBe('application/json');
  });
  it('error envelope becomes PriceIlError with the status; 4xx is not retried', async () => {
    const { client, fake } = make({}, [() => ({ status: 404, json: errorEnvelope(404, 'Product not found') })]);
    await expect(client.get('/products/123')).rejects.toMatchObject({ name: 'PriceIlError', status: 404 });
    expect(fake.calls).toHaveLength(1);
  });
  it('an HTTP 200 with success:false is an error too', async () => {
    const { client } = make({ maxRetries: 0 }, [() => ({ json: errorEnvelope(400, 'bad') })]);
    await expect(client.get('/x')).rejects.toBeInstanceOf(PriceIlError);
  });
});

describe('PriceIlClient: retries', () => {
  it('retries 429 (honouring Retry-After) and 5xx with exponential backoff + jitter, then succeeds', async () => {
    let n = 0;
    const { client, fake, c } = make({}, [
      () => {
        n++;
        if (n === 1) return { status: 429, json: errorEnvelope(429, 'slow down'), headers: { 'retry-after': '7' } };
        if (n === 2) return { status: 503, json: errorEnvelope(503, 'down') };
        if (n === 3) return { status: 500, json: errorEnvelope(500, 'boom') };
        return { json: envelope('done') };
      },
    ]);
    expect(await client.get('/x')).toBe('done');
    expect(fake.calls).toHaveLength(4);
    // 1st wait = Retry-After (7000 ms > backoff), then backoff = 500 * 2^attempt * (0.5 + 0.5 * random=0.5) = 375 -> 750 ms
    const waits = c.sleeps.filter((s) => s > 0 && s < 60_000);
    expect(waits[0]).toBe(7000);
    expect(waits[1]).toBe(500 * 2 * 0.75);
    expect(waits[2]).toBe(500 * 4 * 0.75);
  });
  it('gives up after maxRetries and reports the last status', async () => {
    const { client, fake } = make({ maxRetries: 2 }, [() => ({ status: 503, json: errorEnvelope(503, 'down') })]);
    await expect(client.get('/x')).rejects.toMatchObject({ status: 503 });
    expect(fake.calls).toHaveLength(3);
  });
  it('retries network errors', async () => {
    let n = 0;
    const fetchImpl = (async () => {
      if (++n < 3) throw new TypeError('fetch failed');
      return new Response(JSON.stringify(envelope(1)), { status: 200 });
    }) as typeof fetch;
    const { client } = make({ fetchImpl });
    expect(await client.get('/x')).toBe(1);
    expect(n).toBe(3);
  });
});

describe('TokenBucket / rate limiting', () => {
  it('lets `capacity` requests through at once, then queues the next one until a token is a full window old', async () => {
    const c = clock();
    const b = new TokenBucket(20, 60_000, c.now, c.sleep);
    for (let i = 0; i < 20; i++) await b.acquire();
    expect(c.sleeps).toEqual([]); // the whole burst was immediate
    expect(b.available).toBe(0);
    const t0 = c.now();
    await b.acquire(); // 21st: waits until the first token is 60 s old
    expect(c.now() - t0).toBe(60_000);
  });
  it('never exceeds capacity per window over a long run (free tier: 20 per 60 s)', async () => {
    const c = clock();
    const b = new TokenBucket(20, 60_000, c.now, c.sleep);
    const stamps: number[] = [];
    for (let i = 0; i < 100; i++) {
      await b.acquire();
      stamps.push(c.now());
    }
    for (let i = 0; i + 20 < stamps.length; i++) expect(stamps[i + 20] - stamps[i]).toBeGreaterThanOrEqual(60_000); // any 21 consecutive requests span a full window: never more than 20 in 60 s
  });
  it('is FIFO under concurrency', async () => {
    const c = clock();
    const b = new TokenBucket(1, 1000, c.now, c.sleep);
    const order: number[] = [];
    await Promise.all([1, 2, 3, 4].map((n) => b.acquire().then(() => order.push(n))));
    expect(order).toEqual([1, 2, 3, 4]);
  });
  it('defaults: 18 per 60 s without a key (the server allows 20; 2 kept as a margin), 500 per 60 s with a key; configurable', () => {
    expect(make().client.bucket.available).toBe(18);
    expect(make({ apiKey: 'k' }).client.bucket.available).toBe(500);
    expect(make({ rateLimit: 7 }).client.bucket.available).toBe(7);
  });
  it('the client queues a burst of 25 calls and all of them succeed', async () => {
    const { client, fake, c } = make({}, [() => ({ json: envelope(1) })]);
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => client.get('/x', { query: { i } })));
    expect(results).toHaveLength(25);
    expect(fake.calls).toHaveLength(25);
    expect(c.sleeps.length).toBeGreaterThan(0); // some had to wait
  });
  it('retries also consume tokens', async () => {
    let n = 0;
    const { client } = make({ rateLimit: 100 }, [() => (++n < 3 ? { status: 503, json: errorEnvelope(503, 'x') } : { json: envelope(1) })]);
    await client.get('/x');
    expect(100 - client.bucket.available).toBeGreaterThanOrEqual(3);
  });
});

describe('PriceIlClient: concurrency', () => {
  it('never has more than maxConcurrent requests in flight (default 2)', async () => {
    let active = 0;
    let peak = 0;
    const fetchImpl = (async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return new Response(JSON.stringify(envelope(1)), { status: 200 });
    }) as typeof fetch;
    const { client } = make({ fetchImpl, rateLimit: 1000 });
    await Promise.all(Array.from({ length: 12 }, (_, i) => client.get('/x', { query: { i } })));
    expect(peak).toBe(2);
    const wide = make({ fetchImpl, rateLimit: 1000, maxConcurrent: 4 });
    peak = 0;
    await Promise.all(Array.from({ length: 12 }, (_, i) => wide.client.get('/x', { query: { i } })));
    expect(peak).toBe(4);
  });
});

describe('PriceIlClient: caching and logging', () => {
  it('caches responses: the second identical call is a hit and does not touch the network', async () => {
    const { client, fake, sink } = make({ cache: new LruCache() }, [() => ({ json: envelope({ v: 1 }) })]);
    const opts = { cache: { key: 'k1', ttl: 60 } };
    expect(await client.get('/products/groups', { query: { q: 'חלב' }, ...opts })).toEqual({ v: 1 });
    expect(await client.get('/products/groups', { query: { q: 'חלב' }, ...opts })).toEqual({ v: 1 });
    expect(fake.calls).toHaveLength(1);
    expect(client.stats).toMatchObject({ network: 1, cacheHits: 1, calls: 2 });
    const caches = sink.lines.map((l) => l.obj.cache);
    expect(caches).toEqual(['miss', 'hit']);
  });
  it('does not cache failures', async () => {
    let n = 0;
    const { client } = make({ cache: new LruCache(), maxRetries: 0 }, [() => (++n === 1 ? { status: 503, json: errorEnvelope(503, 'x') } : { json: envelope(2) })]);
    const opts = { cache: { key: 'k', ttl: 60 } };
    await expect(client.get('/x', opts)).rejects.toBeTruthy();
    expect(await client.get('/x', opts)).toBe(2);
  });
  it('identical cacheable calls in flight share one request (a repeat comparison joins the pending breakdowns)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const c = clock();
    const fake = fakePriceIl([() => ({ json: envelope(++n) })]);
    const slowFetch = (async (...a: Parameters<typeof fetch>) => { await gate; return fake.fetchImpl(...a); }) as typeof fetch;
    const client = new PriceIlClient({ baseUrl: 'https://api.priceil.dev', timeoutMs: 1000, maxRetries: 0, fetchImpl: slowFetch, sleep: c.sleep, now: c.now, cache: new LruCache() });
    const opts = { cache: { key: 'total:704', ttl: 60 } };
    const a = client.post('/basket/total', { storeId: 704 }, opts);
    const b = client.post('/basket/total', { storeId: 704 }, opts);
    release();
    expect(await Promise.all([a, b])).toEqual([1, 1]);
    expect(fake.calls).toHaveLength(1);
  });
  it('with rememberFailureMs a failed call fails at once until that time has passed, then is tried again', async () => {
    let n = 0;
    const { client, fake, c } = make({ cache: new LruCache(), maxRetries: 0 }, [() => (++n === 1 ? { status: 503, json: errorEnvelope(503, 'x') } : { json: envelope('ok') })]);
    const opts = { cache: { key: 'total:9', ttl: 60 }, rememberFailureMs: 60_000 };
    await expect(client.post('/basket/total', {}, opts)).rejects.toMatchObject({ status: 503 });
    await expect(client.post('/basket/total', {}, opts)).rejects.toMatchObject({ status: 503 });
    expect(fake.calls).toHaveLength(1); // the second call did not reach the network
    c.advance(60_001);
    expect(await client.post('/basket/total', {}, opts)).toBe('ok');
    expect(fake.calls).toHaveLength(2);
  });
  it('retryInBackground: the caller gets the first attempt only; the retries go on and fill the cache', async () => {
    let n = 0;
    const cache = new LruCache();
    const { client, fake } = make({ cache, maxRetries: 2 }, [() => (++n === 1 ? { status: 503, json: errorEnvelope(503, 'x') } : { json: envelope('late') })]);
    const opts = { cache: { key: 'total:5', ttl: 60 }, retryInBackground: true };
    await expect(client.post('/basket/total', {}, opts)).rejects.toMatchObject({ name: 'PriceIlRetryingError', retrying: true, status: 503 });
    await new Promise((r) => setTimeout(r, 10)); // the background retry succeeds
    expect(fake.calls).toHaveLength(2);
    expect(await client.post('/basket/total', {}, opts)).toBe('late'); // from the cache
    expect(fake.calls).toHaveLength(2);
  });
  it('retryInBackground: when the window is used up, an interactive call goes before the background retry', async () => {
    let n = 0;
    // real clock and sleep, a 300 ms window of 4 requests (background retries keep 1 free)
    const { client, fake } = make(
      { cache: new LruCache(), maxRetries: 1, rateLimit: 4, rateWindowMs: 300, baseDelayMs: 1, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now },
      [(call) => (call.path === '/basket/total' && ++n === 1 ? { status: 503, json: errorEnvelope(503, 'x') } : { json: envelope('ok') })],
    );
    await client.get('/a');
    await client.get('/b');
    await client.get('/c');
    // the 4th token: the breakdown's first attempt fails; its retry would need a 5th token in this window
    await expect(client.post('/basket/total', {}, { cache: { key: 'total:1', ttl: 60 }, retryInBackground: true })).rejects.toMatchObject({ retrying: true });
    await new Promise((r) => setTimeout(r, 50)); // the background retry is already waiting for a token when the user's call arrives
    await client.get('/user'); // waits for the window too, but must not queue behind the background retry
    await new Promise((r) => setTimeout(r, 1500));
    const order = fake.calls.map((x) => x.path);
    expect(order).toEqual(['/a', '/b', '/c', '/basket/total', '/user', '/basket/total']);
  });
  it('retryInBackground: a non-retryable failure (4xx) is a plain error, not "retrying"', async () => {
    const { client } = make({ cache: new LruCache() }, [() => ({ status: 404, json: errorEnvelope(404, 'no store') })]);
    const err: any = await client.post('/basket/total', {}, { cache: { key: 'total:404', ttl: 60 }, retryInBackground: true }).catch((e) => e);
    expect(err).toMatchObject({ name: 'PriceIlError', status: 404 });
    expect(err.retrying).toBeUndefined();
  });
  it('logs every call in English: endpoint, status, duration, cache; free text only as length + hash', async () => {
    const { client, sink } = make({ cache: new LruCache() }, [() => ({ json: envelope([]) })]);
    await client.get('/products/groups', { query: { q: 'חלב תנובה', limit: 40 }, cache: { key: 'a', ttl: 5 } });
    await client.post('/basket/compare', { groupIds: [1] });
    const [a, b] = sink.lines;
    expect(a.obj).toMatchObject({ method: 'GET', endpoint: '/products/groups?limit=40', status: 200, cache: 'miss', qLen: 9 });
    expect(a.obj.qHash).toMatch(/^[0-9a-f]{8}$/);
    expect(typeof a.obj.ms).toBe('number');
    expect(b.obj).toMatchObject({ method: 'POST', endpoint: '/basket/compare', status: 200, cache: 'none' });
    expect(JSON.stringify(sink.lines)).not.toMatch(HEBREW);
  });
  it('error messages never contain Hebrew from the response body', async () => {
    const { client } = make({ maxRetries: 0 }, [() => ({ status: 400, json: errorEnvelope(400, 'שגיאה בפרמטרים') })]);
    const err = (await client.get('/x').catch((e) => e)) as Error;
    expect(String(err.message)).not.toMatch(HEBREW);
  });
});

describe("PriceIlClient: the server's own rate-limit state", () => {
  const hdr = (remaining: number, reset: number) => ({ 'x-ratelimit-limit-free': '20', 'x-ratelimit-remaining-free': String(remaining), 'x-ratelimit-reset-free': String(reset) });

  it('a 429 waits for the server window to reset (x-ratelimit-reset), not a short backoff', async () => {
    let n = 0;
    const { client, c } = make({}, [() => (++n === 1 ? { status: 429, json: errorEnvelope(429, 'ThrottlerException: Too Many Requests'), headers: hdr(0, 42) } : { json: envelope('ok') })]);
    expect(await client.get('/x')).toBe('ok');
    expect(c.sleeps.some((ms) => ms >= 42_000)).toBe(true);
  });

  it('believes the server when it has fewer requests left than our own count (a restart forgets earlier requests)', async () => {
    const { client } = make({ rateLimit: 20 }, [() => ({ json: envelope(1), headers: hdr(3, 50) })]);
    expect(client.bucket.available).toBe(20);
    await client.get('/x');
    expect(client.bucket.available).toBe(3); // the server has 3 left, so we do too
  });

  it('when the server reports 0 left, nothing is sent until its window resets', async () => {
    let n = 0;
    const { client, c } = make({}, [() => ({ json: envelope(++n), headers: n === 1 ? hdr(0, 30) : hdr(19, 60) })]);
    await client.get('/a');
    c.sleeps.length = 0;
    await client.get('/b');
    expect(c.sleeps.some((ms) => ms >= 29_000)).toBe(true);
  });

  it('waitForCapacity leaves headroom: background work waits until enough requests are free', async () => {
    const { client, c } = make({ rateLimit: 10 });
    for (let i = 0; i < 6; i++) await client.bucket.acquire(); // 4 free
    const t0 = c.now();
    await client.waitForCapacity(8); // needs 8 free: waits for the earliest tokens to age out of the window
    expect(c.now() - t0).toBeGreaterThan(0);
    expect(client.bucket.available).toBeGreaterThanOrEqual(8);
  });
});

describe('PriceIlClient: prioritized queue', () => {
  // real clock, a short window: the order in which requests reach the server is what matters
  const real = (over: Partial<ConstructorParameters<typeof PriceIlClient>[0]> = {}, handlers: Parameters<typeof fakePriceIl>[0] = []) =>
    make({ rateWindowMs: 300, baseDelayMs: 1, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now, ...over }, handlers);
  const settle = (ms = 1200) => new Promise((r) => setTimeout(r, ms));

  it('when a token frees up, a user request goes before background work that was queued earlier', async () => {
    const { client, fake } = real({ rateLimit: 2 }, [() => ({ json: envelope(1) })]);
    await client.get('/a');
    await client.get('/b'); // the window is used up
    void client.get('/bg1', { urgency: backgroundUrgency() });
    void client.get('/bg2', { urgency: backgroundUrgency() });
    await settle(20);
    await client.get('/user');
    await settle();
    expect(fake.calls.map((c) => c.path)).toEqual(['/a', '/b', '/user', '/bg1', '/bg2']);
  });

  it("a comparison's leftovers drop behind the next comparison once it has answered", async () => {
    const { client, fake } = real({ rateLimit: 1 }, [() => ({ json: envelope(1) })]);
    await client.get('/warm'); // the window is used up
    const first = userUrgency();
    void client.get('/leftover1', { urgency: first });
    void client.get('/leftover2', { urgency: first });
    await settle(20);
    first.level = URGENCY.BACKGROUND; // the first comparison answered at its budget
    const next = client.get('/next', { urgency: userUrgency() });
    await next;
    await settle();
    expect(fake.calls.map((c) => c.path)).toEqual(['/warm', '/next', '/leftover1', '/leftover2']);
  });

  it('a user joining a leftover request makes it urgent again', async () => {
    const { client, fake } = real({ rateLimit: 1, cache: new LruCache() }, [() => ({ json: envelope(1) })]);
    await client.get('/warm');
    const old = userUrgency();
    void client.get('/other', { urgency: backgroundUrgency() });
    void client.get('/shared', { cache: { key: 'shared', ttl: 60 }, urgency: old });
    await settle(20);
    old.level = URGENCY.BACKGROUND;
    expect(await client.get('/shared', { cache: { key: 'shared', ttl: 60 }, urgency: userUrgency() })).toBe(1); // joins
    await settle();
    expect(fake.calls.map((c) => c.path)).toEqual(['/warm', '/shared', '/other']);
  });

  it('never more than the limit in any rolling window, whatever the mix of urgencies', async () => {
    const c = clock();
    const sent: number[] = [];
    const fake = fakePriceIl([() => (sent.push(c.now()), { json: envelope(1) })]);
    const client = new PriceIlClient({ baseUrl: 'https://api.priceil.dev', timeoutMs: 1000, maxRetries: 0, fetchImpl: fake.fetchImpl, sleep: c.sleep, now: c.now, rateLimit: 18 });
    await Promise.all(Array.from({ length: 60 }, (_, i) => client.get('/x' + i, { urgency: i % 3 === 0 ? userUrgency() : backgroundUrgency() })));
    expect(sent).toHaveLength(60);
    // the server allows 20 per 60 s: never 21 sends inside one window (the client spends at most 18 tokens per window; the 2-request
    // margin absorbs the time between taking a token and the request reaching the server)
    for (let i = 20; i < sent.length; i++) expect(sent[i] - sent[i - 20]).toBeGreaterThanOrEqual(60_000);
  });

  it('tokens are spent when requests are sent: with slow responses, never more than the limit sent in any window', async () => {
    const sentAt: number[] = [];
    const fake = fakePriceIl([() => ({ json: envelope(1) })]);
    const fetchImpl = (async (input: any, init: any) => {
      sentAt.push(Date.now());
      await new Promise((r) => setTimeout(r, 120)); // each answer takes a while: requests wait for a slot after the window moved on
      return fake.fetchImpl(input, init);
    }) as typeof fetch;
    const client = new PriceIlClient({ baseUrl: 'https://api.priceil.dev', timeoutMs: 5000, maxRetries: 0, fetchImpl, maxConcurrent: 2, rateLimit: 4, rateWindowMs: 300 });
    await Promise.all(Array.from({ length: 14 }, (_, i) => client.get('/x' + i, { urgency: i % 2 ? backgroundUrgency() : userUrgency() })));
    expect(sentAt).toHaveLength(14);
    for (let i = 4; i < sentAt.length; i++) expect(sentAt[i] - sentAt[i - 4]).toBeGreaterThanOrEqual(295);
  });

  it('background work never takes the last connection slot: a user request is not stuck behind slow background calls', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fake = fakePriceIl([() => ({ json: envelope(1) })]);
    const started: string[] = [];
    const fetchImpl = (async (input: any, init: any) => {
      started.push(new URL(String(input)).pathname);
      if (String(input).includes('/slow')) await gate;
      return fake.fetchImpl(input, init);
    }) as typeof fetch;
    const client = new PriceIlClient({ baseUrl: 'https://api.priceil.dev', timeoutMs: 5000, maxRetries: 0, fetchImpl, maxConcurrent: 2 });
    const slow1 = client.get('/slow1', { urgency: backgroundUrgency() });
    const slow2 = client.get('/slow2', { urgency: backgroundUrgency() }); // may not take the second slot
    await settle(30);
    const t = performance.now();
    expect(await client.get('/user')).toBe(1);
    expect(performance.now() - t).toBeLessThan(500);
    expect(started).toEqual(['/slow1', '/user']); // slow2 waits: background work may hold only one of the two slots
    release();
    await Promise.all([slow1, slow2]);
    expect(started).toEqual(['/slow1', '/user', '/slow2']);
  });
});

describe('describeNetworkError', () => {
  it('names the cause instead of an anonymous "network-error"', async () => {
    const { describeNetworkError } = await import('./client');
    expect(describeNetworkError(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe('timeout');
    expect(describeNetworkError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }))).toBe('connection reset');
    expect(describeNetworkError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))).toBe('dns lookup failed');
    expect(describeNetworkError(new TypeError('fetch failed'))).toBe('fetch failed');
  });
  it('the retry log line carries the reason (English only)', async () => {
    let n = 0;
    const fetchImpl = (async () => {
      if (++n < 2) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      return new Response(JSON.stringify(envelope(1)), { status: 200 });
    }) as typeof fetch;
    const { client, sink } = make({ fetchImpl });
    await client.get('/x');
    const retry = sink.lines.find((l) => /retrying/.test(l.msg))!;
    expect(retry.msg).toContain('network error (timeout)');
    expect(retry.obj.reason).toBe('timeout');
  });
});
