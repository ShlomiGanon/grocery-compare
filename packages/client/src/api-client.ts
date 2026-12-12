// Framework-free API client: no Next.js / DOM imports, so it can be reused from Expo.
// the response validator (and Zod with it) is loaded on demand, only when a comparison answers: it stays out of every page's first load
const loadValidator = () => import('@grocery/shared').then((m) => m.validateCompareResponse);
import type {
  AuthTokenResponse,
  ClubsResponse,
  CompareRequestInput,
  CompareResponse,
  Credentials,
  GeocodeResponse,
  ProductSearchResponse,
  SavedBasket,
  SavedBasketInput,
  UserPreferences,
  SettingsResponse,
  MeResponse,
  AreaPrepareResponse,
  SampleBasketResponse,
} from './types';

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export interface TokenStore {
  get(): string | null | Promise<string | null>;
  set(token: string | null): void | Promise<void>;
}

export interface ApiClientOptions {
  baseUrl: string;
  tokens: TokenStore;
  fetchImpl?: typeof fetch;
  /** timeout of an ordinary request (ms); default 15 s */
  timeoutMs?: number;
}

/** the server answers a comparison within its budget (GET /v1/settings → compare.budgetMs); the client waits this much longer */
const COMPARE_MARGIN_MS = 5000;
const DEFAULT_BUDGET_MS = 15000;
/** a request the caller cancelled (a newer comparison replaced it): never shown to the user */
export const ABORTED = 'ABORTED';
/** links a caller's signal to a request's own controller; returns the cleanup */
function follow(signal: AbortSignal | undefined, ctrl: AbortController): () => void {
  if (!signal) return () => undefined;
  if (signal.aborted) ctrl.abort();
  const on = () => ctrl.abort();
  signal.addEventListener('abort', on);
  return () => signal.removeEventListener('abort', on);
}

/** address lookups go through a slow, rate-limited geocoder with retries on the server */
const GEOCODE_TIMEOUT_MS = 25000;

