import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState as RNAppState } from 'react-native';
import {
  ABORTED,
  DEFAULTS,
  RESULT_VERSION,
  addLine,
  changeQty as changeQtyOf,
  compareRequest,
  errorCode,
  errorText,
  fromServerPreferences,
  preferencesOf,
  removeLine as removeLineOf,
  withAreaName,
  withLocation,
  type ApiClient,
  type BasketLine,
  type CompareResponse,
  type Persisted,
  type UserLocation,
  type UserPreferences,
} from '@grocery/client';
import type { MobileServices } from '../platform';
import { launchPlan, refreshDecision, savedResultIsFresh, type LaunchPlan } from '../logic/launch';

/** how long settings must stay unchanged before the results are refreshed automatically (the web's value) */
export const AUTO_REFRESH_MS = 400;
/** how long preference changes must stay unchanged before they are written to the server (the web's value) */
export const PREFS_SAVE_MS = 800;

/** the comparison currently running (or the outcome of the last one) */
export interface CompareRun {
  loading: boolean;
  /** the latest intermediate answer while streaming */
  live: CompareResponse | null;
  /** Hebrew error text of the last run, if it failed */
  error: string | null;
  /** the error code of the last failed run (NETWORK / TIMEOUT = offline: the saved result stays on screen) */
  code: string | null;
  /** the answer did not match the expected format */
  mismatch: boolean;
}
const IDLE: CompareRun = { loading: false, live: null, error: null, code: null, mismatch: false };

interface Ctx extends Persisted {
  /** the saved state was read (until then screens show nothing that depends on it) */
  hydrated: boolean;
  /** what the app does on opening, decided once from the saved state (0-tap returning user, 1-tap new user) */
  launch: LaunchPlan | null;
  /** a saved result from another app version was dropped: the user should compare again */
  lastStale: boolean;
  api: ApiClient;
  update: (patch: Partial<Persisted>) => void;
  addProduct: (p: { id: string; nameHe: string; isWeighted: boolean }) => void;
  changeQty: (productId: string, dir: 1 | -1) => void;
  removeLine: (productId: string) => void;
  setBasket: (lines: BasketLine[]) => void;
  setLocation: (loc: UserLocation) => void;
  reloadPreferences: () => Promise<void>;
  compare: CompareRun;
  runCompare: (o?: { force?: boolean }) => void;
}

const StateCtx = createContext<Ctx | null>(null);

/**
 * The phone app's state: the web's model (packages/client) kept in AsyncStorage in the web's format, the comparison runner (one at a
 * time, the newest wins, auto-refresh after a settings change), the location's area name and pre-warm, and the preferences synced
 * with the server. All pricing and ranking stays on the server.
 */
