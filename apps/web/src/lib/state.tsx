'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ABORTED, createApiClient, type ApiClient, type TokenStore } from './api-client';
import { errorCode, errorText } from './errors';
import type { CompareRequestInput, CompareResponse, RankingMode, UserPreferences } from './types';
import { num } from './format';

/** bump whenever the compare response format or its meaning changes: results saved by another version are discarded, not rendered */
export const RESULT_VERSION = 11; // 11: meta.engine / snapshotAgeMs (Phase 11 fast engine); 10: option priceSource / pricesPublishedAt (Phase 11 price files); 9: chain promotions and club prices (item promo / clubPrice / promoEndsAt, option promoData); 8: ranking modes, partial-basket stores (complete, missingItems), comparisonLine; 7: meta.clubs (club data per chain); 6: partial + pending (time budget); 5: unlocatedOptions + meta.unlocatedStores / borrowedPriceRatio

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
  /** the town of the nearest stores (from the server); null/absent until known */
  area?: string | null;
}
/** how many recent locations are kept */
export const RECENT_LOCATIONS = 3;
const sameLocation = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lng - b.lng) < 1e-4;
/** the short name of a location for the location bar: the area when known, otherwise the label up to its first comma */
export const placeName = (l: UserLocation) => l.area || l.label.split(',')[0]!.trim();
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
  /** how the results are ordered */
  rankingMode: RankingMode;
  /** the last RECENT_LOCATIONS places, newest first */
  recentLocations: UserLocation[];
  /** the basket is the starter basket the app filled in for a new user (not chosen by them) */
  sampleBasket?: boolean;
  last: CompareResponse | null;
  /** the request `last` answers (its JSON): an identical request is never sent again by the auto-refresh */
  lastRequestKey?: string | null;
  /** RESULT_VERSION the saved `last` was produced under */
  lastVersion?: number;
  /** fingerprint() of the saved `last` as it was saved (written by persist, read once on load) */
  lastFingerprint?: string | null;
}

const DEFAULTS: Persisted = { basket: [], location: null, radiusKm: 5, clubs: [], distanceWeight: 0.5, includeUnlocated: false, borrowedPriceRatio: null, rankingMode: 'cheapest', recentLocations: [], sampleBasket: false, last: null, lastRequestKey: null, lastVersion: RESULT_VERSION };

/** the preferences kept on the server (GET/PUT /v1/me/preferences), from the state */
export function preferencesOf(s: Persisted): UserPreferences {
  const loc = (l: UserLocation) => ({ lat: l.lat, lng: l.lng, label: l.label.slice(0, 300), area: l.area ?? null });
  return {
    clubs: [...s.clubs].sort(),
    rankingMode: s.rankingMode,
    distanceWeight: s.distanceWeight,
    includeUnlocated: s.includeUnlocated,
    radiusKm: s.radiusKm,
    ...(s.borrowedPriceRatio !== null ? { borrowedPriceRatio: s.borrowedPriceRatio } : {}),
    lastLocation: s.location ? loc(s.location) : null,
    recentLocations: s.recentLocations.slice(0, RECENT_LOCATIONS).map(loc),
  };
}
/** how long preference changes must stay unchanged before they are written to the server */
export const PREFS_SAVE_MS = 800;
const KEY = 'gc_state_v1';
const TOKEN_KEY = 'gc_token';

/**
 * Fingerprint of a saved result (FNV-1a, 32 bit, over its JSON). Every result in the state passed the response schema when it
 * arrived (api-client), and the fingerprint is saved with it: on the next page load a result whose JSON still has that fingerprint,
 * saved by this RESULT_VERSION, is the very result that was checked, and is shown without loading the validator (Zod, ~76 kB) and
 * checking it again. Anything else (another version, an edited or damaged entry) is checked in full and dropped if it fails, as before.
 * Phase 9: that download and check sat on the critical path of the results and store pages, which render nothing until hydrated.
 * It guards against accident, not against someone editing their own storage (who gains nothing from it).
 */
