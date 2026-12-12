// what the integration test uses from Vite's import.meta (vitest runs the tests through Vite)
interface ImportMeta {
  glob(patterns: string | string[], options: { query?: string; import?: string; eager: true }): Record<string, unknown>;
}
