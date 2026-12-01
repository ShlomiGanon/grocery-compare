import { describe, expect, it } from 'vitest';
import { Budget } from './budget';

const later = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));

describe('Budget', () => {
  it('passes a value through when the promise settles in time', async () => {
    expect(await new Budget(200).race(later(10, 'x'))).toEqual({ done: true, value: 'x' });
  });

  it('gives up when the budget runs out first, without waiting for the promise', async () => {
    const b = new Budget(50);
    const t = performance.now();
    expect(await b.race(later(400, 'late'))).toEqual({ done: false });
    expect(performance.now() - t).toBeLessThan(300);
    expect(b.expired()).toBe(true);
    expect(await b.race(Promise.resolve('instant'))).toEqual({ done: false }); // nothing more is waited for once it is spent
  });

  it('rethrows an error that arrives in time', async () => {
    await expect(new Budget(200).race(Promise.reject(new Error('boom')))).rejects.toThrow('boom');
  });

  it('swallows an error that arrives after the budget ran out (no unhandled rejection)', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    const late = new Promise((_, reject) => setTimeout(() => reject(new Error('late')), 60));
    expect(await new Budget(10).race(late)).toEqual({ done: false });
    await later(120, null);
    process.off('unhandledRejection', onUnhandled);
    expect(unhandled).toEqual([]);
  });
});
