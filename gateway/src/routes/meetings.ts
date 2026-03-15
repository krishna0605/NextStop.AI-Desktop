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

const regenerateSchema = z.object({
  target: z.enum(['all', 'summary', 'action_items', 'email_draft']).default('all'),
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
      overall_status: job.overallStatus ?? job.status,
      requested_target: job.requestedTarget ?? 'all',
      stage: job.stage,
      updated_at: job.updatedAt,
      accepted_at: job.acceptedAt,
      cache_hit: job.cacheHit,
      summary_status: job.summaryStatus ?? null,
      tasks_status: job.tasksStatus ?? null,
      draft_status: job.draftStatus ?? null,
      memory_status: job.memoryStatus ?? null,
      error_code: job.errorCode ?? null,
      error_message: job.errorMessage ?? null,
      failed_stage: job.failedStage ?? null,
      failed_target: job.failedTarget ?? null,
      partial_output_available: job.partialOutputAvailable ?? false,
      extraction_model: job.extractionModel ?? null,
      synthesis_model: job.synthesisModel ?? null,
      token_estimate: job.tokenEstimate ?? null,
      extraction_token_estimate: job.extractionTokenEstimate ?? null,
      synthesis_token_estimate: job.synthesisTokenEstimate ?? null,
      cost_estimate: job.costEstimate ?? null,
    });
  });

  app.get('/v1/meetings/:meetingId/artifacts', async (request, reply) => {
    const auth = await requireAuth(request, reply);
    if (!auth) {
      return;
    }

    const params = request.params as { meetingId?: string };
    const meetingId = params.meetingId?.trim();
    if (!meetingId) {
      return reply.code(400).send({ error: 'missing_meeting_id' });
    }

    const artifacts = await queue.getRelatedMeetings(meetingId);
    if (!artifacts) {
      return reply.code(404).send({ error: 'artifacts_not_found' });
    }

    return reply.send({
      meeting_id: artifacts.meetingId,
      overall_status: artifacts.overallStatus ?? 'completed',
      requested_target: artifacts.requestedTarget ?? 'all',
      target_states: artifacts.targetStates ?? {},
      failure: artifacts.failure ?? null,
      cost_snapshot: artifacts.costSnapshot ?? null,
      last_run: artifacts.lastRun ?? null,
      summary_short: artifacts.summaryShort,
      summary_full: artifacts.summaryFull,
      executive_bullets: artifacts.executiveBullets,
      section_summaries: artifacts.sectionSummaries,
      highlights: artifacts.highlights,
      decisions: artifacts.decisions,
      action_items: artifacts.actionItems.map((item) => ({
        description: item.description,
        assignee: item.assignee,
        due_date: item.dueDate,
        confidence: item.confidence,
      })),
      risks: artifacts.risks,
      follow_ups: artifacts.followUps,
      email_draft: artifacts.emailDraft,
      memory_status: artifacts.memoryStatus ?? 'missing',
      embedding_model: artifacts.embeddingModel ?? null,
      embedding_version: artifacts.embeddingVersion ?? null,
      memory_last_updated_at: artifacts.memoryLastUpdatedAt ?? null,
      related_meetings: artifacts.relatedMeetings ?? [],
      memory_context_used_count: artifacts.memoryContextUsedCount ?? 0,
      meta: {
        extraction_model: artifacts.extractionModel,
        synthesis_model: artifacts.synthesisModel,
        prompt_version: artifacts.promptVersion,
        cache_hit: artifacts.cacheHit,
        created_at: artifacts.createdAt,
        token_estimate: artifacts.tokenEstimate,
        extraction_token_estimate: artifacts.extractionTokenEstimate,
        synthesis_token_estimate: artifacts.synthesisTokenEstimate,
        cost_estimate: artifacts.costEstimate,
      },
    });
  });

  app.post('/v1/meetings/:meetingId/embed', async (request, reply) => {
    const auth = await requireAuth(request, reply);
    if (!auth) {
      return;
    }

    const params = request.params as { meetingId?: string };
    const meetingId = params.meetingId?.trim();
    if (!meetingId) {
      return reply.code(400).send({ error: 'missing_meeting_id' });
    }

    const artifacts = await queue.rebuildMemory(meetingId);
    if (!artifacts) {
      return reply.code(404).send({ error: 'artifacts_not_found' });
    }

    return reply.send({
      meeting_id: artifacts.meetingId,
      memory_status: artifacts.memoryStatus ?? 'missing',
      embedding_model: artifacts.embeddingModel ?? null,
      embedding_version: artifacts.embeddingVersion ?? null,
      memory_last_updated_at: artifacts.memoryLastUpdatedAt ?? null,
      related_meetings: artifacts.relatedMeetings ?? [],
      memory_context_used_count: artifacts.memoryContextUsedCount ?? 0,
    });
  });

  app.get('/v1/meetings/:meetingId/related', async (request, reply) => {
    const auth = await requireAuth(request, reply);
    if (!auth) {
      return;
    }

    const params = request.params as { meetingId?: string };
    const meetingId = params.meetingId?.trim();
    if (!meetingId) {
      return reply.code(400).send({ error: 'missing_meeting_id' });
    }

    const artifacts = await queue.getRelatedMeetings(meetingId);
    if (!artifacts) {
      return reply.code(404).send({ error: 'artifacts_not_found' });
    }

    return reply.send({
      meeting_id: artifacts.meetingId,
      memory_status: artifacts.memoryStatus ?? 'missing',
      embedding_model: artifacts.embeddingModel ?? null,
      embedding_version: artifacts.embeddingVersion ?? null,
      memory_last_updated_at: artifacts.memoryLastUpdatedAt ?? null,
      related_meetings: artifacts.relatedMeetings ?? [],
      memory_context_used_count: artifacts.memoryContextUsedCount ?? 0,
    });
  });

  app.post('/v1/meetings/:meetingId/email-draft', async (request, reply) => {
    const auth = await requireAuth(request, reply);
    if (!auth) {
      return;
    }

    const params = request.params as { meetingId?: string };
    const meetingId = params.meetingId?.trim();
    if (!meetingId) {
      return reply.code(400).send({ error: 'missing_meeting_id' });
    }

    const artifacts = await queue.generateEmailDraft(meetingId);
    if (!artifacts?.emailDraft) {
      return reply.code(404).send({ error: 'email_draft_not_available' });
    }

    return reply.send({
      meeting_id: artifacts.meetingId,
      email_draft: artifacts.emailDraft,
      meta: {
        extraction_model: artifacts.extractionModel,
        synthesis_model: artifacts.synthesisModel,
        prompt_version: artifacts.promptVersion,
        cache_hit: artifacts.cacheHit,
        created_at: artifacts.createdAt,
        token_estimate: artifacts.tokenEstimate,
        extraction_token_estimate: artifacts.extractionTokenEstimate,
        synthesis_token_estimate: artifacts.synthesisTokenEstimate,
        cost_estimate: artifacts.costEstimate,
      },
    });
  });

  app.post('/v1/meetings/:meetingId/regenerate', async (request, reply) => {
    const auth = await requireAuth(request, reply);
    if (!auth) {
      return;
    }

    const params = request.params as { meetingId?: string };
    const meetingId = params.meetingId?.trim();
    if (!meetingId) {
      return reply.code(400).send({ error: 'missing_meeting_id' });
    }

    const parsed = regenerateSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request', details: parsed.error.flatten() });
    }

    const job = queue.regenerate(meetingId, parsed.data.target);
    if (!job) {
      return reply.code(404).send({ error: 'meeting_job_not_found_or_unsupported_target' });
    }

    return reply.send({
      job_id: job.jobId,
      status: job.status,
      stage: job.stage,
      accepted_at: job.acceptedAt,
      cache_hit: job.cacheHit,
    });
  });
}
