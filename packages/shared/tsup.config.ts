import { defineConfig } from 'tsup';

// Compiled output (JS + type declarations) for consumers that cannot take TypeScript sources.
// In this monorepo, dev tooling and Next.js consume ./src directly (see package.json "exports").
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  outDir: 'dist',
  clean: true,
  sourcemap: true,
});
