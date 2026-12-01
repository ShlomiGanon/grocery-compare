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
}

export function createApiClient(opts: ApiClientOptions) {
  const doFetch: typeof fetch = opts.fetchImpl ?? ((...a) => fetch(...a));
  const base = opts.baseUrl.replace(/\/$/, '') + '/v1';

  async function raw<T>(method: string, path: string, body?: unknown, token?: string | null): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(base + path, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError('NETWORK', 'לא ניתן להתחבר לשרת', 0);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const json = text ? safeParse(text) : undefined;
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string } } | undefined)?.error;
      throw new ApiError(err?.code ?? 'HTTP_' + res.status, err?.message ?? 'שגיאה בשרת (' + res.status + ')', res.status);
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

  async function authed<T>(method: string, path: string, body?: unknown): Promise<T> {
    let token = await ensureToken();
    try {
      return await raw<T>(method, path, body, token);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        await opts.tokens.set(null);
        token = await ensureToken();
        return raw<T>(method, path, body, token);
      }
      throw e;
    }
  }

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
    geocode: (text: string) => authed<GeocodeResponse>('GET', `/geocode?${q({ q: text })}`),
    compare: async (req: CompareRequestInput): Promise<CompareResponse> => {
      const raw = await authed<unknown>('POST', '/baskets/compare', req);
      const check = validateCompareResponse(raw);
      if (!check.ok) {
        // English-only log for developers; the user gets a Hebrew error with a retry button (see the results page)
        console.error('compare response does not match the expected schema', check.problems);
        throw new ApiError('BAD_RESPONSE', 'התקבלה תשובה בפורמט לא צפוי מהשרת (ייתכן שהאפליקציה והשרת הם בגרסאות שונות).', 200);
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
