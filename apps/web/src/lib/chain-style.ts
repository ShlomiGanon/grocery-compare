import { contrastRatio, matchChain, resolveChainColor, type ChainMatch } from '@grocery/shared/chain-match';
import { CHAIN_DATA } from '@grocery/shared/chain-data';
import type { CSSProperties } from 'react';

/** the background a store row sits on, per appearance (--secondary-background) */
const ROW_BG = { light: '#FFFFFF', dark: '#1C1C1E' } as const;
/** row tint strength per appearance (docs/DESIGN_BRIEF.md: 8 % light, 14 % dark) */
const TINT = { light: 0.08, dark: 0.14 } as const;

function mix(a: string, b: string, t: number): string {
  const ch = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return '#' + [1, 3, 5].map((i) => Math.round(ch(a, i) * t + ch(b, i) * (1 - t)).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** the chain name in the brand colour only where it reaches 4.5:1 on the tinted row; otherwise null (= --label) */
export function brandNameColor(color: string | null, mode: 'light' | 'dark'): string | null {
  if (!color || color.startsWith('--')) return null;
  const bg = mix(color, ROW_BG[mode], TINT[mode]);
  return contrastRatio(color, bg) >= 4.5 ? color : null;
}

const cssColor = (c: string) => (c.startsWith('--') ? `var(${c})` : c);

export interface ChainStyle {
  match: ChainMatch;
  /** the chain's display name: the registry name, or the source's chain name for an unknown chain */
  name: string;
  branded: boolean;
  style: CSSProperties | undefined;
}

/** chain identity of a store row: brand colours as CSS variables (--brand, --brand2, --brand-name-light/dark) */
export function chainStyle(store: { chainId: string; chainName: string; name?: string }): ChainStyle {
  const match = matchChain(CHAIN_DATA, { chainId: store.chainId, chainName: store.chainName, storeName: store.name });
  const name = match.id ? match.name_he : store.chainName;
  if (!match.color) return { match, name, branded: false, style: undefined };
  const light = brandNameColor(match.color, 'light');
  const dark = brandNameColor(match.color, 'dark');
  const style = {
    '--brand': cssColor(match.color),
    '--brand2': cssColor(match.color2 ?? match.color),
    ...(light ? { '--brand-name-light': light } : {}),
    ...(dark ? { '--brand-name-dark': dark } : {}),
  } as CSSProperties;
  return { match, name, branded: true, style };
}

export { resolveChainColor };
