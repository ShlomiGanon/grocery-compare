// Framework-free API client: no Next.js / DOM imports, so it can be reused from Expo.
import { validateCompareResponse } from '@grocery/shared';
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
/** address lookups go through a slow, rate-limited geocoder with retries on the server */
const GEOCODE_TIMEOUT_MS = 25000;

export function createApiClient(opts: ApiClientOptions) {
  const doFetch: typeof fetch = opts.fetchImpl ?? ((...a) => fetch(...a));
  const base = opts.baseUrl.replace(/\/$/, '') + '/v1';
  const defaultTimeout = opts.timeoutMs ?? 15000;

  // Errors carry a stable `code` (docs/ERROR_CODES.md); the message is for developers only, the UI shows Hebrew text by code.
  async function raw<T>(method: string, path: string, body?: unknown, token?: string | null, timeoutMs = defaultTimeout): Promise<T> {
    const ctrl = new AbortController();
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
      throw timedOut ? new ApiError('TIMEOUT', `no answer within ${timeoutMs} ms: ${method} ${path}`, 0) : new ApiError('NETWORK', `cannot reach the server: ${method} ${path}`, 0);
    } finally {
      clearTimeout(timer);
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

  async function authed<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
    let token = await ensureToken();
    try {
      return await raw<T>(method, path, body, token, timeoutMs);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        await opts.tokens.set(null);
        token = await ensureToken();
        return raw<T>(method, path, body, token, timeoutMs);
      }
      throw e;
    }
  }

  // the server's comparison budget, read once per session from GET /v1/settings (a failed read falls back to the default)
  let budgetMs: Promise<number> | null = null;
  const compareTimeout = async () => {
    budgetMs ??= authed<SettingsResponse>('GET', '/settings')
      .then((s) => s.compare?.budgetMs ?? DEFAULT_BUDGET_MS)
      .catch(() => {
        budgetMs = null; // try again next time
        return DEFAULT_BUDGET_MS;
      });
    return (await budgetMs) + COMPARE_MARGIN_MS;
  };

  const q = (params: Record<string, string | number>) =>
    Object.entries(params)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&');

  return {
    searchProducts: (text: string, limit = 10) =>
      authed<ProductSearchResponse>('GET', `/products/search?${q({ q: text, limit })}`),
    clubs: () => authed<ClubsResponse>('GET', '/clubs'),
    /** defaults and allowed ranges of user-adjustable settings (configured on the server) */
    settings: () => authed<SettingsResponse>('GET', '/settings'),
    geocode: (text: string) => authed<GeocodeResponse>('GET', `/geocode?${q({ q: text })}`, undefined, GEOCODE_TIMEOUT_MS),
    compare: async (req: CompareRequestInput): Promise<CompareResponse> => {
      const raw = await authed<unknown>('POST', '/baskets/compare', req, await compareTimeout());
      const check = validateCompareResponse(raw);
      if (!check.ok) {
        // English-only log for developers; the user gets a Hebrew error with a retry button (see the results page)
        console.error('compare response does not match the expected schema', check.problems);
        throw new ApiError('BAD_RESPONSE', 'compare response does not match the expected schema', 200);
      }
      return check.data;
    },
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
    async login(c: Credentials) {
      const r = await raw<AuthTokenResponse>('POST', '/auth/login', c);
      await opts.tokens.set(r.token);
      return r;
    },
    async logout() {
      await opts.tokens.set(null);
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

function safeParse(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
}
