/**
 * Resilient HTTP client for upstream price sources: per-request timeout, retries with
 * exponential backoff + jitter on network errors / 429 / 5xx (honours Retry-After), and a
 * simple client-side rate limiter (min interval between requests). `fetch` and `sleep` are
 * injectable for tests.
 */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface HttpClientOptions {
  baseUrl: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRetries?: number;
  /** max requests per second (0 = unlimited) */
  rps?: number;
  baseDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ResilientHttpClient {
  private nextSlot = 0;
  private readonly o: Required<Omit<HttpClientOptions, 'headers'>> & { headers: Record<string, string> };

  constructor(opts: HttpClientOptions) {
    this.o = {
      timeoutMs: 8000,
      maxRetries: 3,
      rps: 5,
      baseDelayMs: 300,
      fetchImpl: fetch,
      sleep: defaultSleep,
      headers: {},
      ...opts,
    };
  }

  private async throttle() {
    if (!this.o.rps) return;
    const interval = 1000 / this.o.rps;
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + interval;
    if (slot > now) await this.o.sleep(slot - now);
  }

  async getJson<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T> {
    const url = new URL(path.replace(/^\//, ''), this.o.baseUrl.replace(/\/?$/, '/'));
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));

    let lastErr: unknown;
    for (let attempt = 0; attempt <= this.o.maxRetries; attempt++) {
      await this.throttle();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs);
      try {
        const res = await this.o.fetchImpl(url, { headers: { accept: 'application/json', ...this.o.headers }, signal: ctrl.signal });
        if (res.ok) return (await res.json()) as T;
        const retryable = res.status === 429 || res.status >= 500;
        lastErr = new HttpError(res.status, `HTTP ${res.status} for ${url.pathname}`);
        if (!retryable || attempt === this.o.maxRetries) throw lastErr;
        const ra = Number(res.headers.get('retry-after'));
        await this.o.sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : this.backoff(attempt));
      } catch (e) {
        if (e instanceof HttpError && !(e.status === 429 || e.status >= 500)) throw e;
        lastErr = e;
        if (attempt === this.o.maxRetries) throw e;
        if (!(e instanceof HttpError)) await this.o.sleep(this.backoff(attempt)); // network error / timeout
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr;
  }

  private backoff(attempt: number) {
    return this.o.baseDelayMs * 2 ** attempt * (0.5 + Math.random() * 0.5);
  }
}
