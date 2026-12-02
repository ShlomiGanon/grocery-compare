import { hashText } from '../../logging';
import type { Cache } from '../../cache/cache';

/** Logger subset used here (pino-compatible). */
export interface ClientLog {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

/** a short English reason for a failed fetch: timeout, connection reset, DNS ... (never the raw message, which may contain a URL) */
export function describeNetworkError(e: unknown): string {
  if (e instanceof PriceIlError) return e.message;
  const err = e as { name?: string; cause?: { code?: string } };
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError') return 'timeout';
  const code = err?.cause?.code;
  if (code === 'ECONNRESET') return 'connection reset';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'dns lookup failed';
  if (code === 'ECONNREFUSED') return 'connection refused';
  if (code === 'UND_ERR_CONNECT_TIMEOUT') return 'connect timeout';
  return code ? code.toLowerCase() : 'fetch failed';
}

export class PriceIlError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'PriceIlError';
  }
}

/** The first attempt of a call failed and it is being retried in the background (CallOptions.retryInBackground). */
export class PriceIlRetryingError extends PriceIlError {
  readonly retrying = true;
  constructor(readonly firstError: unknown) {
    super(firstError instanceof PriceIlError ? firstError.status : 0, `${firstError instanceof Error ? firstError.message : 'PriceIL request failed'}; retrying in the background`);
    this.name = 'PriceIlRetryingError';
  }
}

/**
 * Client-side rate limiter with token-bucket semantics (capacity N per window), made strict: it remembers when
 * each token was spent and a token only returns one full window later. So at most N requests are ever issued in ANY
 * rolling window (a classic continuously-refilled bucket would allow 2N in one window and trip the server's 429).
 * `acquire()` queues (FIFO) until a token is free: bursts are smoothed, never failed. Clock and sleep are injectable.
 */
export class TokenBucket {
  private spent: number[] = [];
  private blockedUntil = 0;
  private chain: Promise<void> = Promise.resolve();
  constructor(
    private capacity: number,
    private windowMs: number,
    private now: () => number = Date.now,
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}
  private prune() {
    const cutoff = this.now() - this.windowMs;
    while (this.spent.length && this.spent[0] <= cutoff) this.spent.shift();
  }
  /** the server said we are out of requests (429 / remaining 0): nothing is sent before `ms` have passed */
  blockFor(ms: number) {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + ms);
  }
  /**
   * The server reports how many requests it still allows in the current window (x-ratelimit-remaining-*, x-ratelimit-reset-*).
   * Our own count can be lower than the truth (a restart forgets earlier requests, other processes share the key), so never
   * believe we have more than the server says: record the difference as spent until the server's window resets.
   */
  syncWithServer(remaining: number, resetSeconds: number) {
    this.prune();
    const extra = this.capacity - this.spent.length - Math.max(0, remaining);
    if (extra <= 0) return;
    const spentAt = this.now() - this.windowMs + Math.max(1, resetSeconds) * 1000; // expires when the server's window resets
    for (let i = 0; i < extra; i++) this.spent.push(spentAt);
    this.spent.sort((a, b) => a - b);
  }
  /** resolves when at least `reserve` tokens are free and the server has not blocked us (low-priority background work leaves room for interactive calls) */
  async waitForCapacity(reserve: number) {
    for (;;) {
      this.prune();
      const blocked = this.blockedUntil - this.now();
      if (blocked <= 0 && this.capacity - this.spent.length >= reserve) return;
      await this.sleep(Math.min(Math.max(blocked, 500), 2000));
    }
  }

  /** requests allowed per window */
  get limit() {
    return this.capacity;
  }
  get window() {
    return this.windowMs;
  }
  /** how long the server still blocks us after a 429 (0 = not blocked) */
  get blockedForMs() {
    return Math.max(0, this.blockedUntil - this.now());
  }
  /** tokens currently free (for tests / diagnostics) */
  get available() {
    this.prune();
    return this.capacity - this.spent.length;
  }
  acquire(): Promise<void> {
    const run = async () => {
      for (;;) {
        this.prune();
        const blocked = this.blockedUntil - this.now();
        if (blocked > 0) {
          await this.sleep(blocked);
          continue;
        }
        if (this.spent.length < this.capacity) {
          this.spent.push(this.now());
          return;
        }
        await this.sleep(Math.max(1, this.spent[0] + this.windowMs - this.now()));
      }
    };
    const p = this.chain.then(run);
    this.chain = p.catch(() => undefined);
    return p;
  }
}

