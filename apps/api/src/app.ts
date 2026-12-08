import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import type { Writable } from 'node:stream';
import { promisify } from 'node:util';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { LogController, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import { loggerOptions, registerRequestLogging } from './logging';
import {
  AuthTokenResponseSchema,
  ClubsResponseSchema,
  CompareRequestSchema,
  CompareResponseSchema,
  CredentialsSchema,
  ErrorResponseSchema,
  GeocodeQuerySchema,
  GeocodeResponseSchema,
  ProductSearchQuerySchema,
  ProductSearchResponseSchema,
  SavedBasketInputSchema,
  SavedBasketSchema,
  SavedBasketsResponseSchema,
  StoresNearQuerySchema,
  StoresNearResponseSchema,
  UserPreferencesSchema,
  SettingsResponseSchema,
  MeResponseSchema,
  AreaPrepareRequestSchema,
  AreaPrepareResponseSchema,
  SampleBasketResponseSchema,
  type SampleBasketResponse,
  API_ERROR_CODES,
  type ApiErrorCode,
} from '@grocery/shared';
import type { PriceDataService } from './cache/price-data';
import { CompareService, ProviderUnavailableError } from './compare/service';
import { PriceIlError } from './providers/priceil/client';
import { isBasketProvider } from './providers/price-provider';
import { validateCompareResponse } from '@grocery/shared';
import type { Env } from './config/env';
import { borrowedRatioProblem, publicSettings } from './config/settings';
import type { Geocoder } from './geocode/geocoder';
import { EmailTakenError, type AccountRepository } from './repos/accounts';
import type { DistanceProvider, StoreRepository } from './repos/stores';
import type { PriceFetcher } from './prices/fetcher';
import type { PriceCacheRepository } from './prices/price-cache';
import { ClubCatalog, type ClubRegistryFile } from './clubs/catalog';
import { TransparencyHealthSchema, type TransparencyHealth } from './transparency/status';
import type { FilePriceSource } from './prices/files/compare-source';
import type { AreaSnapshots } from './compare/snapshots';
import type { PackSizeRepository } from './prices/pack-sizes';
import { PriceFilesHealthSchema, priceFilesTrouble, type PriceFilesHealth } from './prices/files/status';
import type { PromotionSource } from './compare/service';

/**
 * A new user's starter basket (GET /v1/baskets/sample). Staple products by barcode come first (the popular baskets' list: chosen by
 * hand, so never a "bread box" for "bread"); when the source knows fewer than SAMPLE_MIN of them (demo data has its own barcodes),
 * the first match of each of these searches fills the basket.
 */
export const SAMPLE_BASKET_QUERIES = ['חלב', 'לחם', 'ביצים', 'עגבניות'];
const SAMPLE_MIN = 3;
const SAMPLE_MAX = 5;
/** the area name comes from stores at most this far away */
const AREA_NAME_MAX_KM = 15;

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(pw, salt, 32)).toString('hex')}`;
}
async function verifyPassword(pw: string, stored: string | null) {
  if (!stored) return false;
  const [s, h] = stored.split(':');
  const got = await scrypt(pw, Buffer.from(s, 'hex'), 32);
  const want = Buffer.from(h, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

export interface AppDeps {
  env: Env;
  data: PriceDataService;
  stores: StoreRepository;
  distance: DistanceProvider;
  accounts: AccountRepository;
  geocoder: Geocoder;
  /** store sync state and priority hook (basket sources that locate stores in the background) */
  storeSync?: { status(): { ready: boolean; storeCount: number; geocoding: { done: number; total: number } | null }; prioritize(ids: string[]): void };
  /** price cache + fetcher: required with a basket price source (PriceIL) */
  prices?: { cache: PriceCacheRepository; fetcher: PriceFetcher };
  /** data/clubs.json (real source): which chains the source supplies club prices for */
  clubRegistry?: ClubRegistryFile;
  /** background refresh state for /v1/status */
  refresher?: { status(): Promise<Record<string, unknown>>; prewarm?(area: { lat: number; lng: number; radiusKm: number; productIds: string[] }): Promise<number> };
  /** a new user's starter basket (GET /v1/baskets/sample): staple barcodes first (data/popular-baskets.json), searches as a fallback */
  sampleBasket?: { barcodes: string[]; queries?: string[] };
  /** the price source's rate limiter and request queue (PriceIL), for GET /v1/health */
  priceSource?: { health(): PriceSourceHealth };
  /** the daily promotions ingest from the chains' transparency files (Phase 10), for GET /v1/health and /v1/status */
  transparency?: { status(now: Date): Promise<TransparencyHealth> };
  /** chain promotions for comparisons and the clubs those chains offer (Phase 10) */
  promotions?: PromotionSource;
  /**
   * the chains' price files (Phase 11 Layer 1): `status` for GET /v1/health and /v1/status (shadow and on); `compare` prices stores
   * served from files in comparisons (only with PRICE_FILES_MODE=on)
   */
  priceFiles?: { status(): PriceFilesHealth; compare?: FilePriceSource };
  /** pack sizes known locally (Phase 11 Layer 3): basket price sources */
  packSizes?: PackSizeRepository;
  /** the fast path's area snapshots (Phase 11 Layer 3); without them the fast path reads the database every time */
  snapshots?: AreaSnapshots;
  /** prepare the most compared areas' snapshots after start (main only) */
  warmUpSnapshots?: boolean;
  /** the FAST_ENGINE=shadow sample's draw (tests); default Math.random */
  random?: () => number;
  now?: () => Date;
  /** capture log output (tests) */
  logStream?: Writable;
}

/** the price source's request limiter as /v1/health reports it: counts and times only */
export const PriceSourceHealthSchema = z.object({
  limit: z.number().describe('requests allowed per window (client side; the free PriceIL plan allows 20, the client uses 18)'),
  windowSeconds: z.number(),
  available: z.number().describe('requests still free in the current window'),
  blockedForSeconds: z.number().describe('the source answered 429: nothing is sent for this long (0 = not blocked)'),
  waiting: z.number().describe('requests waiting for a token or a connection slot'),
  inFlight: z.number(),
  maxInFlight: z.number(),
  keyed: z.boolean().describe('an API key is configured (the key itself is never shown)'),
});
export type PriceSourceHealth = z.infer<typeof PriceSourceHealthSchema>;
/** the fast compare path (Phase 11 Layer 3, design section 7): counts, sizes and times only, never a location or an error text */
export const FastEngineHealthSchema = z.object({
  engine: z.enum(['off', 'shadow', 'on']).describe('FAST_ENGINE'),
  chains: z.union([z.literal('all'), z.array(z.string())]).describe('FAST_ENGINE_CHAINS: the chain ids the fast path serves'),
  areas: z.number(),
  stores: z.number(),
  memoryMb: z.number().describe('estimated size of the rows held'),
  capMb: z.number(),
  paused: z.boolean().describe('heap above 80 % of its limit: nothing new is kept (comparisons still answer)'),
  pausedSeconds: z.number(),
  oldestAgeSeconds: z.number().nullable(),
  hitRate: z.number().nullable().describe('comparisons answered without a database read, of all since start'),
  fastAnswers: z.number(),
  fallbacks: z.number().describe('fast answers dropped for the classic path (deadline or error), since start'),
  lastFallback: z.enum(['deadline', 'error']).nullable(),
  shadowRate: z.number(),
  shadowDifferences: z.number().describe('FAST_ENGINE=shadow: sampled comparisons whose fast answer differed (any blocks moving to on)'),
  shadow: z.object({ sampled: z.number(), same: z.number(), differences: z.number(), skipped: z.number(), errors: z.number(), lastDifferenceAt: z.string().nullable() }),
});
/** snapshots paused for longer than this turn health degraded (design section 7) */
const SNAPSHOT_PAUSE_DEGRADED_SECONDS = 600;

export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded', 'error']).describe('error (HTTP 503): the database does not answer; degraded: up, but store data is still loading or the price source is blocking us'),
  provider: z.string(),
  uptimeSeconds: z.number(),
  database: z.object({ ok: z.boolean(), latencyMs: z.number() }),
  stores: z.object({ ready: z.boolean(), count: z.number() }),
  priceSource: PriceSourceHealthSchema.nullable().describe('null with demo data (no external price source)'),
  queue: z.object({ depth: z.number().describe('fetch jobs queued or running'), byStatus: z.record(z.number()) }).nullable(),
  cache: z
    .object({ rows: z.number(), stale: z.number().describe('prices older than PRICE_CACHE_TTL_HOURS (still served, refreshed in the background)'), staleAfterHours: z.number(), oldest: z.string().nullable(), newest: z.string().nullable() })
    .nullable(),
  lastRefresh: z.object({ at: z.string(), jobs: z.number() }).nullable().describe('the last plan of the background refresh (null: not run yet, or refresh off)'),
  promotions: TransparencyHealthSchema.nullable().describe("promotions from the chains' transparency files (null: demo data, or TRANSPARENCY_ENABLED=false)"),
  prices: PriceFilesHealthSchema.nullable().describe("regular prices from the chains' price files (null: PRICE_FILES_MODE=off, demo data, or TRANSPARENCY_ENABLED=false)"),
  snapshots: FastEngineHealthSchema.nullable().describe('the fast compare path and its area snapshots (null: FAST_ENGINE=off)'),
});

export async function buildApp(deps: AppDeps) {
  const { env } = deps;
  const app = Fastify({
    logger: loggerOptions({ nodeEnv: env.NODE_ENV, level: env.LOG_LEVEL, stream: deps.logStream }),
    logController: new LogController({ disableRequestLogging: true }), // replaced by the one-line hook below (no query strings / no Hebrew)
    trustProxy: true,
  }).withTypeProvider<ZodTypeProvider>();
  registerRequestLogging(app);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  /* ---- uniform error envelope: every error carries a stable code from API_ERROR_CODES (docs/ERROR_CODES.md) ---- */
  const send = (reply: FastifyReply, code: ApiErrorCode, message: string, details?: unknown) =>
    reply.status(API_ERROR_CODES[code]).send({ error: { code, message, ...(details === undefined ? {} : { details }) } });
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) return send(reply, 'VALIDATION_ERROR', 'Invalid request', err.validation);
    // the price source failed or refused: not a bug of ours, so a 502/503 with its own code instead of INTERNAL
    if (err instanceof ProviderUnavailableError || err instanceof PriceIlError) {
      const rateLimited = err instanceof ProviderUnavailableError ? err.rateLimited : err.status === 429;
      req.log.warn({ err: err.message }, 'price source unavailable');
      return rateLimited ? send(reply, 'PROVIDER_RATE_LIMIT', 'The price source request quota is used up; try again in a minute') : send(reply, 'PROVIDER_UNAVAILABLE', 'The price source is unavailable');
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) {
      req.log.error({ err }, 'unhandled error');
      return send(reply, 'INTERNAL', 'Internal server error');
    }
    if (status === 429) return send(reply, 'RATE_LIMITED', err.message);
    if (status === 401) return send(reply, 'UNAUTHORIZED', err.message);
    if (status === 404) return send(reply, 'NOT_FOUND', err.message);
    return reply.status(status).send({ error: { code: 'BAD_REQUEST' satisfies ApiErrorCode, message: err.message } });
  });
  app.setNotFoundHandler((_req, reply) => send(reply, 'NOT_FOUND', 'Route not found'));

  /* ---- plugins ---- */
  const origins = env.CORS_ORIGINS.split(',').map((s) => s.trim());
  await app.register(cors, {
    origin: origins.includes('*') ? true : origins,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  });
  await app.register(rateLimit, { max: env.RATE_LIMIT_MAX, timeWindow: env.RATE_LIMIT_WINDOW });
  await app.register(jwt, { secret: env.JWT_SECRET, sign: { expiresIn: '90d' } });
  await app.register(swagger, {
    openapi: {
      info: { title: 'Grocery Basket Comparison API', version: '1.0.0', description: 'All pricing, promo, distance and ranking logic runs on the server. Clients only send input and render results.' },
      servers: [{ url: '/' }],
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  const auth = async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Missing or invalid token' } });
    }
  };
  const uid = (req: FastifyRequest) => (req.user as { sub: string }).sub;
  const issue = (u: { id: string; email: string | null; isAnonymous: boolean }) => ({
    token: app.jwt.sign({ sub: u.id }),
    user: { id: u.id, email: u.email, isAnonymous: u.isAnonymous },
  });
  const secured = { security: [{ bearer: [] }] };
  const errs = { 400: ErrorResponseSchema, 401: ErrorResponseSchema };

  // streaming pays off only when prices are fetched live (basket sources); demo data answers at once
  const settings = publicSettings(env, { streaming: isBasketProvider(deps.data.provider) });
  const clubs = new ClubCatalog({ provider: deps.data.provider, stores: deps.stores, registry: deps.clubRegistry, transparency: deps.promotions, log: app.log });
  const compare = new CompareService({
    data: deps.data,
    stores: deps.stores,
    distance: deps.distance,
    config: env,
    now: deps.now,
    log: app.log,
    storeStatus: deps.storeSync ? () => deps.storeSync!.status() : undefined,
    prioritizeStores: deps.storeSync ? (ids) => deps.storeSync!.prioritize(ids) : undefined,
    prices: deps.prices,
    clubs,
    promotions: deps.promotions,
    files: deps.priceFiles?.compare,
    packSizes: deps.packSizes,
    snapshots: deps.snapshots,
    random: deps.random,
  });
  // the most compared areas of the last 7 days, prepared in the background once the server runs (FAST_ENGINE shadow or on)
  if (deps.warmUpSnapshots)
    app.addHook('onReady', async () => {
      setImmediate(() => void compare.warmUp().then((n) => n && app.log.info({ areas: n }, `fast compare path: ${n} area snapshots prepared`)).catch((e) => app.log.warn({ err: e instanceof Error ? e.message : String(e) }, 'area snapshot warm-up failed')));
    });

  /* ---------------------------------- v1 ---------------------------------- */
  await app.register(
    async (v1) => {
      const r = v1.withTypeProvider<ZodTypeProvider>();

      // liveness and the state an operator needs: never a secret, a URL or a path (test/health.test.ts checks the output)
      const startedAt = Date.now();
      r.get(
        '/health',
        {
          schema: {
            tags: ['meta'],
            summary: 'Health: database round trip, store data, price-source rate limit and queue, price-cache freshness, last background refresh. 503 when the database does not answer',
            response: { 200: HealthResponseSchema, 503: HealthResponseSchema },
          },
          config: { rateLimit: false },
        },
        async (_req, reply) => {
          const now = deps.now?.() ?? new Date();
          const t = performance.now();
          let dbOk = true;
          let storeCount = 0;
          try {
            storeCount = await deps.stores.count();
          } catch {
            dbOk = false;
          }
          const database = { ok: dbOk, latencyMs: Math.round((performance.now() - t) * 10) / 10 };
          const sync = deps.storeSync?.status();
          const stores = { ready: sync ? sync.ready : true, count: sync ? sync.storeCount : storeCount };
          const priceSource = deps.priceSource?.health() ?? null;
          let queue: z.infer<typeof HealthResponseSchema>['queue'] = null;
          let cache: z.infer<typeof HealthResponseSchema>['cache'] = null;
          let lastRefresh: z.infer<typeof HealthResponseSchema>['lastRefresh'] = null;
          if (dbOk && deps.prices) {
            try {
              const byStatus = await deps.prices.cache.jobCounts();
              queue = { depth: (byStatus.queued ?? 0) + (byStatus.running ?? 0), byStatus };
              const c = await deps.prices.cache.count();
              const stale = await deps.prices.cache.countOlderThan(new Date(now.getTime() - env.PRICE_CACHE_TTL_HOURS * 3_600_000));
              cache = { rows: c.rows, stale, staleAfterHours: env.PRICE_CACHE_TTL_HOURS, oldest: c.oldest, newest: c.newest };
              const plan = (await deps.refresher?.status())?.lastPlan as { at: string; jobs: number } | null | undefined;
              lastRefresh = plan ?? null;
            } catch {
              dbOk = false;
              database.ok = false;
            }
          }
          let promotions: TransparencyHealth | null = null;
          if (dbOk && deps.transparency) {
            try {
              promotions = await deps.transparency.status(now);
            } catch {
              promotions = null;
            }
          }
          let prices: PriceFilesHealth | null = null;
          if (dbOk && deps.priceFiles) {
            try {
              prices = deps.priceFiles.status();
            } catch {
              prices = null;
            }
          }
          // a chain whose last run failed keeps regular prices: up, but degraded; so is a chain meant to be on files that fell back
          const promoTrouble = !!promotions?.chains.some((c) => c.lastRun && !c.lastRun.ok);
          // snapshots paused for long: degraded (cold snapshots alone never are)
          const snapshots = compare.engineStatus(now.getTime());
          const snapshotTrouble = (snapshots?.pausedSeconds ?? 0) > SNAPSHOT_PAUSE_DEGRADED_SECONDS;
          const status = !dbOk ? 'error' : !stores.ready || (priceSource?.blockedForSeconds ?? 0) > 0 || promoTrouble || priceFilesTrouble(prices) || snapshotTrouble ? 'degraded' : 'ok';
          if (!dbOk) reply.status(503);
          return { status, provider: deps.data.provider.name, uptimeSeconds: Math.round((Date.now() - startedAt) / 1000), database, stores, priceSource, queue, cache, lastRefresh, promotions, prices, snapshots } as const;
        },
      );

      r.get(
        '/status',
        {
          schema: {
            tags: ['meta'],
            summary: 'Store data status: ready flag, store count by location precision, background geocoding progress; price cache and refresh queue',
            response: {
              200: z.object({
                provider: z.string(),
                stores: z.object({ ready: z.boolean(), count: z.number(), byPrecision: z.record(z.number()), geocoding: z.object({ done: z.number(), total: z.number() }).nullable() }),
                prices: z.record(z.unknown()).nullable(),
                promotions: TransparencyHealthSchema.nullable(),
                priceFiles: PriceFilesHealthSchema.nullable(),
                fastEngine: FastEngineHealthSchema.extend({
                  areaList: z.array(z.object({ id: z.string().describe('a hash of the area key: no location'), radiusKm: z.number(), stores: z.number(), rows: z.number(), ageSeconds: z.number(), idleSeconds: z.number() })),
                }).nullable().describe('the fast compare path, with its snapshot areas, most recently used first (null: FAST_ENGINE=off)'),
              }),
            },
          },
          config: { rateLimit: false },
        },
        async () => {
          const s = deps.storeSync?.status();
          const nowMs = (deps.now?.() ?? new Date()).getTime();
          const engine = compare.engineStatus(nowMs);
          return { provider: deps.data.provider.name, stores: { ready: s ? s.ready : true, count: s ? s.storeCount : await deps.stores.count(), byPrecision: await deps.stores.precisionCounts(), geocoding: s?.geocoding ?? null }, prices: deps.refresher ? await deps.refresher.status() : null, promotions: deps.transparency ? await deps.transparency.status(deps.now?.() ?? new Date()) : null, priceFiles: deps.priceFiles ? deps.priceFiles.status() : null, fastEngine: engine ? { ...engine, areaList: compare.snapshotAreas(nowMs) } : null };
        },
      );

      /* ---- catalog ---- */
      r.get('/products/search', { schema: { tags: ['catalog'], summary: 'Autocomplete by Hebrew name or barcode', querystring: ProductSearchQuerySchema, response: { 200: ProductSearchResponseSchema } } },
        async (req) => ({ items: await deps.data.searchProducts(req.query.q, req.query.limit) }));

      // client-visible settings and allowed ranges (all from the environment): the web UI builds its controls from these
      r.get('/settings', { schema: { tags: ['meta'], summary: 'Defaults and allowed ranges of user-adjustable settings', response: { 200: SettingsResponseSchema } } }, async () => settings);

      r.get('/clubs', { schema: { tags: ['catalog'], summary: 'Loyalty clubs a user can choose (only of chains with club data), every chain with its club-data flag, and whether this is demo data', response: { 200: ClubsResponseSchema } } }, async () => ({ items: await clubs.clubs(), chains: await clubs.chains(), demo: clubs.demo }));

      r.get('/stores/near', { schema: { tags: ['catalog'], querystring: StoresNearQuerySchema, response: { 200: StoresNearResponseSchema } } }, async (req) => {
        const list = await deps.stores.near(req.query.lat, req.query.lng, req.query.radiusKm, 100);
        return { items: list.map((s) => ({ id: s.id, chainId: s.chainId, chainName: s.chainName, name: s.name, address: s.address, city: s.city, location: s.location, distanceKm: Math.round(s.distanceKm * 100) / 100 })) };
      });

      r.get('/geocode', { schema: { tags: ['location'], summary: 'Address/city → coordinates', querystring: GeocodeQuerySchema, response: { 200: GeocodeResponseSchema, 502: ErrorResponseSchema } } }, async (req, reply) => {
        try {
          const items = await deps.geocoder.search(req.query.q);
          const seen = new Set<string>();
          return { items: items.filter((i) => (seen.has(i.label) ? false : (seen.add(i.label), true))) }; // the same place is often returned twice (two map objects)
        } catch (e) {
          req.log.warn({ err: String(e).replace(/[^ -~]/g, '?') }, 'geocoder failed');
          return reply.status(502).send({ error: { code: 'GEOCODER_UNAVAILABLE', message: 'Address lookup is temporarily unavailable' } });
        }
      });

      /* ---- comparison ---- */
      r.post('/baskets/compare', {
        schema: { tags: ['compare'], summary: 'Rank nearby stores for a basket (single store per option); partial results when the time budget runs out', body: CompareRequestSchema, response: { 200: CompareResponseSchema, 400: ErrorResponseSchema, 502: ErrorResponseSchema, 503: ErrorResponseSchema } },
        config: { rateLimit: { max: env.COMPARE_RATE_LIMIT_MAX, timeWindow: env.RATE_LIMIT_WINDOW } },
      }, async (req, reply) => {
        const problem = borrowedRatioProblem(req.body.preferences.borrowedPriceRatio, settings);
        if (problem) return reply.status(400).send({ error: { code: 'VALIDATION_ERROR', message: problem } });
        const res = await compare.compare(req.body);
        // every compare response must carry the FULL meta object (and every option/item field): check it before the serializer
        // fills in defaults, so a gap in the service shows up as a logged server error instead of a silently padded answer
        const check = validateCompareResponse(res);
        if (!check.ok) {
          req.log.error({ problems: check.problems }, 'compare response is incomplete; this is a server bug');
          throw new Error('incomplete compare response');
        }
        return res;
      });

      /*
       * Streaming comparison (Server-Sent Events). The request is the POST /baskets/compare body, as base64url JSON in `q`
       * (EventSource can only GET). Events: `progress` (a full compare response: the cached stores at once, then after every batch of
       * fetches), then `done` (the final response, validated like POST /baskets/compare) or `error` ({ error: { code, message } }).
       */
      r.get('/compare/stream', {
        schema: { tags: ['compare'], summary: 'Streaming comparison (text/event-stream): progress events, then done or error', querystring: z.object({ q: z.string().min(2).max(20_000) }) },
        config: { rateLimit: { max: env.COMPARE_RATE_LIMIT_MAX, timeWindow: env.RATE_LIMIT_WINDOW } },
      }, async (req, reply) => {
        let body: unknown;
        try {
          body = JSON.parse(Buffer.from(req.query.q, 'base64url').toString('utf8'));
        } catch {
          return send(reply, 'VALIDATION_ERROR', 'q must be base64url-encoded JSON');
        }
        const parsed = CompareRequestSchema.safeParse(body);
        if (!parsed.success) return send(reply, 'VALIDATION_ERROR', 'Invalid request', parsed.error.issues);
        const problem = borrowedRatioProblem(parsed.data.preferences.borrowedPriceRatio, settings);
        if (problem) return send(reply, 'VALIDATION_ERROR', problem);

        const started = performance.now();
        reply.hijack();
        const res = reply.raw;
        res.writeHead(200, {
          ...(reply.getHeaders() as Record<string, string>), // CORS headers set by the plugin
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        let open = true;
        req.raw.on('close', () => (open = false));
        // resolves once the event has been handed to the OS (the fast path waits for its first store to go out, D-48)
        const emit = (event: string, data: unknown) =>
          new Promise<void>((done) => {
            if (!open) return done();
            res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`, () => done());
          });
        let status = 'done';
        try {
          const final = await compare.compare(parsed.data, { onProgress: (p) => emit('progress', p) });
          const check = validateCompareResponse(final);
          if (!check.ok) {
            req.log.error({ problems: check.problems }, 'compare response is incomplete; this is a server bug');
            throw new Error('incomplete compare response');
          }
          emit('done', final);
        } catch (e) {
          status = 'error';
          const code: ApiErrorCode =
            e instanceof ProviderUnavailableError ? (e.rateLimited ? 'PROVIDER_RATE_LIMIT' : 'PROVIDER_UNAVAILABLE') : e instanceof PriceIlError ? (e.status === 429 ? 'PROVIDER_RATE_LIMIT' : 'PROVIDER_UNAVAILABLE') : 'INTERNAL';
          if (code === 'INTERNAL') req.log.error({ err: e }, 'unhandled error in streaming compare');
          emit('error', { error: { code, message: code === 'INTERNAL' ? 'Internal server error' : 'The price source is unavailable' } });
        } finally {
          res.end();
          req.log.info({ method: 'GET', path: '/v1/compare/stream', status: 200, ms: Math.round(performance.now() - started), outcome: status }, `GET /v1/compare/stream 200 ${Math.round(performance.now() - started)}ms (${status})`);
        }
      });

      /* ---- onboarding: area name + pre-warm, starter basket ---- */
      r.post('/areas/prepare', { schema: { tags: ['location'], summary: 'The user set a location: the area name for the location bar, and its prices queued at background priority (pre-warm)', body: AreaPrepareRequestSchema, response: { 200: AreaPrepareResponseSchema } } }, async (req) => {
        const { location, radiusKm, productIds } = req.body;
        // the town most of the nearest stores are in (a store's city is what the source gives; demo and real data alike)
        const near = (await deps.stores.near(location.lat, location.lng, AREA_NAME_MAX_KM, 5)).filter((s) => s.city);
        const counts = new Map<string, number>();
        for (const s of near) counts.set(s.city, (counts.get(s.city) ?? 0) + 1);
        const area = near.length ? [...counts.entries()].sort((a, b) => b[1] - a[1] || near.findIndex((s) => s.city === a[0]) - near.findIndex((s) => s.city === b[0]))[0]![0] : null;
        // the fast path's area snapshot for this basket, built in the background (Phase 11 Layer 3; nothing when FAST_ENGINE=off)
        void compare.prepareArea(location, radiusKm, productIds).catch((e) => req.log.warn({ err: e instanceof Error ? e.message : String(e) }, 'area snapshot preparation failed'));
        if (!deps.refresher?.prewarm) return { area, prewarm: { enabled: false, queued: 0 } };
        let queued = 0;
        try {
          queued = await deps.refresher.prewarm({ lat: location.lat, lng: location.lng, radiusKm, productIds });
        } catch (e) {
          req.log.warn({ err: e instanceof Error ? e.message : String(e) }, 'area pre-warm failed');
        }
        return { area, prewarm: { enabled: true, queued } };
      });

      let sample: { at: number; value: SampleBasketResponse } | null = null;
      r.get('/baskets/sample', { schema: { tags: ['baskets'], summary: 'A starter basket for a new user (everyday products the active price source carries)', response: { 200: SampleBasketResponseSchema } } }, async () => {
        if (sample && sample.value.items.length && Date.now() - sample.at < 3_600_000) return sample.value;
        const items: SampleBasketResponse['items'] = [];
        const add = (p: { id: string; nameHe: string } | undefined) => {
          if (p && items.length < SAMPLE_MAX && !items.some((i) => i.productId === p.id)) items.push({ productId: p.id, nameHe: p.nameHe, qty: 1 });
        };
        for (const code of deps.sampleBasket?.barcodes ?? []) {
          try {
            // a barcode search answers with that product; PriceIL groups barcodes, so its products carry no single gtin (null)
            add((await deps.data.searchProducts(code, 3)).find((x) => x.gtin === code || x.gtin === null));
          } catch {
            /* a lookup that fails leaves that product out */
          }
        }
        if (items.length < SAMPLE_MIN) {
          items.length = 0;
          for (const q of deps.sampleBasket?.queries ?? SAMPLE_BASKET_QUERIES) {
            try {
              add((await deps.data.searchProducts(q, 5))[0]);
            } catch {
              /* a search that fails leaves that product out */
            }
          }
        }
        sample = { at: Date.now(), value: { items } };
        return sample.value;
      });

      /* ---- auth ---- */
      r.post('/auth/anonymous', { schema: { tags: ['auth'], summary: 'Start an anonymous session', response: { 200: AuthTokenResponseSchema } } }, async () =>
        issue(await deps.accounts.createUser()));

      r.post('/auth/register', { schema: { tags: ['auth'], summary: 'Register; if a bearer token of an anonymous user is sent, that account (and its baskets) is upgraded', ...secured, body: CredentialsSchema, response: { 200: AuthTokenResponseSchema, 409: ErrorResponseSchema } } }, async (req, reply) => {
        const hash = await hashPassword(req.body.password);
        let current = null;
        try {
          await req.jwtVerify();
          current = await deps.accounts.getUser(uid(req));
        } catch { /* no/invalid token → fresh account */ }
        try {
          const u = current?.isAnonymous ? await deps.accounts.claim(current.id, req.body.email, hash) : await deps.accounts.createUser(req.body.email, hash);
          return issue(u);
        } catch (e) {
          if (e instanceof EmailTakenError) return reply.status(409).send({ error: { code: 'EMAIL_TAKEN', message: 'Email already registered' } });
          throw e;
        }
      });

      r.post('/auth/login', { schema: { tags: ['auth'], summary: 'Log in; if a bearer token of an anonymous user is sent, its preferences and baskets are merged into the account (the account wins on conflict, the anonymous data fills gaps) and the anonymous account is removed', ...secured, body: CredentialsSchema, response: { 200: AuthTokenResponseSchema, 401: ErrorResponseSchema } } }, async (req, reply) => {
        const u = await deps.accounts.findByEmail(req.body.email);
        // always run a hash to keep timing similar for unknown emails
        const ok = await verifyPassword(req.body.password, u?.passwordHash ?? `${'0'.repeat(32)}:${'0'.repeat(64)}`);
        if (!u || !ok) return reply.status(401).send({ error: { code: 'INVALID_CREDENTIALS', message: 'Wrong email or password' } });
        let anonymousId: string | null = null;
        try {
          await req.jwtVerify();
          anonymousId = uid(req);
        } catch { /* no/invalid token: nothing to merge */ }
        if (!anonymousId || anonymousId === u.id) return issue(u);
        const merged = await deps.accounts.mergeAnonymousInto(anonymousId, u.id);
        return { ...issue(u), merged };
      });

      r.get('/me', { preHandler: auth, schema: { tags: ['me'], summary: 'The account the token belongs to', ...secured, response: { 200: MeResponseSchema, ...errs } } }, async (req, reply) => {
        const u = await deps.accounts.getUser(uid(req));
        if (!u) return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Unknown account' } });
        return { id: u.id, email: u.email, isAnonymous: u.isAnonymous };
      });

      // Hook for Google (OIDC) sign-in: verify the ID token, upsert by (auth_provider='google', auth_subject), then issue().
      r.post('/auth/google', { schema: { tags: ['auth'], summary: 'Reserved: Google login (not implemented)', response: { 501: ErrorResponseSchema } } }, async (_req, reply) =>
        reply.status(501).send({ error: { code: 'NOT_IMPLEMENTED', message: 'Google login is not implemented yet' } }));

      /* ---- baskets & preferences (authenticated; anonymous tokens count) ---- */
      const IdParam = z.object({ id: z.string().uuid() });
      const notFound = { 404: ErrorResponseSchema };

      r.get('/baskets', { preHandler: auth, schema: { tags: ['baskets'], ...secured, response: { 200: SavedBasketsResponseSchema, ...errs } } }, async (req) => ({ items: await deps.accounts.listBaskets(uid(req)) }));
      r.post('/baskets', { preHandler: auth, schema: { tags: ['baskets'], ...secured, body: SavedBasketInputSchema, response: { 201: SavedBasketSchema, ...errs } } }, async (req, reply) =>
        reply.status(201).send(await deps.accounts.createBasket(uid(req), req.body)));
      r.get('/baskets/:id', { preHandler: auth, schema: { tags: ['baskets'], ...secured, params: IdParam, response: { 200: SavedBasketSchema, ...notFound, ...errs } } }, async (req, reply) => {
        const b = await deps.accounts.getBasket(uid(req), req.params.id);
        return b ?? reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Basket not found' } });
      });
      r.put('/baskets/:id', { preHandler: auth, schema: { tags: ['baskets'], ...secured, params: IdParam, body: SavedBasketInputSchema, response: { 200: SavedBasketSchema, ...notFound, ...errs } } }, async (req, reply) => {
        const b = await deps.accounts.updateBasket(uid(req), req.params.id, req.body);
        return b ?? reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Basket not found' } });
      });
      r.delete('/baskets/:id', { preHandler: auth, schema: { tags: ['baskets'], ...secured, params: IdParam, response: { 204: z.null(), ...notFound, ...errs } } }, async (req, reply) => {
        const ok = await deps.accounts.deleteBasket(uid(req), req.params.id);
        return ok ? reply.status(204).send(null) : reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Basket not found' } });
      });

      r.get('/me/preferences', { preHandler: auth, schema: { tags: ['me'], ...secured, response: { 200: UserPreferencesSchema, ...errs } } }, async (req) => deps.accounts.getPreferences(uid(req)));
      r.put('/me/preferences', { preHandler: auth, schema: { tags: ['me'], ...secured, body: UserPreferencesSchema, response: { 200: UserPreferencesSchema, ...errs } } }, async (req, reply) => {
        const problem = borrowedRatioProblem(req.body.borrowedPriceRatio, settings);
        if (problem) return reply.status(400).send({ error: { code: 'VALIDATION_ERROR', message: problem } });
        return deps.accounts.setPreferences(uid(req), req.body);
      });
    },
    { prefix: '/v1' },
  );

  return app;
}
