import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import Fastify from 'fastify';
import { Store } from './lib/store.js';
import { QueueManager } from './lib/queue.js';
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
      paths: ['req.headers.authorization', 'body.refresh_token', 'response.refresh_token', 'body.transcript_text'],
      censor: '[REDACTED]',
    },
  },
});

const store = new Store();
const queue = new QueueManager(store);

const rateLimits = new Map<string, { count: number; resetAt: number }>();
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
  const now = Date.now();
  const current = rateLimits.get(key);
  if (!current || current.resetAt <= now) {
    rateLimits.set(key, { count: 1, resetAt: now + 60_000 });
    return;
  }

  current.count += 1;
  if (current.count > rateLimitMaxPerMinute()) {
    await reply.code(429).send({ error: 'rate_limited' });
  }
});

app.get('/health', async () => ({
  ok: true,
  service: 'nextstop-ai-gateway',
}));

registerAuthRoutes(app, store);
registerMeetingRoutes(app, queue);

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