export function AppStateProvider({ services, children }: { services: MobileServices; children: ReactNode }) {
  const { api, saved } = services;
  const [state, setState] = useState<Persisted>(DEFAULTS);
  const [hydrated, setHydrated] = useState(false);
  const [launch, setLaunch] = useState<LaunchPlan | null>(null);
  const [lastStale, setLastStale] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    let cancelled = false;
    void saved.load().then((loaded) => {
      if (cancelled) return;
      if (loaded.discardedLast) setLastStale(true);
      setState(loaded.state);
      setLaunch(launchPlan(loaded.state, Date.now()));
      setHydrated(true); // in the same render as the loaded state: the defaults are never saved over the saved data
    });
    return () => {
      cancelled = true;
    };
  }, [saved]);

  useEffect(() => {
    if (hydrated) void saved.save(state);
  }, [state, hydrated, saved]);

  const update = useCallback((patch: Partial<Persisted>) => {
    if (patch.last) setLastStale(false);
    setState((s) => ({ ...s, ...patch, ...(patch.last ? { lastVersion: RESULT_VERSION } : {}) }));
  }, []);
  const setBasket = useCallback((basket: BasketLine[]) => setState((s) => ({ ...s, basket, sampleBasket: false })), []);
  const addProduct = useCallback((p: { id: string; nameHe: string; isWeighted: boolean }) => setState((s) => addLine(s, p)), []);
  const changeQty = useCallback((productId: string, dir: 1 | -1) => setState((s) => changeQtyOf(s, productId, dir)), []);
  const removeLine = useCallback((productId: string) => setState((s) => removeLineOf(s, productId)), []);

  // ---- the comparison runner ----
  const [run, setRun] = useState<CompareRun>(IDLE);
  const running = useRef<{ key: string; ctrl: AbortController } | null>(null);

  const runCompare = useCallback(
    (o: { force?: boolean } = {}) => {
      const s = stateRef.current;
      const req = compareRequest(s);
      if (!req) return;
      const key = JSON.stringify(req);
      if (running.current?.key === key) return;
      if (!o.force && s.last && s.lastRequestKey === key) return;
      running.current?.ctrl.abort();
      const ctrl = new AbortController();
      const mine = { key, ctrl };
      running.current = mine;
      setRun({ ...IDLE, loading: true });
      const current = () => running.current === mine;
      void api
        .compareLive(req, (p) => current() && setRun((r) => ({ ...r, live: p })), { signal: ctrl.signal })
        .then((res) => {
          if (!current()) return;
          setLastStale(false);
          const next = { ...stateRef.current, last: res, lastRequestKey: key, lastVersion: RESULT_VERSION };
          void saved.save(next); // at once: closing the app right after the answer must not lose it
          setState((st) => ({ ...st, last: res, lastRequestKey: key, lastVersion: RESULT_VERSION }));
          setRun(IDLE);
        })
        .catch((e) => {
          if (!current() || errorCode(e) === ABORTED) return;
          setRun({ ...IDLE, error: errorText(e), code: errorCode(e), mismatch: errorCode(e) === 'BAD_RESPONSE' });
        })
        .finally(() => {
          if (current()) running.current = null;
        });
    },
    [api, saved],
  );

  // auto-refresh: a change of basket, place, radius, clubs or any preference re-runs the comparison after a short pause
  const requestKey = useMemo(() => {
    const r = compareRequest(state);
    return r ? JSON.stringify(r) : null;
  }, [state]);
  useEffect(() => {
    if (!hydrated) return;
    const d = refreshDecision(stateRef.current, running.current?.key ?? null);
    if (d === 'cancel-running') {
      running.current?.ctrl.abort();
      running.current = null;
      setRun(IDLE);
    }
    if (d !== 'schedule') return;
    const t = setTimeout(() => runCompare(), AUTO_REFRESH_MS);
    return () => clearTimeout(t);
  }, [hydrated, requestKey, state.lastRequestKey, runCompare]);

  // ---- launch: the 0-tap journey (compare at once when there is a place and a basket) and the new user's starter basket ----
  useEffect(() => {
    if (!launch) return;
    if (launch.compare === 'refresh') runCompare({ force: true });
    if (launch.fetchSampleBasket)
      api
        .sampleBasket()
        .then((r) => {
          // only if the user has not started a basket meanwhile
          if (r.items.length && stateRef.current.basket.length === 0)
            setState((s) => ({ ...s, basket: r.items.map((i) => ({ productId: i.productId, nameHe: i.nameHe, qty: i.qty })), sampleBasket: true }));
        })
        .catch(() => undefined); // without it the user builds a basket themselves
    // once per launch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launch]);

  // back in the foreground after a while: a result that is no longer fresh is compared again
  useEffect(() => {
    const sub = RNAppState.addEventListener('change', (st) => {
      if (st !== 'active') return;
      const s = stateRef.current;
      if (s.last && compareRequest(s) && !savedResultIsFresh(s, Date.now())) runCompare({ force: true });
    });
    return () => sub.remove();
  }, [runCompare]);

  // ---- location: recent places, area name and pre-warm ----
  const setLocation = useCallback(
    (loc: UserLocation) => {
      const s = stateRef.current;
      const next = withLocation(s, loc).location!;
      setState((st) => withLocation(st, loc));
      api
        .prepareArea({ location: { lat: next.lat, lng: next.lng }, radiusKm: s.radiusKm, productIds: s.basket.map((l) => l.productId) })
        .then(({ area }) => {
          if (area && area !== next.area) setState((st) => withAreaName(st, next, area));
        })
        .catch(() => undefined);
    },
    [api],
  );

  // the first comparison starts the moment there is a place and a basket (the new user's 1 tap: the place, with the starter basket)
  useEffect(() => {
    const s = stateRef.current;
    if (hydrated && requestKey && !s.last && !s.lastRequestKey) runCompare({ force: true });
  }, [hydrated, requestKey, runCompare]);

  // ---- preferences on the server: read once after launch (and after login); changes written after a pause ----
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const serverPrefs = useRef<string | null>(null);
  const reloadPreferences = useCallback(async () => {
    try {
      const fromServer = fromServerPreferences(await api.getPreferences());
      if (fromServer) {
        serverPrefs.current = JSON.stringify(preferencesOf({ ...stateRef.current, ...fromServer }));
        setState((s) => ({ ...s, ...fromServer }));
      }
    } catch {
      /* offline or the server failed: this device's settings stay in use */
    } finally {
      setPrefsLoaded(true);
    }
  }, [api]);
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
        .catch(() => undefined);
    }, PREFS_SAVE_MS);
    return () => clearTimeout(t);
  }, [api, prefsLoaded, prefsJson]);

  const value = useMemo<Ctx>(
    () => ({ ...state, hydrated, launch, lastStale, api, update, addProduct, changeQty, removeLine, setBasket, setLocation, reloadPreferences, compare: run, runCompare }),
    [state, hydrated, launch, lastStale, api, update, addProduct, changeQty, removeLine, setBasket, setLocation, reloadPreferences, run, runCompare],
  );
  return <StateCtx.Provider value={value}>{children}</StateCtx.Provider>;
}

export function useAppState(): Ctx {
  const c = useContext(StateCtx);
  if (!c) throw new Error('useAppState outside AppStateProvider');
  return c;
}
