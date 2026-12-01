import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { AppStateProvider } from '@/lib/state';
import { AppShell } from '@/components/AppBar';
import './globals.css';

export const metadata: Metadata = {
  title: 'השוואת סל קניות',
  description: 'איפה הכי משתלם לקנות את הסל שלכם — לפי מחיר, מבצעים, מועדונים ומרחק',
};
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f2f2f7' },
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="he" dir="rtl">
      <body>
        <AppStateProvider>
          <AppShell>{children}</AppShell>
        </AppStateProvider>
      </body>
    </html>
  );
}
