import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { AppStateProvider } from '@/lib/state';
import './globals.css';

export const metadata: Metadata = {
  title: 'השוואת סל קניות',
  description: 'איפה הכי משתלם לקנות את הסל שלכם — לפי מחיר, מבצעים, מועדונים ומרחק',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="he" dir="rtl">
      <body>
        <AppStateProvider>
          <header className="topbar">
            <Link href="/" className="brand">
              🛒 השוואת סל
            </Link>
            <nav>
              <Link href="/">סל</Link>
              <Link href="/location">מיקום</Link>
              <Link href="/results">תוצאות</Link>
              <Link href="/account">חשבון</Link>
            </nav>
          </header>
          <main className="container">{children}</main>
        </AppStateProvider>
      </body>
    </html>
  );
}
