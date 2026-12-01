'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Motion helpers (docs/DESIGN_BRIEF.md, Motion). CSS does the entering, pressing and sheet motion; the two things CSS cannot do
 * alone are here, both with the Web Animations API (no animation library):
 *  - layout reordering (FLIP): a re-ranked list slides each row from its old place to its new one with the project spring;
 *  - count-up totals: a changed total runs to its new value while the real value is already in the DOM.
 * Both do nothing under prefers-reduced-motion, and a new change cancels a running animation.
 */

/** stiffness 300, damping 30, mass 1 sampled as CSS linear() (the --ease-spring token) */
export const SPRING = 'linear(0, 0.073, 0.228, 0.401, 0.561, 0.693, 0.796, 0.871, 0.923, 0.958, 0.979, 0.992, 1, 1.003, 1)';

export const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * FLIP reordering for the children of a container that carry data-flip-key: after a render that moved them, each moved child
 * animates from its previous position to its new one (350 ms, spring). `deps` is what changes the order.
 */
export function useFlip<T extends HTMLElement>(deps: unknown[]) {
  const ref = useRef<T>(null);
  const last = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const items = Array.from(el.querySelectorAll<HTMLElement>(':scope > [data-flip-key]'));
    // positions within the list (offsetTop), so a scroll between two re-rankings does not count as movement
    const measure = () => new Map(items.map((n) => [n.dataset.flipKey!, n.offsetTop]));
    if (last.current.size === 0) {
      // first render: nothing to animate from; measure after the frame instead of forcing a layout during the commit
      const id = requestAnimationFrame(() => (last.current = measure()));
      return () => cancelAnimationFrame(id);
    }
    const next = measure();
    if (!reducedMotion())
      for (const n of items) {
        const before = last.current.get(n.dataset.flipKey!);
        const after = next.get(n.dataset.flipKey!)!;
        if (before === undefined || Math.abs(before - after) < 1) continue;
        n.getAnimations().forEach((a) => a.id === 'flip' && a.cancel());
        const a = n.animate([{ transform: `translateY(${before - after}px)` }, { transform: 'translateY(0)' }], { duration: 350, easing: SPRING });
        a.id = 'flip';
      }
    last.current = next;
    // positions are re-measured after every render of the deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

/**
 * Counts a number to each new value over 300 ms (ease-out) by writing the text of `animRef` directly (no React render per
 * frame) and toggling the "running" class on `boxRef`. The first value is shown as is; under reduced motion nothing counts.
 */
export function useCountUp(value: number, format: (n: number) => string, duration = 300) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const animRef = useRef<HTMLSpanElement>(null);
  const from = useRef(value);
  const raf = useRef(0);
  useEffect(() => {
    cancelAnimationFrame(raf.current);
    const box = boxRef.current;
    const anim = animRef.current;
    const start = from.current;
    const stop = () => {
      from.current = value;
      box?.classList.remove('running');
    };
    if (!box || !anim || start === value || reducedMotion()) {
      stop();
      return;
    }
    const t0 = performance.now();
    anim.textContent = format(start);
    box.classList.add('running');
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / duration);
      const v = start + (value - start) * (1 - (1 - p) ** 3);
      from.current = v;
      anim.textContent = format(v);
      if (p < 1) raf.current = requestAnimationFrame(step);
      else stop();
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
    // format is a stable module function
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, duration]);
  return { boxRef, animRef };
}
