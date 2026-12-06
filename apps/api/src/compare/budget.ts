/**
 * A time budget for one comparison. `race(p)` waits for `p` only while the budget lasts: it resolves `{ done: true, value }` when `p`
 * settles in time (rethrowing its error), or `{ done: false }` when the budget runs out first. The promise itself is never cancelled:
 * a late answer still lands in the cache, so the next comparison is faster. A late rejection is swallowed (never an unhandled rejection).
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

  async race<T>(p: Promise<T>): Promise<{ done: true; value: T } | { done: false }> {
    const settled = p.then(
      (value) => ({ done: true as const, value }),
      (error: unknown) => ({ done: true as const, error }),
    );
    const left = this.remaining();
    if (left <= 0) return { done: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<{ done: false }>((resolve) => {
      timer = setTimeout(() => {
        this.spent = true;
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