/**
 * How urgent a call is: lower runs first. A comparison's requests start at USER and drop to BACKGROUND as soon as that comparison has
 * answered, so leftovers never delay the next user's comparison. The level is read whenever a request competes for a token.
 */
export interface Urgency {
  level: number;
}
export const URGENCY = { USER: 0, RETRY: 1, BACKGROUND: 2 } as const;
export const userUrgency = (): Urgency => ({ level: URGENCY.USER });
export const backgroundUrgency = (): Urgency => ({ level: URGENCY.BACKGROUND });

/**
 * Decides which request goes next, by urgency instead of first come, first served. A request needs both a connection slot and a
 * rate-limiter token; the gate hands out both in one step, at the moment the request is sent, so
 *  - the token's timestamp is the send time (the rolling-window limit holds for what the server actually receives), and
 *  - when a token is free it goes to the most urgent waiter (then the oldest) that may use a free slot.
 * Non-user work (retries, background refresh) only goes while `reserve` tokens stay free in the window and never takes the last slot.
 */
export class PriorityGate {
  private waiters: Array<{ seq: number; rank: () => number; resolve: (release: () => void) => void }> = [];
  private seq = 0;
  private pumping = false;
  private active = 0;
  private wake: (() => void) | null = null;
  constructor(
    private bucket: TokenBucket,
    private reserve: number,
    private sleep: (ms: number) => Promise<void>,
    private maxConcurrent: number,
  ) {}

  /** resolves with a release function once the request may be sent (call it when the response is in) */
  acquire(rank: () => number): Promise<() => void> {
    return new Promise((resolve) => {
      this.waiters.push({ seq: this.seq++, rank, resolve });
      this.nudge();
    });
  }

  get waiting(): number {
    return this.waiters.length;
  }
  /** requests sent and not answered yet */
  get inFlight(): number {
    return this.active;
  }

  private nudge() {
    const w = this.wake;
    this.wake = null;
    w?.();
    void this.pump();
  }

  /** background work may hold all but one slot; a user request may take the last one */
  private mayStart(rank: number) {
    return this.active < (rank >= URGENCY.RETRY ? Math.max(1, this.maxConcurrent - 1) : this.maxConcurrent);
  }

  private best() {
    let b: (typeof this.waiters)[number] | undefined;
    for (const w of this.waiters) {
      if (!this.mayStart(w.rank())) continue;
      if (!b || w.rank() < b.rank() || (w.rank() === b.rank() && w.seq < b.seq)) b = w;
    }
    return b;
  }

  /** waits until something changes (a request arrives or a slot frees), or `ms` passes */
  private idle(ms?: number) {
    return new Promise<void>((resolve) => {
      this.wake = resolve;
      if (ms !== undefined) void this.sleep(ms).then(resolve);
    });
  }

  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.waiters.length) {
        const b = this.best();
        if (!b) {
          await this.idle(); // every slot this work may use is busy
          continue;
        }
        if (b.rank() >= URGENCY.RETRY && this.bucket.available < this.reserve) {
          await this.idle(250); // only background work could go: keep the reserve for users, look again shortly
          continue;
        }
        await this.bucket.acquire();
        const w = this.best() ?? b; // the most urgent eligible waiter at the moment the token is ours
        this.waiters.splice(this.waiters.indexOf(w), 1);
        this.active++;
        let released = false;
        w.resolve(() => {
          if (released) return;
          released = true;
          this.active--;
          this.nudge();
        });
      }
    } finally {
      this.pumping = false;
    }
  }
}

export interface PriceIlClientOptions {
  baseUrl: string;
  apiKey?: string;
  timeoutMs: number;
  maxRetries: number;
  /** requests per window; defaults to 18 (free plan: the server allows 20, two are kept as a margin) or 500 (with an API key) */
  rateLimit?: number;
  /** per-request timeout of background work (refresh, retries nobody waits for); default 30 s: a 10-item breakdown can take 5–30 s */
  backgroundTimeoutMs?: number;
  rateWindowMs?: number;
  /** max requests in flight at once (default 2) */
  maxConcurrent?: number;
  baseDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  log?: ClientLog;
  /** optional read-through cache for `call(..., { cache })` */
  cache?: Cache;
}

