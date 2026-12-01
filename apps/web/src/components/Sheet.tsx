'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { SPRING } from '@/lib/motion';

/**
 * Bottom sheet (docs/DESIGN_BRIEF.md, Components): a <dialog> opened with showModal(), anchored to the bottom, with a grabber.
 * Closes with Escape (native), a tap on the backdrop, the close button, or a downward drag of the grabber/header. Focus moves into
 * the sheet and returns to the opener (native showModal behaviour); the content scrolls inside the sheet.
 */
export function Sheet({ open, onClose, title, children, testId }: { open: boolean; onClose: () => void; title: string; children: ReactNode; testId?: string }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  // drag down to close: follows the finger, closes past 25 % of the sheet height (or a fast flick), springs back otherwise
  const drag = useRef<{ y0: number; t0: number; dy: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    drag.current = { y0: e.clientY, t0: performance.now(), dy: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    ref.current?.classList.add('dragging');
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current || !ref.current) return;
    drag.current.dy = Math.max(0, e.clientY - drag.current.y0);
    ref.current.style.transform = `translateY(${drag.current.dy}px)`;
  };
  const onPointerUp = () => {
    const d = ref.current;
    const g = drag.current;
    drag.current = null;
    if (!d || !g) return;
    d.classList.remove('dragging');
    const velocity = g.dy / Math.max(1, performance.now() - g.t0);
    if (g.dy > d.offsetHeight * 0.25 || velocity > 0.6) {
      d.style.transform = '';
      onClose();
      return;
    }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduce && g.dy > 0)
      d.animate([{ transform: `translateY(${g.dy}px)` }, { transform: 'translateY(0)' }], { duration: 350, easing: SPRING });
    d.style.transform = '';
  };

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={`${testId ?? 'sheet'}-title`}
      data-testid={testId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // a click on the dialog element itself (not its content) is a click on the backdrop
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="sheet-head">
          <h2 id={`${testId ?? 'sheet'}-title`}>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="סגירה">
            <X className="icon" aria-hidden="true" />
          </button>
        </div>
      </div>
      {/* mounted only while open: a closed sheet costs nothing (no requests, no DOM) */}
      <div className="sheet-body">{open && children}</div>
    </dialog>
  );
}
