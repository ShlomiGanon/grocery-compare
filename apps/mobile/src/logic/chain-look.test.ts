import { describe, expect, it } from 'vitest';
import { contrastRatio } from '@grocery/shared/chain-match';
import { chainLook, mix } from './chain-look';

const SHUFERSAL = { chainId: '7290027600007', chainName: 'שופרסל', name: 'דיזנגוף' };
const RAMI_LEVY = { chainId: '7290058140886', chainName: 'רמי לוי', name: 'תלפיות' };

describe('chainLook', () => {
  it('gives a known chain its two bands, the 8 % / 14 % tint and its Hebrew name', () => {
    const light = chainLook(SHUFERSAL, 'light');
    expect(light).toMatchObject({ name: 'שופרסל', branded: true, stripe: ['#D31242', '#307AFF'] });
    expect(light.background).toBe(mix('#D31242', '#FFFFFF', 0.08));
    expect(chainLook(SHUFERSAL, 'dark').background).toBe(mix('#D31242', '#1C1C1E', 0.14));
  });

  it('colours the name only where it reaches 4.5:1 on the tinted card', () => {
    for (const mode of ['light', 'dark'] as const) {
      for (const store of [SHUFERSAL, RAMI_LEVY]) {
        const l = chainLook(store, mode);
        if (l.nameColor) expect(contrastRatio(l.nameColor, l.background!)).toBeGreaterThanOrEqual(4.5);
      }
    }
    // Shufersal's red is dark enough on a near-white card, and too dark on the dark card
    expect(chainLook(SHUFERSAL, 'light').nameColor).toBe('#D31242');
    expect(chainLook(SHUFERSAL, 'dark').nameColor).toBeNull();
  });

  it('resolves a token colour per appearance', () => {
    const l = chainLook({ chainId: '7290058173198', chainName: 'זול ובגדול' }, 'dark');
    expect(l.stripe).toEqual(['#AEAEB2', '#AEAEB2']);
  });

  it('keeps the generic look for a chain with no colour or an unknown chain', () => {
    expect(chainLook({ chainId: '7290058108879', chainName: 'קינג סטור' }, 'light')).toEqual({ name: 'קינג סטור', branded: false, stripe: null, background: null, nameColor: null });
    expect(chainLook({ chainId: 'nope', chainName: 'רשת חדשה' }, 'light')).toMatchObject({ name: 'רשת חדשה', branded: false });
  });

  it('mixes like the web', () => {
    expect(mix('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(mix('#D31242', '#FFFFFF', 0)).toBe('#FFFFFF');
  });
});
