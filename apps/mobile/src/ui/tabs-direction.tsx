import type { ReactNode } from 'react';

/** the tabs' direction outside the browser: the native tab bar follows the app's RTL setting by itself (see tabs-direction.web.tsx) */
export function TabsDirection({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
