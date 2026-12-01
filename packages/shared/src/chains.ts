import { z } from 'zod';
import type { ChainEntry, ChainRegistry } from './chain-match';

export * from './chain-match';

/** #RRGGBB, or the name of a design token from docs/DESIGN_BRIEF.md (e.g. --secondary-label) */
export const ChainColorSchema = z.string().regex(/^(#[0-9A-F]{6}|--[a-z][a-z0-9-]*)$/);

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

export const ChainRegistrySchema = z.object({
  description: z.string().optional(),
  updated: z.string().optional(),
  chains: z.record(z.string(), ChainEntrySchema),
});


// the schemas and the dependency-free interfaces describe the same shape
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const _entry: Same<z.infer<typeof ChainEntrySchema>, ChainEntry> = true;
const _registry: Same<z.infer<typeof ChainRegistrySchema>, ChainRegistry> = true;
void _entry;
void _registry;
