'use client';

import { useRef } from 'react';

/**
 * Segmented control (docs/DESIGN_BRIEF.md, Components): a radio group. One tab stop (the selected segment); the arrow keys move
 * the selection, in reading order (RTL: ← is the next segment), Home/End to the ends. The selected segment is marked by more than
 * its fill: a 3:1 edge and a heavier weight (never colour alone).
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  labelledBy,
  testId,
}: {
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
  label?: string;
  labelledBy?: string;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (to: number) => {
    const i = (to + options.length) % options.length;
    onChange(options[i]!.id);
    ref.current?.querySelectorAll<HTMLButtonElement>('[role=radio]')[i]?.focus();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = options.findIndex((o) => o.id === value);
    const rtl = getComputedStyle(e.currentTarget as Element).direction === 'rtl';
    const next = { ArrowDown: 1, ArrowUp: -1, ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }[e.key];
    if (next !== undefined) move(i + next);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(options.length - 1);
    else return;
    e.preventDefault();
  };
  return (
    <div ref={ref} className="segmented" role="radiogroup" aria-label={label} aria-labelledby={labelledBy} data-testid={testId}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} tabIndex={value === o.id ? 0 : -1} onClick={() => onChange(o.id)} onKeyDown={onKeyDown} data-mode={o.id}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
