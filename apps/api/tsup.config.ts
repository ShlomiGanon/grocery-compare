import { defineConfig } from 'tsup';

// Production bundle: plain ESM JavaScript, no TypeScript runtime. The shared workspace package is
// compiled INTO the bundle; every other dependency stays external and is installed in the image.
export default defineConfig({
  entry: ['src/main.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: ['@grocery/shared'],
});
