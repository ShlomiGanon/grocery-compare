import { useColorScheme, type TextStyle } from 'react-native';

/**
 * The design tokens of docs/DESIGN_BRIEF.md (light and dark), so the phone app keeps the web's checked contrast pairs (every text
 * pair >= 4.5:1). Names follow the HIG's semantic colour roles. Components use these, never raw colours.
 */
export const LIGHT = {
  systemBackground: '#F2F2F7',
  secondaryBackground: '#FFFFFF',
  tertiaryFill: '#E5E5EA',
  label: '#000000',
  secondaryLabel: '#5E5E63',
  separator: '#C6C6C8',
  tint: '#0B7A4B',
  onTint: '#FFFFFF',
  tintOnFill: '#096B42',
  segmentSelected: '#FFFFFF',
  segmentEdge: '#5E5E63',
  fieldEdge: '#808086',
  elevatedBackground: '#F2F2F7',
  elevatedSecondary: '#FFFFFF',
  elevatedFill: '#E5E5EA',
  warning: '#A34700',
  destructive: '#C4271C',
  onDestructive: '#FFFFFF',
  club: '#5925DC',
};
export type Colors = typeof LIGHT;
export const DARK: Colors = {
  systemBackground: '#000000',
  secondaryBackground: '#1C1C1E',
  tertiaryFill: '#2C2C2E',
  label: '#FFFFFF',
  secondaryLabel: '#AEAEB2',
  separator: '#38383A',
  tint: '#30C77B',
  onTint: '#000000',
  tintOnFill: '#30C77B',
  segmentSelected: '#636366',
  segmentEdge: '#AEAEB2',
  fieldEdge: '#8E8E93',
  elevatedBackground: '#1C1C1E',
  elevatedSecondary: '#2C2C2E',
  elevatedFill: '#3A3A3C',
  warning: '#FFB340',
  destructive: '#FF6961',
  onDestructive: '#000000',
  club: '#B9A6FF',
};

/** inside a sheet the elevated tokens replace the page ones, so the sheet reads as a layer above the page (DESIGN_BRIEF) */
export function useColors(inSheet = false): Colors {
  const c = useColorScheme() === 'dark' ? DARK : LIGHT;
  return inSheet ? { ...c, systemBackground: c.elevatedBackground, secondaryBackground: c.elevatedSecondary, tertiaryFill: c.elevatedFill } : c;
}

/**
 * HIG text styles at the iOS "Large (default)" Dynamic Type size (DESIGN_BRIEF, Typography). React Native scales them with the
 * system text size (allowFontScaling is on by default), the native Dynamic Type; weights 400–700 only.
 */
export const type = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '700' },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: '600' },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 17, lineHeight: 22, fontWeight: '400' },
  callout: { fontSize: 16, lineHeight: 21, fontWeight: '400' },
  subheadline: { fontSize: 15, lineHeight: 20, fontWeight: '400' },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
} satisfies Record<string, TextStyle>;

/** spacing grid (8, with 4 for fine adjustments), screen margin, row and control minimum (HIG: 44×44 pt default control size) */
export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;
export const MIN_TARGET = 44;
export const RADIUS = { card: 12, pill: 999 } as const;
