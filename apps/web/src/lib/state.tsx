'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createApiClient, type ApiClient, type TokenStore } from './api-client';
import type { CompareResponse } from './types';

/** bump whenever the compare response format or its meaning changes: results saved by another version are discarded, not rendered */
export const RESULT_VERSION = 7; // 7: meta.clubs (club data per chain); 6: partial + pending (time budget); 5: unlocatedOptions + meta.unlocatedStores / borrowedPriceRatio

export interface BasketLine {
  productId: string;
  nameHe: string;
  qty: number;
  /** UI hint only (quantity step); never used for pricing. */
  isWeighted?: boolean;
}
export interface UserLocation {
  lat: number;
  lng: number;
  label: string;
}
interface Persisted {
  basket: BasketLine[];
  location: UserLocation | null;
  radiusKm: number;
  clubs: string[];
  distanceWeight: number;
  /** also compare stores whose location is unknown (shown separately, ranked by price only) */
  includeUnlocated: boolean;
  /** the user's borrowed-price ratio; null = the server's default (range and default come from GET /v1/settings) */
  borrowedPriceRatio: number | null;
  last: CompareResponse | null;
  /** RESULT_VERSION the saved `last` was produced under */
  lastVersion?: number;
}

const DEFAULTS: Persisted = { basket: [], location: null, radiusKm: 5, clubs: [], distanceWeight: 0.5, includeUnlocated: false, borrowedPriceRatio: null, last: null, lastVersion: RESULT_VERSION };
const KEY = 'gc_state_v1';
const TOKEN_KEY = 'gc_token';

const tokenStore: TokenStore = {
  get() {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set(t) {
    try {
      if (t) localStorage.setItem(TOKEN_KEY, t);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* ignore */
    }
  },
};

const api = createApiClient({
  baseUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
  tokens: tokenStore,
});

interface Ctx extends Persisted {
  hydrated: boolean;
  /** a saved result was found but is unusable (older format / invalid): it was discarded, the user should re-run the comparison */
  lastStale: boolean;
  api: ApiClient;
  update: (patch: Partial<Persisted>) => void;
  addProduct: (p: { id: string; nameHe: string; isWeighted: boolean }) => void;
  changeQty: (productId: string, dir: 1 | -1) => void;
  removeLine: (productId: string) => void;
  setBasket: (lines: BasketLine[]) => void;
}

const StateCtx = createContext<Ctx | null>(null);

/**
 * parses saved state; a saved result from another app version (or one that fails the schema) is dropped, not rendered. The schema
 * check (and Zod with it) is loaded only when there is a saved result to check, so it stays out of every page's first load.
 */
async function readPersisted(raw: string): Promise<{ state: Persisted; discardedLast: boolean } | null> {
  try {
    const saved = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Persisted>) };
    let discardedLast = false;
    if (saved.last) {
      const { validateCompareResponse } = await import('@grocery/shared');
      const check = validateCompareResponse(saved.last);
      if (saved.lastVersion !== RESULT_VERSION || !check.ok) {
        console.warn('discarding a saved comparison result: it was produced by another version of the app or does not match the schema', { savedVersion: saved.lastVersion, currentVersion: RESULT_VERSION, problems: check.ok ? [] : check.problems });
        saved.last = null;
        discardedLast = true;
      }
    }
    return { state: saved, discardedLast };
  } catch {
    return null;
  }
}

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Persisted>(DEFAULTS);
  const [hydrated, setHydrated] = useState(false);
  const [lastStale, setLastStale] = useState(false);
  /** the exact string last read from / written to storage: avoids echoing another tab's write straight back */
  const lastWritten = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async (raw: string | null) => {
      if (!raw) return;
      const loaded = await readPersisted(raw);
      if (!loaded || cancelled) return;
      lastWritten.current = raw;
      if (loaded.discardedLast) setLastStale(true);
      setState(loaded.state);
    };
    void (async () => {
      let raw: string | null = null;
      try {
        raw = localStorage.getItem(KEY);
      } catch {
        /* ignore */
      }
      await load(raw);
      if (!cancelled) setHydrated(true); // only now: pages never see the defaults in place of the saved data
    })();
    // keep several open tabs in step: the newest write wins everywhere instead of a stale tab overwriting it later
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY && e.newValue !== lastWritten.current) void load(e.newValue);
    };
    window.addEventListener('storage', onStorage);
    return () => {
      cancelled = true;
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    // Gate on the `hydrated` STATE, not a ref: it becomes true in the same render as the loaded state, so the defaults are never
    // written over the saved data (which another tab opening at the same moment would then load and keep).
    if (!hydrated) return;
    try {
      const raw = JSON.stringify(state);
      if (raw === lastWritten.current) return;
      lastWritten.current = raw;
      localStorage.setItem(KEY, raw);
    } catch {
      /* ignore */
    }
  }, [state, hydrated]);

  const update = useCallback((patch: Partial<Persisted>) => {
    if (patch.last) setLastStale(false); // a fresh valid result replaces the discarded one
    setState((s) => ({ ...s, ...patch, ...(patch.last ? { lastVersion: RESULT_VERSION } : {}) }));
  }, []);
  const setBasket = useCallback((basket: BasketLine[]) => setState((s) => ({ ...s, basket })), []);
  const addProduct = useCallback((p: { id: string; nameHe: string; isWeighted: boolean }) => {
    setState((s) => {
      if (s.basket.some((l) => l.productId === p.id)) return s;
      return { ...s, basket: [...s.basket, { productId: p.id, nameHe: p.nameHe, qty: 1, isWeighted: p.isWeighted }] };
    });
  }, []);
  const changeQty = useCallback((productId: string, dir: 1 | -1) => {
    setState((s) => ({
      ...s,
      basket: s.basket.flatMap((l) => {
        if (l.productId !== productId) return [l];
        const step = l.isWeighted ? 0.5 : 1;
        const qty = Math.round((l.qty + dir * step) * 10) / 10;
        return qty > 0 ? [{ ...l, qty }] : [];
      }),
    }));
  }, []);
  const removeLine = useCallback(
    (productId: string) => setState((s) => ({ ...s, basket: s.basket.filter((l) => l.productId !== productId) })),
    [],
  );

  const value = useMemo<Ctx>(
    () => ({ ...state, hydrated, lastStale, api, update, addProduct, changeQty, removeLine, setBasket }),
    [state, hydrated, lastStale, update, addProduct, changeQty, removeLine, setBasket],
  );
  return <StateCtx.Provider value={value}>{children}</StateCtx.Provider>;
}

