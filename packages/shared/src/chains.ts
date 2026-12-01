import { z } from 'zod';

/** #RRGGBB, or the name of a design token from docs/DESIGN_BRIEF.md (e.g. --secondary-label) */
export const ChainColorSchema = z.string().regex(/^(#[0-9A-F]{6}|--[a-z][a-z0-9-]*)$/);

/** light / dark values of the design tokens a chain colour may name (docs/DESIGN_BRIEF.md, Colour) */
export const CHAIN_COLOR_TOKENS: Record<string, { light: string; dark: string }> = {
  '--secondary-label': { light: '#5E5E63', dark: '#AEAEB2' },
  '--secondary-background': { light: '#FFFFFF', dark: '#1C1C1E' },
  '--label': { light: '#000000', dark: '#FFFFFF' },
};

/** a chain colour as #RRGGBB in the given appearance (tokens resolved; hex values are the same in both) */
export function resolveChainColor(c: string, mode: 'light' | 'dark'): string {
  if (!c.startsWith('--')) return c;
  const t = CHAIN_COLOR_TOKENS[c];
  if (!t) throw new Error(`unknown colour token ${c}`);
  return t[mode];
}

/** One chain of data/chains.json (keyed by the chain id in grocery.db) */
export const ChainEntrySchema = z.object({
  name_he: z.string().min(1),
  name_en: z.string().min(1),
  /** names matchChain() falls back to when the chain id is unknown; whole-word match */
  aliases: z.array(z.string().min(1)),
  major: z.boolean(),
  /** primary brand colour and the text/icon colour on it; null = generic styling; "--token" = a design token (neutral chain) */
  color: ChainColorSchema.nullable(),
  color_on: ChainColorSchema.nullable(),
  /** the chain's second official colour and the colour on it; equal to color for a single-colour chain */
  color2: ChainColorSchema.nullable(),
  color2_on: ChainColorSchema.nullable(),
  /** path under apps/web/public/logos/ once the logo is approved; null = generic icon */
  logo: z.string().nullable(),
  /** a chain of the demo data source */
  demo: z.boolean().optional(),
  /** the real chain whose brand fields a demo chain mirrors */
  same_as: z.string().optional(),
});
export type ChainEntry = z.infer<typeof ChainEntrySchema>;

export const ChainRegistrySchema = z.object({
  description: z.string().optional(),
  updated: z.string().optional(),
  chains: z.record(z.string(), ChainEntrySchema),
});
export type ChainRegistry = z.infer<typeof ChainRegistrySchema>;

export interface ChainMatch {
  /** registry key of the matched chain; null = generic */
  id: string | null;
  via: 'id' | 'alias' | 'generic';
  name_he: string;
  name_en: string | null;
  major: boolean;
  color: string | null;
  color_on: string | null;
  color2: string | null;
  color2_on: string | null;
  logo: string | null;
}

/** lower-case, NFKC, Hebrew geresh/gershayim and punctuation to spaces, single spaces */
export function normalizeChainText(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const aliasCache = new WeakMap<ChainRegistry, Array<{ id: string; alias: string }>>();

/** aliases of every chain, normalized, longest first (so "מעיין אלפיים" wins over a shorter alias) */
function aliasIndex(registry: ChainRegistry) {
  let idx = aliasCache.get(registry);
  if (!idx) {
    idx = Object.entries(registry.chains)
      .flatMap(([id, c]) => c.aliases.map((a) => ({ id, alias: normalizeChainText(a) })))
      .filter((a) => a.alias.length > 0)
      .sort((a, b) => b.alias.length - a.alias.length);
    aliasCache.set(registry, idx);
  }
  return idx;
}

function fromEntry(id: string, c: ChainEntry, via: 'id' | 'alias'): ChainMatch {
  return { id, via, name_he: c.name_he, name_en: c.name_en, major: c.major, color: c.color, color_on: c.color_on, color2: c.color2, color2_on: c.color2_on, logo: c.logo };
}

/**
 * Resolves a chain for display: by chain id first; else by an alias found as whole words in the given names (chain name, then
 * store name); else generic (no colour, no logo, the given chain name or store name as the label).
 */
export function matchChain(
  registry: ChainRegistry,
  input: { chainId?: string | null; chainName?: string | null; storeName?: string | null },
): ChainMatch {
  const byId = input.chainId != null ? registry.chains[input.chainId] : undefined;
  if (input.chainId != null && byId) return fromEntry(input.chainId, byId, 'id');

  for (const text of [input.chainName, input.storeName]) {
    if (!text) continue;
    const hay = ` ${normalizeChainText(text)} `;
    const hit = aliasIndex(registry).find((a) => hay.includes(` ${a.alias} `));
    if (hit) return fromEntry(hit.id, registry.chains[hit.id]!, 'alias');
  }

  return {
    id: null,
    via: 'generic',
    name_he: (input.chainName ?? input.storeName ?? '').trim(),
    name_en: null,
    major: false,
    color: null,
    color_on: null,
    color2: null,
    color2_on: null,
    logo: null,
  };
}

/** WCAG 2 contrast ratio of two #RRGGBB colours */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
