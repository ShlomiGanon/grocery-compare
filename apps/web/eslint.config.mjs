// Lint for the web app (Phase 8): accessibility rules (eslint-plugin-jsx-a11y, strict preset) and the hooks rules, on TypeScript.
// Run: pnpm --filter @grocery/web lint (also in CI).
import tseslint from 'typescript-eslint';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  { ignores: ['.next/**', 'node_modules/**', 'next-env.d.ts'] },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { 'jsx-a11y': jsxA11y, 'react-hooks': reactHooks },
    rules: {
      ...jsxA11y.flatConfigs.strict.rules,
      ...reactHooks.configs.recommended.rules,
    },
    settings: {
      // Next's <Link> renders an <a>: check it as one
      'jsx-a11y': { components: { Link: 'a' } },
    },
  },
);