export interface CallOptions {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  /** cache this response for `ttl` seconds under `key` */
  cache?: { key: string; ttl: number };
  /**
   * When the call fails after all retries, fail every identical call (same cache key) at once for this long instead of trying
   * again: a store whose breakdown keeps timing out must not hold up every following comparison for the whole time budget.
   */
  rememberFailureMs?: number;
  /**
   * Answer the caller after the FIRST attempt: when it fails and retries follow, the caller gets a PriceIlRetryingError at once
   * while the retries go on in the background (a success fills the cache, a final failure the rememberFailureMs list). Used for
   * store breakdowns, so a failing store never keeps a user's comparison waiting through several timeouts.
   */
  retryInBackground?: boolean;
  /** how urgent the call is (default: a user is waiting, for good); a comparison lowers its own urgency once it has answered */
  urgency?: Urgency;
  /** receives the whole call (with every retry) when it goes to the network: used to store late answers that nobody waits for any more */
  onFinal?: (final: Promise<unknown>) => void;
}

interface InFlight<T> {
  first: Promise<T>;
  final: Promise<T>;
  /** everybody waiting for this call: it is as urgent as the most urgent of them */
  urgencies: Set<Urgency>;
}

type Envelope<T> = { success: true; data: T; timestamp: string } | { success: false; statusCode: number; message: string; timestamp: string };

/**
 * PriceIL HTTP client. Every response is wrapped as `{ success, data, timestamp }` (or
 * `{ success:false, statusCode, message }`); `call` returns `data`.
 *  - client-side token bucket (20/60 s free, 500/60 s with a key), requests queue instead of failing
 *  - 429 / 5xx / network errors are retried with exponential backoff + jitter (honours Retry-After)
 *  - optional read-through cache
 *  - one English log line per call: endpoint, status, duration, cache hit/miss, attempts. Free text (`q`) is logged only as length + hash.
 */
export class PriceIlClient {
  readonly bucket: TokenBucket;
  /** requests non-user work leaves free in the window for users (a quarter of the limit) */
  private readonly backgroundReserve: number;
  /** tokens by urgency: users first, retries next, background refresh last */
  readonly gate: PriorityGate;
  private readonly maxConcurrent: number;
  /** network requests issued (each retry counts) and logical calls served from cache, since construction */
  readonly stats = { network: 0, cacheHits: 0, calls: 0 };
  private readonly o: Required<Pick<PriceIlClientOptions, 'baseDelayMs' | 'rateWindowMs'>> & PriceIlClientOptions;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly now: () => number;
  /** cacheable calls in flight, by cache key: an identical call joins the running one instead of queueing a second request */
  private readonly inflight = new Map<string, InFlight<unknown>>();
  /** recent failures of calls that asked for it (rememberFailureMs), by cache key */
  private readonly failures = new Map<string, { until: number; error: unknown }>();

  constructor(opts: PriceIlClientOptions) {
    this.o = { baseDelayMs: 500, rateWindowMs: 60_000, ...opts };
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = opts.random ?? Math.random;
    this.now = opts.now ?? Date.now;
    const limit = opts.rateLimit ?? (opts.apiKey ? 500 : 18);
    this.maxConcurrent = opts.maxConcurrent ?? 2;
    this.bucket = new TokenBucket(limit, this.o.rateWindowMs, opts.now ?? Date.now, this.sleep);
    this.backgroundReserve = Math.max(1, Math.ceil(limit / 4));
    this.gate = new PriorityGate(this.bucket, this.backgroundReserve, this.sleep, this.maxConcurrent);
  }

  /** requests waiting for a token (diagnostics, /v1/status) */
  get queued(): number {
    return this.gate.waiting;
  }

  /** rate-limit and queue state for GET /v1/health: counts and times only (never the key or a URL) */
  health() {
    return {
      limit: this.bucket.limit,
      windowSeconds: Math.round(this.bucket.window / 1000),
      available: this.bucket.available,
      blockedForSeconds: Math.ceil(this.bucket.blockedForMs / 1000),
      waiting: this.gate.waiting,
      inFlight: this.gate.inFlight,
      maxInFlight: this.maxConcurrent,
      keyed: Boolean(this.o.apiKey),
    };
  }

  /** background callers: wait until `reserve` requests are free in the window (and the server has not blocked us) */
  waitForCapacity(reserve: number) {
    return this.bucket.waitForCapacity(reserve);
  }

  get<T>(path: string, opts: Omit<CallOptions, 'body'> = {}) {
    return this.call<T>('GET', path, opts);
  }
  post<T>(path: string, body: unknown, opts: Omit<CallOptions, 'body'> = {}) {
    return this.call<T>('POST', path, { ...opts, body });
  }

