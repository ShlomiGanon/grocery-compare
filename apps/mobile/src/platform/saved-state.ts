import { DEFAULTS, fingerprint, readPersisted, type Persisted } from '@grocery/client';

/** the part of AsyncStorage the saved state uses (the module itself in the app, a fake in tests) */
export interface KeyValueLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** the web app's localStorage key; the same format, so the two clients read each other's saved state */
export const STATE_KEY = 'gc_state_v1';

/** what a launch starts from: the saved state, or the defaults (a first launch, or saved state that could not be read) */
export interface Loaded {
  state: Persisted;
  /** a saved result from another app version, or one that failed the schema, was dropped */
  discardedLast: boolean;
}

/**
 * The offline scope of the phone app (owner, 2026-12-06): the last result and the basket, kept with the preferences in device
 * storage in the web app's format. Load and save never throw: storage that fails gives the defaults, and a failed save is reported.
 */
export function savedState(kv: KeyValueLike, key = STATE_KEY) {
  return {
    async load(): Promise<Loaded> {
      let raw: string | null = null;
      try {
        raw = await kv.getItem(key);
      } catch {
        return { state: DEFAULTS, discardedLast: false };
      }
      if (!raw) return { state: DEFAULTS, discardedLast: false };
      const r = await readPersisted(raw);
      if (r) return r;
      await kv.removeItem(key).catch(() => undefined); // unreadable: start over rather than fail on every launch
      return { state: DEFAULTS, discardedLast: false };
    },
    /** true when saved */
    async save(s: Persisted): Promise<boolean> {
      const raw = JSON.stringify({ ...s, lastFingerprint: s.last ? fingerprint(JSON.stringify(s.last)) : null });
      try {
        await kv.setItem(key, raw);
        return true;
      } catch {
        return false;
      }
    },
  };
}
