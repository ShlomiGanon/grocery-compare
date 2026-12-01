import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';

/**
 * Console/log policy: English only, and no Hebrew data. Log ids (productId=prd_x), never names;
 * log free-text queries only as length + short hash.
 */
export const HEBREW = /[֐-׿]/;

export const hashText = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 8);

const hasPretty = () => {
  try {
    createRequire(import.meta.url).resolve('pino-pretty');
    return true;
  } catch {
    return false; // production image installs only runtime deps: JSON logs
  }
};

/** Fastify logger options: JSON in production (and in tests), one-line human-readable output in development. */
export function loggerOptions(opts: { nodeEnv: string; level: string; stream?: Writable }) {
  if (opts.stream) return { level: opts.level, stream: opts.stream };
  if (opts.nodeEnv === 'test') return false as const;
  if (opts.nodeEnv === 'production' || !hasPretty()) return { level: opts.level };
  return {
    level: opts.level,
    transport: {
      target: 'pino-pretty',
      options: {
        colorize: Boolean(process.stdout.isTTY),
        translateTime: 'SYS:HH:MM:ss.l',
        ignore: 'pid,hostname,method,path,status,ms',
        singleLine: true,
      },
    },
  };
}

/**
 * One line per request: `GET /v1/products/search 200 12ms`, with the query string dropped from the path.
 * A free-text `q` parameter is reported as qLen + qHash only.
 */
export function registerRequestLogging(app: FastifyInstance) {
  app.addHook('onResponse', async (req, reply) => {
    const path = req.url.split('?')[0].replace(/[^\x20-\x7E]/g, '?'); // ASCII only, no query string
    const ms = Math.round(reply.elapsedTime);
    const q = (req.query as { q?: unknown } | undefined)?.q;
    const extra = typeof q === 'string' ? { qLen: [...q].length, qHash: hashText(q) } : {};
    const level = reply.statusCode >= 500 ? 'error' : reply.statusCode >= 400 ? 'warn' : 'info';
    req.log[level]({ method: req.method, path, status: reply.statusCode, ms, ...extra }, `${req.method} ${path} ${reply.statusCode} ${ms}ms`);
  });
}
