import { readFileSync } from 'node:fs';

/**
 * NEXT_PUBLIC_API_URL: from the environment (run.bat, the e2e config and Docker builds set it), otherwise from the root .env, so a
 * plain `pnpm dev:web` / `pnpm build` follows the same file as the API. Next.js itself only reads .env files in apps/web.
 */
function rootEnv(name) {
  try {
    const text = readFileSync(new URL('../../.env', import.meta.url), 'utf8');
    const m = new RegExp(`^\\s*${name}\\s*=\\s*(.*?)\\s*$`, 'm').exec(text);
    return m ? m[1].replace(/^(['"])(.*)\1$/, '$2') || undefined : undefined;
  } catch {
    return undefined; // no root .env: the app's default (http://localhost:4000)
  }
}
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? rootEnv('NEXT_PUBLIC_API_URL');

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@grocery/shared', '@grocery/client'],
  reactStrictMode: true,
  ...(apiUrl ? { env: { NEXT_PUBLIC_API_URL: apiUrl } } : {}),
};
export default nextConfig;
