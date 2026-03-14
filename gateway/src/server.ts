import 'dotenv/config';
import Fastify from 'fastify';
import { Store } from './lib/store.js';
import { QueueManager } from './lib/queue.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerMeetingRoutes } from './routes/meetings.js';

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

app.addHook('onRequest', async (request, reply) => {
  const key = `${request.ip}:${request.url}`;
  const now = Date.now();
  const current = rateLimits.get(key);
  if (!current || current.resetAt <= now) {
    rateLimits.set(key, { count: 1, resetAt: now + 60_000 });
    return;
  }

  current.count += 1;
  if (current.count > 120) {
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
