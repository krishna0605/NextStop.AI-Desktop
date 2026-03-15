import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import Fastify from 'fastify';
import { Store } from './lib/store.js';
import { QueueManager } from './lib/queue.js';
import { getGatewayPolicy } from './lib/policy.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerMeetingRoutes } from './routes/meetings.js';

const currentFile = fileURLToPath(import.meta.url);
const currentDir = path.dirname(currentFile);
const envCandidates = [
  path.resolve(process.cwd(), '.env'),
  path.resolve(currentDir, '..', '.env'),
  path.resolve(currentDir, '..', '..', '.env'),
];
const envPath = envCandidates.find((candidate) => fs.existsSync(candidate));

dotenv.config(envPath ? { path: envPath } : undefined);

const app = Fastify({
  logger: {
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

const store = new Store();
const queue = new QueueManager(store);
const localhostIps = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function rateLimitMaxPerMinute() {
  const raw = Number(process.env.RATE_LIMIT_MAX_PER_MINUTE || '120');
  if (!Number.isFinite(raw) || raw <= 0) {
    return 120;
  }
  return Math.floor(raw);
}

function isLocalRequest(ip: string) {
  return localhostIps.has(ip);
}

app.addHook('onRequest', async (request, reply) => {
  if (process.env.NODE_ENV !== 'production' && isLocalRequest(request.ip)) {
    return;
  }

  const key = `${request.ip}:${request.url}`;
  const rateLimit = store.consumeRateLimit(key, 60, rateLimitMaxPerMinute());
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

const port = Number(process.env.PORT || 8787);
app
  .listen({ port, host: '127.0.0.1' })
  .then(() => {
    app.log.info(`NextStop AI Gateway listening on http://127.0.0.1:${port}`);
  })
  .catch((error) => {
    app.log.error(error);
    process.exit(1);
  });
