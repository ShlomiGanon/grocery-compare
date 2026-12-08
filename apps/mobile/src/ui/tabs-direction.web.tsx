import type { ReactNode } from 'react';

// `require`, not `import`: expo-router's web tabs (Radix Tabs) load @radix-ui/react-direction's CommonJS build, and an `import` here
// would load its ES build, a second copy with its own context that the tabs never read.
declare const require: (id: string) => unknown;
const { DirectionProvider } = require('@radix-ui/react-direction') as typeof import('@radix-ui/react-direction');

/**
 * In a browser expo-router draws the tabs with Radix Tabs, which set their own direction, left to right unless a Radix direction
 * provider says otherwise; that would make the tab bar and every screen in it left to right inside the right-to-left page.
 */
export function TabsDirection({ children }: { children: ReactNode }) {
  return <DirectionProvider dir="rtl">{children}</DirectionProvider>;
}
