import Fastify, { type FastifyInstance } from 'fastify';
import { Store } from './lib/store.js';
import { QueueManager } from './lib/queue.js';
import { getGatewayPolicy } from './lib/policy.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerMeetingRoutes, type QueueLike } from './routes/meetings.js';

const defaultLocalhostIps = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export type GatewayAppOptions = {
  store?: Store;
  queue?: QueueLike;
  localhostIps?: Set<string>;
  shouldBypassLocalRateLimit?: boolean;
  rateLimitMaxPerMinute?: number;
  logger?: boolean | Record<string, unknown>;
};

function resolveRateLimitMaxPerMinute(override?: number) {
  if (override && Number.isFinite(override) && override > 0) {
    return Math.floor(override);
  }

  const raw = Number(process.env.RATE_LIMIT_MAX_PER_MINUTE || '120');
  if (!Number.isFinite(raw) || raw <= 0) {
    return 120;
  }
  return Math.floor(raw);
}

export function buildGatewayApp(options: GatewayAppOptions = {}): FastifyInstance {
  const store = options.store ?? new Store();
  const queue = options.queue ?? new QueueManager(store);
  const localhostIps = options.localhostIps ?? defaultLocalhostIps;
  const shouldBypassLocalRateLimit = options.shouldBypassLocalRateLimit ?? true;
  const rateLimitMaxPerMinute = resolveRateLimitMaxPerMinute(options.rateLimitMaxPerMinute);

  const app = Fastify({
    logger: options.logger ?? {
      level: 'info',
      redact: {
        paths: [
          'req.headers.authorization',
          'body.refresh_token',
          'response.refresh_token',
          'body.transcript_text',
          'body.prompt',
          'body.memory_document',
          'body.email_draft.body',
          'response.email_draft.body',
        ],
        censor: '[REDACTED]',
      },
    },
  });

  app.addHook('onRequest', async (request, reply) => {
    const isLocalRequest = localhostIps.has(request.ip);
    if (shouldBypassLocalRateLimit && process.env.NODE_ENV !== 'production' && isLocalRequest) {
      return;
    }

    const key = `${request.ip}:${request.url}`;
    const rateLimit = store.consumeRateLimit(key, 60, rateLimitMaxPerMinute);
    if (!rateLimit.allowed) {
      store.recordAuditEvent('rate_limit_denied', 'Request denied by gateway rate limit', {
        ip: request.ip,
        url: request.url,
        count: rateLimit.count,
      });
      await reply.code(429).send({
        error_code: 'rate_limited',
        user_message: 'The AI gateway is receiving too many requests right now. Please retry in a moment.',
        retryable: true,
        correlation_id: request.id,
      });
    }
  });

  app.get('/health', async () => {
    const policy = getGatewayPolicy(store);
    return {
      ok: policy.gateway_health !== 'blocked',
      service: 'nextstop-ai-gateway',
      gateway_health: policy.gateway_health,
      rollout_mode: policy.rollout_mode,
      diagnostics_summary: policy.diagnostics_summary,
    };
  });

  registerAuthRoutes(app, store);
  registerMeetingRoutes(app, queue, store);

  return app;
}
