import { Fragment, type ReactNode } from 'react';
import { ILS, ILS_SIGNED } from '@/lib/format';

/**
 * A price for the eye and the ear (Phase 8): Intl.NumberFormat('he-IL') with the ₪ sign on screen, and the word "שקלים" for a
 * screen reader (a sign is read inconsistently, or not at all, by speech synthesisers). An isolated LTR run, so a sign and the
 * digits never reorder inside a Hebrew sentence.
 */
export function Money({ value, signed = false, className }: { value: number; signed?: boolean; className?: string }) {
  const parts = (signed ? ILS_SIGNED : ILS).formatToParts(value);
  return (
    <span className={className ? `num ${className}` : 'num'}>
      {parts.map((p, i) =>
        p.type === 'currency' ? (
          <Fragment key={i}>
            <span aria-hidden="true">{p.value}</span>
            <span className="sr-only">שקלים</span>
          </Fragment>
        ) : (
          // bidi marks are not needed inside the isolated run
          p.value.replace(/[‎‏]/g, '')
        ),
      )}
    </span>
  );
}

/** "+₪12 מהזול ביותר" from the server: each ₪ amount rendered as <Money> (a sign right before ₪ belongs to the amount) */
const AMOUNT = /(?:(?<=^|\s)([+−-]))?₪(\d+(?:\.\d+)?)/g;
export function Speakable({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(AMOUNT)) {
    out.push(text.slice(at, m.index));
    const sign = m[1] ? (m[1] === '+' ? 1 : -1) : 0;
    out.push(<Money key={m.index} value={(sign || 1) * Number(m[2])} signed={sign !== 0} />);
    at = m.index! + m[0].length;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}
