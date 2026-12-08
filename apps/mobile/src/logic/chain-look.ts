import { contrastRatio, matchChain, resolveChainColor } from '@grocery/shared/chain-match';
import { CHAIN_DATA } from '@grocery/shared/chain-data';

export type Appearance = 'light' | 'dark';

/** the card a store sits on, per appearance (theme.ts secondaryBackground; the web's --secondary-background) */
const CARD_BG: Record<Appearance, string> = { light: '#FFFFFF', dark: '#1C1C1E' };
/** brand tint of the card per appearance (docs/DESIGN_BRIEF.md: 8 % light, 14 % dark), the same as the web's store rows */
const TINT: Record<Appearance, number> = { light: 0.08, dark: 0.14 };
/** WCAG AA for text up to 17 pt (HIG accessibility), the bar a brand colour must clear before it colours the chain's name */
const TEXT_CONTRAST = 4.5;

/** a over b with weight t (#RRGGBB) */
export function mix(a: string, b: string, t: number): string {
  const ch = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return (
    '#' +
    [1, 3, 5]
      .map((i) => Math.round(ch(a, i) * t + ch(b, i) * (1 - t)).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export interface ChainLook {
  /** the chain's display name: the registry's Hebrew name, or the source's chain name for an unknown chain */
  name: string;
  /** false: an unknown or unbranded chain, drawn with the generic look (no stripe, no tint) */
  branded: boolean;
  /** the two bands of the leading-edge stripe (equal for a single-colour chain); null when not branded */
  stripe: [string, string] | null;
  /** the card's background: the brand colour mixed into the card at the appearance's tint; null = the card's own colour */
  background: string | null;
  /** the chain name in the brand colour only where it reaches 4.5:1 on the tinted card; null = the label colour */
  nameColor: string | null;
}

/**
 * The chain identity of a store card on the phone, with the web's rules (apps/web/src/lib/chain-style.ts): a two-band stripe on the
 * leading edge, an 8 % / 14 % tint, the name in the brand colour only where it passes 4.5:1. Colour never carries meaning alone: the
 * chain's name is always written on the card (HIG Color), and no logo is used (docs/BRAND_ASSETS.md, owner only).
 */
export function chainLook(store: { chainId: string; chainName: string; name?: string }, mode: Appearance): ChainLook {
  const match = matchChain(CHAIN_DATA, { chainId: store.chainId, chainName: store.chainName, storeName: store.name });
  const name = match.id ? match.name_he : store.chainName;
  if (!match.color) return { name, branded: false, stripe: null, background: null, nameColor: null };
  const color = resolveChainColor(match.color, mode);
  const color2 = resolveChainColor(match.color2 ?? match.color, mode);
  const background = mix(color, CARD_BG[mode], TINT[mode]);
  const nameColor = contrastRatio(color, background) >= TEXT_CONTRAST ? color : null;
  return { name, branded: true, stripe: [color, color2], background, nameColor };
}
