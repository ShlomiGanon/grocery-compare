/**
 * A time budget for one comparison. `race(p)` waits for `p` only while the budget lasts: it resolves `{ done: true, value }` when `p`
 * settles in time (rethrowing its error), or `{ done: false }` when the budget runs out first. The promise itself is never cancelled:
 * a late answer still lands in the cache, so the next comparison is faster. A late rejection is swallowed (never an unhandled rejection).
 * `race(p, capMs)` waits at most `capMs` (and never past the budget); when the budget, not the cap, ran out, the budget is spent.
 */
export class Budget {
  private readonly deadline: number;
  /** set when a race timed out: a timer may fire a fraction of a millisecond before the clock reaches the deadline */
  private spent = false;
  constructor(
    ms: number,
    private now: () => number = () => performance.now(),
  ) {
    this.deadline = this.now() + ms;
  }

  remaining(): number {
    return this.spent ? 0 : Math.max(0, this.deadline - this.now());
  }

  expired(): boolean {
    return this.remaining() <= 0;
  }

  async race<T>(p: Promise<T>, capMs = Infinity): Promise<{ done: true; value: T } | { done: false }> {
    const settled = p.then(
      (value) => ({ done: true as const, value }),
      (error: unknown) => ({ done: true as const, error }),
    );
    const remaining = this.remaining();
    if (remaining <= 0) return { done: false };
    const capped = capMs < remaining;
    const left = capped ? capMs : remaining;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<{ done: false }>((resolve) => {
      timer = setTimeout(() => {
        if (!capped) this.spent = true;
        resolve({ done: false });
      }, left);
    });
    try {
      const r = await Promise.race([settled, timeout]);
      if (!r.done) return r;
      if ('error' in r) throw r.error;
      return { done: true, value: r.value };
    } finally {
      clearTimeout(timer);
    }
  }
}