export function useAppState(): Ctx {
  const c = useContext(StateCtx);
  if (!c) throw new Error('useAppState outside provider');
  return c;
}

// Display-only formatting helpers (no calculations on prices).
export const money = (n: number) => `₪${n.toFixed(2)}`;
/** pack size for display: 0.75 kg -> 750 גרם, 0.5 l -> 500 מ״ל */
export function sizeText(s: { value: number; unit: 'kg' | 'l' | 'unit' } | null | undefined): string {
  if (!s) return '';
  const n = (v: number) => String(Math.round(v * 100) / 100);
  if (s.unit === 'kg') return s.value < 1 ? `${n(s.value * 1000)} גרם` : `${n(s.value)} ק״ג`;
  if (s.unit === 'l') return s.value < 1 ? `${n(s.value * 1000)} מ״ל` : `${n(s.value)} ליטר`;
  return `${n(s.value)} יח׳`;
}

export const km = (n: number) => `${n.toFixed(1)} ק״מ`;
/** "street, city" for display; the city is not repeated when the source's address already ends with it ("בעלי המלאכה 3 , נתיבות") */
export const storeAddress = (s: { address?: string | null; city: string }) => {
  const a = (s.address ?? '').replace(/[\s,]+$/, '').trim();
  if (!a) return s.city || 'כתובת לא ידועה';
  const norm = (x: string) => x.replace(/["'״׳-]/g, ' ').replace(/\s+/g, ' ').trim();
  return norm(a).endsWith(norm(s.city)) ? a.replace(/\s+,/g, ',') : `${a}, ${s.city}`;
};
export const dateTime = (iso: string) => {
  try {
    return new Date(iso).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return iso;
  }
};