export function createApiClient(opts: ApiClientOptions) {
  const doFetch: typeof fetch = opts.fetchImpl ?? ((...a) => fetch(...a));
  const base = opts.baseUrl.replace(/\/$/, '') + '/v1';
  const defaultTimeout = opts.timeoutMs ?? 15000;

  // Errors carry a stable `code` (docs/ERROR_CODES.md); the message is for developers only, the UI shows Hebrew text by code.
  async function raw<T>(method: string, path: string, body?: unknown, token?: string | null, timeoutMs = defaultTimeout, signal?: AbortSignal): Promise<T> {
    const ctrl = new AbortController();
    const unfollow = follow(signal, ctrl);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, timeoutMs);
    let res: Response;
    let text: string;
    try {
      res = await doFetch(base + path, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      text = res.status === 204 ? '' : await res.text();
    } catch {
      if (signal?.aborted && !timedOut) throw new ApiError(ABORTED, `cancelled: ${method} ${path}`, 0);
      throw timedOut ? new ApiError('TIMEOUT', `no answer within ${timeoutMs} ms: ${method} ${path}`, 0) : new ApiError('NETWORK', `cannot reach the server: ${method} ${path}`, 0);
    } finally {
      clearTimeout(timer);
      unfollow();
    }
    if (res.status === 204) return undefined as T;
    const json = text ? safeParse(text) : undefined;
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string } } | undefined)?.error;
      throw new ApiError(err?.code ?? 'HTTP_' + res.status, err?.message ?? `HTTP ${res.status}`, res.status);
    }
    return json as T;
  }

  async function ensureToken(): Promise<string> {
    const existing = await opts.tokens.get();
    if (existing) return existing;
    const r = await raw<AuthTokenResponse>('POST', '/auth/anonymous', {});
    await opts.tokens.set(r.token);
    return r.token;
  }

  async function authed<T>(method: string, path: string, body?: unknown, timeoutMs?: number, signal?: AbortSignal): Promise<T> {
    let token = await ensureToken();
    try {
      return await raw<T>(method, path, body, token, timeoutMs, signal);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        await opts.tokens.set(null);
        token = await ensureToken();
        return raw<T>(method, path, body, token, timeoutMs, signal);
      }
      throw e;
    }
  }

  // the server's comparison budget, read once per session from GET /v1/settings (a failed read falls back to the default)
  // the server's comparison settings (budget, whether streaming pays off), read once per session; a failed read uses the defaults
  let compareSettings: Promise<{ budgetMs: number; streaming: boolean }> | null = null;
  const serverCompare = () =>
    (compareSettings ??= authed<SettingsResponse>('GET', '/settings')
      .then((s) => ({ budgetMs: s.compare?.budgetMs ?? DEFAULT_BUDGET_MS, streaming: s.compare?.streaming ?? false }))
      .catch(() => {
        compareSettings = null; // try again next time
        return { budgetMs: DEFAULT_BUDGET_MS, streaming: false };
      }));
  const compareTimeout = async () => (await serverCompare()).budgetMs + COMPARE_MARGIN_MS;

  const q = (params: Record<string, string | number>) =>
    Object.entries(params)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&');

  const client = {
    searchProducts: (text: string, limit = 10) =>
      authed<ProductSearchResponse>('GET', `/products/search?${q({ q: text, limit })}`),
    clubs: () => authed<ClubsResponse>('GET', '/clubs'),
    /** defaults and allowed ranges of user-adjustable settings (configured on the server) */
    settings: () => authed<SettingsResponse>('GET', '/settings'),
    geocode: (text: string) => authed<GeocodeResponse>('GET', `/geocode?${q({ q: text })}`, undefined, GEOCODE_TIMEOUT_MS),
    compare: async (req: CompareRequestInput, o: { signal?: AbortSignal } = {}): Promise<CompareResponse> => {
      const raw = await authed<unknown>('POST', '/baskets/compare', req, await compareTimeout(), o.signal);
      const check = (await loadValidator())(raw);
      if (!check.ok) {
        // English-only log for developers; the user gets a Hebrew error with a retry button (see the results page)
        console.error('compare response does not match the expected schema', check.problems);
        throw new ApiError('BAD_RESPONSE', 'compare response does not match the expected schema', 200);
      }
      return check.data;
    },
    /**
     * Streaming comparison (GET /compare/stream, Server-Sent Events): `onProgress` receives every intermediate answer (the cached
     * stores at once, then more as the server fetches them); resolves with the final answer. Same timeout and error codes as
     * `compare`. Where the response cannot be read as a stream (old browsers, some native runtimes) it falls back to `compare`.
     * `o.signal` cancels it (the connection is closed; the caller gets an ABORTED error and no further progress).
     */
    compareStream: async (req: CompareRequestInput, onProgress: (partial: CompareResponse) => void, o: { signal?: AbortSignal } = {}): Promise<CompareResponse> => {
      const timeoutMs = await compareTimeout();
      const ctrl = new AbortController();
      const unfollow = follow(o.signal, ctrl);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, timeoutMs);
      const fail = (e: unknown): never => {
        if (e instanceof ApiError) throw e;
        if (o.signal?.aborted && !timedOut) throw new ApiError(ABORTED, 'cancelled: compare stream', 0);
        throw timedOut ? new ApiError('TIMEOUT', `no answer within ${timeoutMs} ms: compare stream`, 0) : new ApiError('NETWORK', 'cannot reach the server: compare stream', 0);
      };
      try {
        let res: Response;
        try {
          res = await doFetch(`${base}/compare/stream?q=${base64url(JSON.stringify(req))}`, { headers: { Accept: 'text/event-stream' }, signal: ctrl.signal });
        } catch (e) {
          return fail(e);
        }
        if (!res.ok) {
          const err = (safeParse(await res.text()) as { error?: { code?: string; message?: string } } | undefined)?.error;
          throw new ApiError(err?.code ?? 'HTTP_' + res.status, err?.message ?? `HTTP ${res.status}`, res.status);
        }
        const reader = res.body?.getReader?.();
        if (!reader) {
          clearTimeout(timer);
          return await client.compare(req, o);
        }
        const validateCompareResponse = await loadValidator();
        const decoder = new TextDecoder();
        let buf = '';
        const valid = (data: unknown) => {
          const check = validateCompareResponse(data);
          if (!check.ok) {
            console.error('compare stream event does not match the expected schema', check.problems);
            throw new ApiError('BAD_RESPONSE', 'compare stream event does not match the expected schema', 200);
          }
          return check.data;
        };
        for (;;) {
          let chunk: ReadableStreamReadResult<Uint8Array>;
          try {
            chunk = await reader.read();
          } catch (e) {
            return fail(e);
          }
          if (chunk.done) break;
          buf += decoder.decode(chunk.value, { stream: true });
          let i: number;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
            const data = safeParse(/^data: (.*)$/m.exec(block)?.[1] ?? '');
            if (o.signal?.aborted) return fail(new Error('aborted'));
            if (event === 'progress') onProgress(valid(data));
            else if (event === 'done') return valid(data);
            else if (event === 'error') {
              const err = (data as { error?: { code?: string; message?: string } } | undefined)?.error;
              throw new ApiError(err?.code ?? 'INTERNAL', err?.message ?? 'compare stream failed', 200);
            }
          }
        }
        throw new ApiError('NETWORK', 'the compare stream ended without an answer', 0);
      } finally {
        clearTimeout(timer);
        unfollow();
      }
    },
    /** the comparison the UI should run: streaming when the server fetches prices live (GET /v1/settings → compare.streaming), else one request */
    compareLive: async (req: CompareRequestInput, onProgress: (partial: CompareResponse) => void, o: { signal?: AbortSignal } = {}): Promise<CompareResponse> =>
      (await serverCompare()).streaming ? client.compareStream(req, onProgress, o) : client.compare(req, o),
    listBaskets: () => authed<{ items: SavedBasket[] }>('GET', '/baskets'),
    saveBasket: (b: SavedBasketInput) => authed<SavedBasket>('POST', '/baskets', b),
    updateBasket: (id: string, b: SavedBasketInput) => authed<SavedBasket>('PUT', `/baskets/${id}`, b),
    deleteBasket: (id: string) => authed<void>('DELETE', `/baskets/${id}`),
    getPreferences: () => authed<UserPreferences>('GET', '/me/preferences'),
    savePreferences: (p: UserPreferences) => authed<UserPreferences>('PUT', '/me/preferences', p),
    async register(c: Credentials) {
      // Sends the current anonymous bearer so the server can claim that account.
      const token = await ensureToken();
      const r = await raw<AuthTokenResponse>('POST', '/auth/register', c, token);
      await opts.tokens.set(r.token);
      return r;
    },
    me: () => authed<MeResponse>('GET', '/me'),
    /** the user set a location: its area name, and the area's prices queued in the background (pre-warm) */
    prepareArea: (a: { location: { lat: number; lng: number }; radiusKm: number; productIds: string[] }) => authed<AreaPrepareResponse>('POST', '/areas/prepare', a),
    sampleBasket: () => authed<SampleBasketResponse>('GET', '/baskets/sample'),
    async login(c: Credentials) {
      // the anonymous token of this device (if any) goes along: the server merges its preferences and baskets into the account
      const current = await opts.tokens.get();
      const r = await raw<AuthTokenResponse>('POST', '/auth/login', c, current);
      await opts.tokens.set(r.token);
      return r;
    },
    async logout() {
      await opts.tokens.set(null);
    },
  };
  return client;
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** UTF-8 text as base64url (RFC 4648 §5), for the compare request in the stream URL */
function base64url(text: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function safeParse(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
}
