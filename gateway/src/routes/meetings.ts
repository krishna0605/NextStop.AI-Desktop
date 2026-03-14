import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { QueueManager } from '../lib/queue.js';
import { getGatewayPolicy } from '../lib/policy.js';
import { verifyAccessToken } from '../lib/tokens.js';

const meetingSchema = z.object({
  meeting_id: z.string().min(1),
  title: z.string().min(1),
  tags: z.array(z.string()).default([]),
  participants: z.array(z.string()).default([]),
  start_time: z.string().optional().nullable(),
  end_time: z.string().optional().nullable(),
  transcript_text: z.string().min(1),
  transcript_hash: z.string().min(1),
  chunk_count: z.number().int().nonnegative(),
  speaker_count: z.number().int().nonnegative(),
});

function readBearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header) {
    return null;
  }

  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    return null;
  }

  return token;
}

async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const token = readBearerToken(request);
  if (!token) {
    await reply.code(401).send({ error: 'missing_authorization' });
    return null;
  }

  try {
    return verifyAccessToken(token);
  } catch {
    await reply.code(401).send({ error: 'invalid_access_token' });
    return null;
  }
}

export function registerMeetingRoutes(app: FastifyInstance, queue: QueueManager) {
  app.get('/v1/ai/policy', async (request, reply) => {
    const auth = await requireAuth(request, reply);
    if (!auth) {
      return;
    }

    return reply.send(getGatewayPolicy());
  });

  app.post('/v1/meetings/analyze', async (request, reply) => {
    const auth = await requireAuth(request, reply);
    if (!auth) {
      return;
    }

    const parsed = meetingSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request', details: parsed.error.flatten() });
    }

    const payload = parsed.data;
    const job = queue.submit({
      meetingId: payload.meeting_id,
      title: payload.title,
      tags: payload.tags,
      participants: payload.participants,
      transcriptText: payload.transcript_text,
      transcriptHash: payload.transcript_hash,
      startTime: payload.start_time ?? null,
      endTime: payload.end_time ?? null,
      chunkCount: payload.chunk_count,
      speakerCount: payload.speaker_count,
    });

    return reply.send({
      job_id: job.jobId,
      status: job.status,
      stage: job.stage,
      accepted_at: job.acceptedAt,
      cache_hit: job.cacheHit,
    });
  });

  app.get('/v1/meetings/analyze/:jobId', async (request, reply) => {
    const auth = await requireAuth(request, reply);
    if (!auth) {
      return;
    }

    const params = request.params as { jobId?: string };
    const jobId = params.jobId?.trim();
    if (!jobId) {
      return reply.code(400).send({ error: 'missing_job_id' });
    }

    const job = queue.get(jobId);
    if (!job) {
      return reply.code(404).send({ error: 'job_not_found' });
    }

    return reply.send({
      job_id: job.jobId,
      meeting_id: job.meetingId,
      status: job.status,
      stage: job.stage,
      updated_at: job.updatedAt,
      accepted_at: job.acceptedAt,
      cache_hit: job.cacheHit,
      error_code: job.errorCode ?? null,
    });
  });
}
