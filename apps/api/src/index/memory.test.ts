import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Memory of a synthetic 300-store area against the estimate of docs/PHASE11_LAYER2_DESIGN.md section 6 (~50 MB worst case, of which
 * about 15 MB is promotions the segments do not hold yet). Built in a child process, alone: run with LAYER2_MEMORY=1 as the only
 * heavy process. Measured 2026-12-08 on a development machine: 33.2 MB (segments 28.9, snapshot 4.2), build 211 ms, coverage of a
 * 50-item basket 5.7 µs.
 */
describe.skipIf(process.env.LAYER2_MEMORY !== '1')('area snapshot memory (Layer 2, sections 6 and 8)', () => {
  it('a 300-store area of 7,700-product files stores stays under the 50 MB estimate', () => {
    const script = fileURLToPath(new URL('../../scripts/measure-snapshot-memory.ts', import.meta.url));
    const out = execFileSync(process.execPath, ['--expose-gc', '--import', 'tsx', script], { encoding: 'utf8', cwd: fileURLToPath(new URL('../..', import.meta.url)) });
    const m = JSON.parse(out.trim().split('\n').at(-1)!);
    expect(m).toMatchObject({ stores: 300, universe: 60000, gcExposed: true });
    expect(m.totalMB).toBeLessThan(50);
    expect(m.coverage50ItemsUs).toBeLessThan(1000);
  });
});
