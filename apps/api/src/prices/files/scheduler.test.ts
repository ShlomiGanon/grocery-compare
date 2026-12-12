import { describe, expect, it } from 'vitest';
import type { PassReport } from './ingest';
import { PriceFileScheduler, STATE_KEY } from './scheduler';

const ok = (): PassReport[] => [{ chainId: 'c', mode: 'full', runId: 1, targets: 1, applied: 1, unchanged: 0, rejected: 0, failed: 0, gaps: 0, error: null }];

function setup(opts: { deltas?: boolean; fullError?: boolean; lastDay?: string } = {}) {
  const calls: string[] = [];
  const state = new Map<string, string>(opts.lastDay ? [[STATE_KEY, opts.lastDay]] : []);
  let now = new Date('2026-12-09T04:30:00Z'); // 06:30 Israel time
  const s = new PriceFileScheduler(
    {
      runFull: async () => (calls.push('full'), opts.fullError ? [{ ...ok()[0], error: 'HTTP 503' }] : ok()),
      runDeltas: async () => (calls.push('delta'), []),
    },
    { runAt: '07:00', deltas: opts.deltas ?? true, state: { get: async (k) => state.get(k) ?? null, set: async (k, v) => void state.set(k, v) }, now: () => now },
  );
  return { s, calls, state, at: (iso: string) => (now = new Date(iso)) };
}

describe('the price-file schedule (Israel time)', () => {
  it('runs the full pass once a day after the run time, and remembers the day', async () => {
    const t = setup();
    expect(await t.s.tick()).toBeNull(); // 06:30
    t.at('2026-12-09T05:05:00Z'); // 07:05
    expect(await t.s.tick()).toBe('full');
    expect(t.state.get(STATE_KEY)).toBe('2026-12-09');
    t.at('2026-12-09T05:15:00Z');
    expect(await t.s.tick()).toBeNull();
    expect(t.calls).toEqual(['full']);
  });

  it('catches up at once after a restart, but not twice on a day already done', async () => {
    const t = setup({ lastDay: '2026-12-09' });
    t.at('2026-12-09T10:05:00Z');
    expect(await t.s.tick()).not.toBe('full');
    t.at('2026-12-10T12:00:00Z');
    expect(await t.s.tick()).toBe('full');
  });

  it('tries a pass with a failed chain list again after an hour', async () => {
    const t = setup({ fullError: true, deltas: false });
    t.at('2026-12-09T05:05:00Z');
    await t.s.tick();
    t.at('2026-12-09T05:35:00Z');
    expect(await t.s.tick()).toBeNull();
    t.at('2026-12-09T06:06:00Z');
    expect(await t.s.tick()).toBe('full');
    expect(t.state.get(STATE_KEY)).toBeUndefined();
  });

  it('runs the deltas at minute 20 of each hour from 07:20 to 23:20, once per hour, only when enabled', async () => {
    const t = setup({ lastDay: '2026-12-09' });
    t.at('2026-12-09T05:10:00Z'); // 07:10
    expect(await t.s.tick()).toBeNull();
    t.at('2026-12-09T05:21:00Z'); // 07:21
    expect(await t.s.tick()).toBe('delta');
    t.at('2026-12-09T05:31:00Z');
    expect(await t.s.tick()).toBeNull();
    t.at('2026-12-09T06:20:00Z'); // 08:20
    expect(await t.s.tick()).toBe('delta');
    t.at('2026-12-09T22:20:00Z'); // 00:20 the next day: no full pass yet... and no deltas before the run time
    expect(await t.s.tick()).toBeNull();
    const off = setup({ deltas: false, lastDay: '2026-12-09' });
    off.at('2026-12-09T05:21:00Z');
    expect(await off.s.tick()).toBeNull();
  });
});