  /** log label: path with the query reduced to non-text parameters; `q` becomes qLen/qHash */
  /** x-ratelimit-remaining-<tier> / x-ratelimit-reset-<tier> (free | paid): requests left in the server's window and seconds until it resets */
  private serverLimits(h: Headers): { remaining: number; resetSeconds: number } | null {
    let remaining: number | undefined;
    let reset: number | undefined;
    h.forEach((v, k) => {
      if (/^x-ratelimit-remaining/i.test(k)) remaining = Number(v);
      else if (/^x-ratelimit-reset/i.test(k)) reset = Number(v);
    });
    return remaining !== undefined && Number.isFinite(remaining) ? { remaining, resetSeconds: reset !== undefined && Number.isFinite(reset) ? reset : this.o.rateWindowMs / 1000 } : null;
  }

  private describe(path: string, query?: CallOptions['query']) {
    const extra: Record<string, unknown> = {};
    const kept: string[] = [];
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v === undefined) continue;
      if (k === 'q' || k === 'city' || k === 'chain') {
        extra[`${k}Len`] = [...String(v)].length;
        extra[`${k}Hash`] = hashText(String(v));
      } else kept.push(`${k}=${v}`);
    }
    return { endpoint: kept.length ? `${path}?${kept.join('&')}` : path, extra };
  }

  async call<T>(method: 'GET' | 'POST', path: string, opts: CallOptions = {}): Promise<T> {
    this.stats.calls++;
    const { endpoint, extra } = this.describe(path, opts.query);
    const started = performance.now();
    const cache = this.o.cache;
    if (opts.cache && cache) {
      const [hit] = await cache.getMany([opts.cache.key]);
      if (hit !== null && hit !== undefined) {
        this.stats.cacheHits++;
        this.o.log?.info({ priceil: true, method, endpoint, cache: 'hit', ms: Math.round(performance.now() - started), ...extra }, `priceil ${method} ${endpoint} cache=hit`);
        return JSON.parse(hit) as T;
      }
    }

    const own = opts.urgency ?? userUrgency();
    if (!opts.cache) return this.send<T>(method, path, opts, started, endpoint, extra, () => own.level);
    const key = opts.cache.key;
    const failed = this.failures.get(key);
    if (failed && failed.until > this.now()) {
      this.o.log?.info({ priceil: true, method, endpoint, cache: 'recent-failure', ...extra }, `priceil ${method} ${endpoint} failed recently; not retried yet`);
      throw failed.error;
    }
    this.failures.delete(key);
    const running = this.inflight.get(key) as InFlight<T> | undefined;
    if (running) {
      this.o.log?.info({ priceil: true, method, endpoint, cache: 'joined', ...extra }, `priceil ${method} ${endpoint} joined the request in flight`);
      running.urgencies.add(own); // a user joining a leftover makes it urgent again
      opts.onFinal?.(running.final);
      return opts.retryInBackground ? running.first : running.final;
    }

    // `first` settles with the first attempt: its answer, or (when that attempt failed and retries follow) a PriceIlRetryingError.
    // `final` is the whole call with every retry. Callers that set retryInBackground only wait for `first`.
    let settleFirst!: { resolve: (v: T) => void; reject: (e: unknown) => void };
    const first = new Promise<T>((resolve, reject) => (settleFirst = { resolve, reject }));
    first.catch(() => undefined); // nobody may be waiting for it
    const urgencies = new Set<Urgency>([own]);
    const rank = () => Math.min(...[...urgencies].map((u) => u.level));
    const final = this.send<T>(method, path, opts, started, endpoint, extra, rank, (err) => settleFirst.reject(new PriceIlRetryingError(err)));
    final.then(settleFirst.resolve, settleFirst.reject); // no-ops when `first` already settled
    this.inflight.set(key, { first, final, urgencies });
    opts.onFinal?.(final);
    void final
      .then(
        () => undefined,
        (e) => {
          if (!opts.rememberFailureMs) return;
          if (this.failures.size > 1000) for (const [k, f] of this.failures) if (f.until <= this.now()) this.failures.delete(k);
          this.failures.set(key, { until: this.now() + opts.rememberFailureMs, error: e });
        },
      )
      .then(() => this.inflight.delete(key));
    return opts.retryInBackground ? first : final;
  }

  /**
   * one logical call: rate limit, concurrency slot, timeout, retries with backoff; caches the answer when asked.
   * `onRetry` is called once, when the first attempt failed and a retry follows.
   */
  private async send<T>(method: 'GET' | 'POST', path: string, opts: CallOptions, started: number, endpoint: string, extra: Record<string, unknown>, rank: () => number, onRetry?: (err: unknown) => void): Promise<T> {
    const cache = this.o.cache;
    const url = new URL(path.replace(/^\//, ''), this.o.baseUrl.replace(/\/?$/, '/'));
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.o.apiKey) headers['x-api-key'] = this.o.apiKey;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';

    let lastErr: unknown;
    let status = 0;
    let reason = '';
    let sentAt = 0;
    for (let attempt = 0; attempt <= this.o.maxRetries; attempt++) {
      // nobody waits for a retry of a retryInBackground call: it competes as a retry at most; non-user work keeps the reserve and the last slot free
      const level = () => (attempt > 0 && opts.retryInBackground ? Math.max(rank(), URGENCY.RETRY) : rank());
      // slot and token in one step, at the moment the request leaves (PriorityGate): the token's timestamp is the send time
      const release = await this.gate.acquire(level);
      const background = level() >= URGENCY.RETRY;
      sentAt = this.now();
      this.stats.network++;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), background ? (this.o.backgroundTimeoutMs ?? 30_000) : this.o.timeoutMs);
      let retryAfterMs = 0;
      try {
        const res = await this.fetchImpl(url, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: ctrl.signal });
        status = res.status;
        const server = this.serverLimits(res.headers);
        if (server) {
          this.bucket.syncWithServer(server.remaining, server.resetSeconds);
          if (server.remaining <= 0) this.bucket.blockFor(server.resetSeconds * 1000);
        }
        let env: Envelope<T> | null = null;
        try {
          env = (await res.json()) as Envelope<T>;
        } catch {
          /* non-JSON body */
        }
        if (res.ok && env && env.success) {
          if (opts.cache && cache) await cache.setMany([[opts.cache.key, JSON.stringify(env.data)]], opts.cache.ttl);
          this.o.log?.info({ priceil: true, method, endpoint, status, cache: opts.cache ? 'miss' : 'none', ms: Math.round(performance.now() - started), attempts: attempt + 1, sentAt: new Date(sentAt).toISOString(), ...extra }, `priceil ${method} ${endpoint} ${status}${opts.cache ? ' cache=miss' : ''}`);
          return env.data;
        }
        const message = env && !env.success ? String(env.message ?? '') : `HTTP ${res.status}`;
        lastErr = new PriceIlError(res.status, `PriceIL ${method} ${path} failed with status ${res.status}${message && !/[֐-׿]/.test(message) ? `: ${message}` : ''}`);
        if (!(res.status === 429 || res.status >= 500)) break; // 4xx other than 429: not retryable
        const ra = Number(res.headers.get('retry-after'));
        if (Number.isFinite(ra) && ra > 0) retryAfterMs = ra * 1000;
        else if (res.status === 429) retryAfterMs = (server?.resetSeconds ?? this.o.rateWindowMs / 1000) * 1000; // wait for the server's window to reset, not a short backoff
        if (res.status === 429) this.bucket.blockFor(retryAfterMs);
      } catch (e) {
        status = 0;
        reason = describeNetworkError(e);
        lastErr = e instanceof PriceIlError ? e : new PriceIlError(0, `PriceIL ${method} ${path} network error: ${reason}`);
      } finally {
        clearTimeout(timer);
        release();
      }
      if (attempt === this.o.maxRetries) break;
      if (attempt === 0) onRetry?.(lastErr);
      const backoff = this.o.baseDelayMs * 2 ** attempt * (0.5 + this.random() * 0.5);
      const wait = Math.max(backoff, retryAfterMs);
      this.o.log?.warn({ priceil: true, method, endpoint, status, reason: reason || undefined, attempt: attempt + 1, retryInMs: Math.round(wait), sentAt: new Date(sentAt).toISOString() }, `priceil ${method} ${endpoint} ${status || `network error (${reason})`}; retrying`);
      await this.sleep(wait);
    }
    this.o.log?.warn({ priceil: true, method, endpoint, status, cache: opts.cache ? 'miss' : 'none', ms: Math.round(performance.now() - started), sentAt: sentAt ? new Date(sentAt).toISOString() : undefined }, `priceil ${method} ${endpoint} failed`);
    throw lastErr instanceof Error ? lastErr : new PriceIlError(status, 'PriceIL request failed');
  }
}
