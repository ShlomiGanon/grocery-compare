'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ShoppingCart } from 'lucide-react';

/**
 * Navigation bar with a large title (docs/DESIGN_BRIEF.md, Components): each page renders its title as an <h1> in the large-title
 * style under the bar (<LargeTitle>); when that title scrolls away, the bar shows it inline and gets its background and hairline.
 */
const TitleCtx = createContext<(t: { text: string; hidden: boolean }) => void>(() => {});

const LINKS = [
  { href: '/', label: 'סל' },
  { href: '/location', label: 'מיקום' },
  { href: '/results', label: 'תוצאות' },
  { href: '/account', label: 'חשבון' },
];

export function AppShell({ children }: { children: ReactNode }) {
  const [title, setTitle] = useState({ text: '', hidden: false });
  const path = usePathname();
  const current = (href: string) => (href === '/' ? path === '/' : path.startsWith(href) || (href === '/results' && path.startsWith('/store')));
  return (
    <TitleCtx.Provider value={setTitle}>
      <a href="#main" className="skip-link">דילוג לתוכן</a>
      <header className={`topbar${title.hidden ? ' scrolled' : ''}`}>
        <Link href="/" className="brand" aria-label="השוואת סל — דף הבית">
          <ShoppingCart className="icon" style={{ width: 24, height: 24 }} aria-hidden="true" />
        </Link>
        <div className="bar-title" aria-hidden="true">{title.text}</div>
        <nav aria-label="ניווט ראשי">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} aria-current={current(l.href) ? 'page' : undefined}>
              {l.label}
            </Link>
          ))}
        </nav>
      </header>
      <main id="main" className="container">{children}</main>
    </TitleCtx.Provider>
  );
}

/** the page's <h1> in the large-title style; the bar shows it inline once it has scrolled under the bar */
export function LargeTitle({ children, text }: { children: ReactNode; text: string }) {
  const set = useContext(TitleCtx);
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    set({ text, hidden: false });
    const io = new IntersectionObserver(([e]) => set({ text, hidden: !e!.isIntersecting }), { rootMargin: '-52px 0px 0px 0px' });
    io.observe(el);
    return () => {
      io.disconnect();
      set({ text: '', hidden: false });
    };
  }, [set, text]);
  return (
    <h1 ref={ref} className="large-title">
      {children}
    </h1>
  );
}