export function fingerprint(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${s.length.toString(36)}.${(h >>> 0).toString(36)}`;
}
/** the fingerprint of each result object, computed once (the state is saved after every change) */
const fingerprints = new WeakMap<object, string>();
const fingerprintOf = (last: CompareResponse) => {
  let f = fingerprints.get(last);
  if (!f) fingerprints.set(last, (f = fingerprint(JSON.stringify(last))));
  return f;
};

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

/** the comparison currently running (or the outcome of the last one) */
export interface CompareRun {
  loading: boolean;
  /** the latest intermediate answer while streaming */
  live: CompareResponse | null;
  /** Hebrew error text of the last run, if it failed */
  error: string | null;
  /** the answer did not match the expected format */
  mismatch: boolean;
}

/** how long settings must stay unchanged before the results are refreshed automatically */
export const AUTO_REFRESH_MS = 400;

/** the comparison request for the current state, or null when it cannot run (no location or an empty basket) */
export function compareRequest(s: Persisted): CompareRequestInput | null {
  if (!s.location || s.basket.length === 0) return null;
  return {
    items: s.basket.map((l) => ({ productId: l.productId, qty: l.qty })),
    location: { lat: s.location.lat, lng: s.location.lng },
    radiusKm: s.radiusKm,
    // borrowedPriceRatio null = the server's configured default
    preferences: { clubs: [...s.clubs].sort(), rankingMode: s.rankingMode, distanceWeight: s.distanceWeight, includeUnlocated: s.includeUnlocated, ...(s.borrowedPriceRatio !== null ? { borrowedPriceRatio: s.borrowedPriceRatio } : {}) },
    topN: 5,
  };
}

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
  /** choose where to compare from: becomes the newest recent location; the server resolves its area and pre-warms its prices */
  setLocation: (loc: UserLocation) => void;
  /** the server's preferences were read (or could not be): until then nothing is written back */
  prefsLoaded: boolean;
  /** read the preferences from the server again (after login) and apply them */
  reloadPreferences: () => Promise<void>;
  compare: CompareRun;
  /**
   * Runs the comparison for the current settings. An identical request already running is joined, not sent again; `force` runs
   * it even when the saved result already answers it (the explicit "compare" / retry buttons). A newer run cancels an older one.
   */
  runCompare: (o?: { force?: boolean }) => void;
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
    if (saved.last && saved.lastVersion === RESULT_VERSION && saved.lastFingerprint === fingerprint(JSON.stringify(saved.last))) {
      fingerprints.set(saved.last, saved.lastFingerprint); // the very result that was checked on arrival
    } else if (saved.last) {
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

  const persist = useCallback((s: Persisted) => {
    try {
      const raw = JSON.stringify({ ...s, lastFingerprint: s.last ? fingerprintOf(s.last) : null });
      if (raw === lastWritten.current) return;
      lastWritten.current = raw;
      localStorage.setItem(KEY, raw);
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    // Gate on the `hydrated` STATE, not a ref: it becomes true in the same render as the loaded state, so the defaults are never
    // written over the saved data (which another tab opening at the same moment would then load and keep).
    if (hydrated) persist(state);
  }, [state, hydrated, persist]);

  const update = useCallback((patch: Partial<Persisted>) => {
    if (patch.last) setLastStale(false); // a fresh valid result replaces the discarded one
    setState((s) => ({ ...s, ...patch, ...(patch.last ? { lastVersion: RESULT_VERSION } : {}) }));
  }, []);
  // any change the user makes to the basket makes it theirs (no longer the starter basket)
  const setBasket = useCallback((basket: BasketLine[]) => setState((s) => ({ ...s, basket, sampleBasket: false })), []);
  const addProduct = useCallback((p: { id: string; nameHe: string; isWeighted: boolean }) => {
    setState((s) => {
      if (s.basket.some((l) => l.productId === p.id)) return s;
      return { ...s, sampleBasket: false, basket: [...s.basket, { productId: p.id, nameHe: p.nameHe, qty: 1, isWeighted: p.isWeighted }] };
    });
  }, []);
  const changeQty = useCallback((productId: string, dir: 1 | -1) => {
    setState((s) => ({
      ...s,
      sampleBasket: false,
      basket: s.basket.flatMap((l) => {
        if (l.productId !== productId) return [l];
        const step = l.isWeighted ? 0.5 : 1;
        const qty = Math.round((l.qty + dir * step) * 10) / 10;
        return qty > 0 ? [{ ...l, qty }] : [];
      }),
    }));
  }, []);
  const removeLine = useCallback(
    (productId: string) => setState((s) => ({ ...s, sampleBasket: false, basket: s.basket.filter((l) => l.productId !== productId) })),
    [],
  );

  // ---- the comparison runner: one at a time, the newest wins; settings changes refresh the results after a short pause ----
  const [run, setRun] = useState<CompareRun>({ loading: false, live: null, error: null, mismatch: false });
  const stateRef = useRef(state);
  stateRef.current = state;
  const running = useRef<{ key: string; ctrl: AbortController } | null>(null);

  const runCompare = useCallback((o: { force?: boolean } = {}) => {
    const s = stateRef.current;
    const req = compareRequest(s);
    if (!req) return;
    const key = JSON.stringify(req);
    if (running.current?.key === key) return; // the same comparison is already on its way
    if (!o.force && s.last && s.lastRequestKey === key) return; // the result on screen already answers it
    running.current?.ctrl.abort(); // a newer request replaces the older one (its stream is closed)
    const ctrl = new AbortController();
    const mine = { key, ctrl };
    running.current = mine;
    setRun({ loading: true, live: null, error: null, mismatch: false });
    const current = () => running.current === mine;
    void api
      .compareLive(req, (p) => current() && setRun((r) => ({ ...r, live: p })), { signal: ctrl.signal })
      .then((res) => {
        if (!current()) return;
        setLastStale(false);
        // saved at once, not only after the next render: leaving the page right after the answer must not lose it
        // (the render after setState saves it again, with anything else that changed meanwhile)
        persist({ ...stateRef.current, last: res, lastRequestKey: key, lastVersion: RESULT_VERSION });
        setState((st) => ({ ...st, last: res, lastRequestKey: key, lastVersion: RESULT_VERSION }));
        setRun({ loading: false, live: null, error: null, mismatch: false });
      })
      .catch((e) => {
        if (!current() || errorCode(e) === ABORTED) return;
        setRun({ loading: false, live: null, error: errorText(e), mismatch: errorCode(e) === 'BAD_RESPONSE' });
      })
      .finally(() => {
        if (current()) running.current = null;
      });
  }, [persist]);

  // auto-refresh: once a comparison has been made, a change of basket, place, radius, clubs, ranking mode or any other preference
  // re-runs it after AUTO_REFRESH_MS of quiet (a burst of changes sends one request); the old results stay on screen meanwhile
  const requestKey = useMemo(() => {
    const r = compareRequest(state);
    return r ? JSON.stringify(r) : null;
  }, [state]);
  const compared = !!state.last || !!state.lastRequestKey;
  useEffect(() => {
    if (!hydrated || !compared || !requestKey) return;
    if (requestKey === state.lastRequestKey) {
      // changed back to what is on screen: a comparison for the settings in between is no longer wanted
      if (running.current && running.current.key !== requestKey) {
        running.current.ctrl.abort();
        running.current = null;
        setRun({ loading: false, live: null, error: null, mismatch: false });
      }
      return;
    }
    const t = setTimeout(() => runCompare(), AUTO_REFRESH_MS);
    return () => clearTimeout(t);
  }, [hydrated, compared, requestKey, state.lastRequestKey, runCompare]);

  // ---- location: recent places, area name and pre-warm ----
  const setLocation = useCallback((loc: UserLocation) => {
    const s = stateRef.current;
    const known = s.recentLocations.find((r) => sameLocation(r, loc));
    const next: UserLocation = { ...loc, area: loc.area ?? known?.area ?? null };
    setState((st) => ({ ...st, location: next, recentLocations: [next, ...st.recentLocations.filter((r) => !sameLocation(r, next))].slice(0, RECENT_LOCATIONS) }));
    // one request: the area name for the bar, and the area's prices queued at background priority before the first comparison
    api
      .prepareArea({ location: { lat: next.lat, lng: next.lng }, radiusKm: s.radiusKm, productIds: s.basket.map((l) => l.productId) })
      .then(({ area }) => {
        if (!area || area === next.area) return;
        const named = (l: UserLocation) => (sameLocation(l, next) ? { ...l, area } : l);
        setState((st) => ({ ...st, location: st.location ? named(st.location) : st.location, recentLocations: st.recentLocations.map(named) }));
      })
      .catch(() => undefined); // best effort: the label stays, and a comparison fetches what it needs itself
  }, []);

  // ---- preferences on the server: read once on startup (and after login); every change is written after PREFS_SAVE_MS ----
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  /** the preferences JSON the server holds, as far as this tab knows: an unchanged state is never written back */
  const serverPrefs = useRef<string | null>(null);
  const reloadPreferences = useCallback(async () => {
    try {
      const p = await api.getPreferences();
      // an account that never saved preferences has nothing to give: this device's settings are written to it instead
      if (p.savedAt) {
        const loc = (l: NonNullable<UserPreferences['lastLocation']>): UserLocation => ({ lat: l.lat, lng: l.lng, label: l.label, area: l.area });
        const fromServer: Partial<Persisted> = {
          clubs: p.clubs,
          rankingMode: p.rankingMode,
          distanceWeight: p.distanceWeight,
          includeUnlocated: p.includeUnlocated,
          radiusKm: p.radiusKm,
          borrowedPriceRatio: p.borrowedPriceRatio ?? null,
          ...(p.lastLocation ? { location: loc(p.lastLocation) } : {}),
          ...(p.recentLocations.length ? { recentLocations: p.recentLocations.map(loc) } : {}),
        };
        serverPrefs.current = JSON.stringify(preferencesOf({ ...stateRef.current, ...fromServer }));
        setState((s) => ({ ...s, ...fromServer }));
      }
    } catch {
      /* offline or the server failed: this device's settings stay in use */
    } finally {
      setPrefsLoaded(true);
    }
  }, []);
  useEffect(() => {
    if (hydrated) void reloadPreferences();
  }, [hydrated, reloadPreferences]);
  const prefsJson = useMemo(() => JSON.stringify(preferencesOf(state)), [state]);
  useEffect(() => {
    if (!prefsLoaded || prefsJson === serverPrefs.current) return;
    const t = setTimeout(() => {
      api
        .savePreferences(JSON.parse(prefsJson) as UserPreferences)
        .then(() => {
          serverPrefs.current = prefsJson;
        })
        .catch(() => undefined); // best effort: kept on this device, written with the next change
    }, PREFS_SAVE_MS);
    return () => clearTimeout(t);
  }, [prefsLoaded, prefsJson]);

  const value = useMemo<Ctx>(
    () => ({ ...state, hydrated, lastStale, api, update, addProduct, changeQty, removeLine, setBasket, setLocation, prefsLoaded, reloadPreferences, compare: run, runCompare }),
    [state, hydrated, lastStale, update, addProduct, changeQty, removeLine, setBasket, setLocation, prefsLoaded, reloadPreferences, run, runCompare],
  );
  return <StateCtx.Provider value={value}>{children}</StateCtx.Provider>;
}

export function useAppState(): Ctx {
  const c = useContext(StateCtx);
  if (!c) throw new Error('useAppState outside provider');
  return c;
}

// Display-only formatting helpers (no calculations on prices).
export { money, km } from './format';
/** pack size for display: 0.75 kg -> 750 גרם, 0.5 l -> 500 מ״ל */
export function sizeText(s: { value: number; unit: 'kg' | 'l' | 'unit' } | null | undefined): string {
  if (!s) return '';
  const n = num;
  if (s.unit === 'kg') return s.value < 1 ? `${n(s.value * 1000)} גרם` : `${n(s.value)} ק״ג`;
  if (s.unit === 'l') return s.value < 1 ? `${n(s.value * 1000)} מ״ל` : `${n(s.value)} ליטר`;
  return `${n(s.value)} יח׳`;
}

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

/** the time alone when it is today ("06:30"), else the date and time */
export const timeOrDateTime = (iso: string, now = new Date()) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString('he-IL', { timeStyle: 'short' }) : dateTime(iso);
};
