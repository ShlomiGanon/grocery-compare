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

/** the stable error code of each error response (docs/ERROR_CODES.md), read from the envelope as it is sent */
const errorCodes = new WeakMap<object, string>();
const ERROR_CODE = /^\{"error":\{"code":"([A-Z0-9_]{1,40})"/;

/**
 * One line per request: `GET /v1/products/search 200 12ms`, with the query string dropped from the path, the duration in ms and,
 * for an error, its stable code (`POST /v1/baskets/compare 400 3ms VALIDATION_ERROR`, field `code`).
 * A free-text `q` parameter is reported as qLen + qHash only.
 */
export function registerRequestLogging(app: FastifyInstance) {
  app.addHook('onSend', async (_req, reply, payload) => {
    if (reply.statusCode >= 400 && typeof payload === 'string') {
      const code = ERROR_CODE.exec(payload)?.[1];
      if (code) errorCodes.set(reply, code);
    }
    return payload;
  });
  app.addHook('onResponse', async (req, reply) => {
    const path = req.url.split('?')[0].replace(/[^\x20-\x7E]/g, '?'); // ASCII only, no query string
    const ms = Math.round(reply.elapsedTime);
    const q = (req.query as { q?: unknown } | undefined)?.q;
    const extra = typeof q === 'string' ? { qLen: [...q].length, qHash: hashText(q) } : {};
    const level = reply.statusCode >= 500 ? 'error' : reply.statusCode >= 400 ? 'warn' : 'info';
    const code = errorCodes.get(reply);
    req.log[level]({ method: req.method, path, status: reply.statusCode, ms, ...(code ? { code } : {}), ...extra }, `${req.method} ${path} ${reply.statusCode} ${ms}ms${code ? ` ${code}` : ''}`);
  });
}
