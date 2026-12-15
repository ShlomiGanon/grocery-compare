import { describe, expect, it, vi } from 'vitest';
import { contrastRatio } from '@grocery/shared/chain-match';

// theme.ts reads the appearance through react-native; the palettes themselves are plain data
vi.mock('react-native', () => ({ useColorScheme: () => 'light' }));
const { DARK, LIGHT } = await import('./theme');

describe('theme contrast (DESIGN_BRIEF: every text pair >= 4.5:1)', () => {
  it.each([
    ['light', LIGHT],
    ['dark', DARK],
  ] as const)('%s: the swipe action word on the destructive colour, and the pin numbers', (_mode, c) => {
    expect(contrastRatio(c.onDestructive, c.destructive)).toBeGreaterThanOrEqual(4.5);
    // full-basket pins: the rank on the tint; partial pins: the rank in secondaryLabel on the card colour
    expect(contrastRatio(c.onTint, c.tint)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.secondaryLabel, c.secondaryBackground)).toBeGreaterThanOrEqual(4.5);
  });
});
