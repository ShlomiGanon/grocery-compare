'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MapPin, ShoppingCart } from 'lucide-react';
import { placeName, useAppState } from '@/lib/state';
import { Sheet } from '@/components/Sheet';
import { LocationSettings } from '@/components/Settings';

/**
 * Navigation bar with a large title (docs/DESIGN_BRIEF.md, Components): each page renders its title as an <h1> in the large-title
 * style under the bar (<LargeTitle>); when that title scrolls away, the bar shows it inline and gets its background and hairline.
 * On the home page (the results) the bar also carries the location: the area name and radius, with a one-tap "change" that opens
 * the location sheet.
 */
const TitleCtx = createContext<(t: { text: string; hidden: boolean }) => void>(() => {});

const LINKS = [
  { href: '/', label: 'השוואה' },
  { href: '/basket', label: 'סל' },
  { href: '/location', label: 'העדפות' },
  { href: '/account', label: 'חשבון' },
];

/** where the results are compared from, with a one-tap change (opens the location sheet) */
function LocationBar({ onChange }: { onChange: () => void }) {
  const { location, radiusKm } = useAppState();
  if (!location) return null;
  return (
    <div className="location-bar" data-testid="location-bar">
      <MapPin className="icon" aria-hidden="true" />
      <span className="grow location-name">
        <span data-testid="area-name">{placeName(location)}</span>
        <span className="muted"> · <span className="num">{radiusKm}</span> ק״מ</span>
      </span>
      <button type="button" className="small" onClick={onChange} data-testid="open-location-sheet" aria-haspopup="dialog" aria-label={`שינוי מיקום (${placeName(location)})`}>
        שינוי
      </button>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [title, setTitle] = useState({ text: '', hidden: false });
  const [locationSheet, setLocationSheet] = useState(false);
  const path = usePathname();
  const home = path === '/';
  const current = (href: string) => (href === '/' ? home || path.startsWith('/store') : path.startsWith(href));
  return (
    <TitleCtx.Provider value={setTitle}>
      <a href="#main" className="skip-link">דילוג לתוכן</a>
      <header className={`topbar${title.hidden ? ' scrolled' : ''}`}>
        <div className="topbar-row">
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
        </div>
        {home && <LocationBar onChange={() => setLocationSheet(true)} />}
      </header>
      <main id="main" className="container">{children}</main>
      <Sheet open={locationSheet} onClose={() => setLocationSheet(false)} title="מיקום וטווח" testId="location-sheet">
        <LocationSettings onChosen={() => setLocationSheet(false)} />
      </Sheet>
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
    // the bar is taller on the home page (location row): the title counts as hidden once it is under the bar's real height
    const bar = (document.querySelector('.topbar') as HTMLElement | null)?.offsetHeight ?? 52;
    const io = new IntersectionObserver(([e]) => set({ text, hidden: !e!.isIntersecting }), { rootMargin: `-${bar}px 0px 0px 0px` });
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
