import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getGatewayPolicy } from '../lib/policy.js';
import { QueueManager } from '../lib/queue.js';
import { Store } from '../lib/store.js';
import { verifyAccessToken } from '../lib/tokens.js';
import type {
  AcceptedPolicyState,
  CapabilityKey,
  GatewayPolicy,
  GatewayErrorCode,
  RegenerateTarget,
} from '../types.js';

export type QueueLike = Pick<
  QueueManager,
  'submit' | 'get' | 'getArtifacts' | 'regenerate' | 'generateEmailDraft' | 'rebuildMemory' | 'getRelatedMeetings'
>;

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
  linked_meetings: z.array(z.object({
    meeting_id: z.string().min(1),
    title: z.string().min(1),
    start_time: z.string().optional().nullable(),
    similarity_score: z.number().nonnegative().default(1),
    match_reason: z.string().min(1),
    snippet_summary: z.string().default(''),
    snippet_decisions: z.array(z.string()).default([]),
    snippet_risks: z.array(z.string()).default([]),
    snippet_follow_ups: z.array(z.string()).default([]),
  })).default([]),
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

function sendGatewayError(
  reply: FastifyReply,
  statusCode: number,
  errorCode: GatewayErrorCode,
  userMessage: string,
  options: {
    retryable?: boolean;
    failedTarget?: string | null;
    failedStage?: string | null;
    correlationId?: string | null;
  } = {},
) {
  return reply.code(statusCode).send({
    error_code: errorCode,
    user_message: userMessage,
    retryable: options.retryable ?? false,
    failed_target: options.failedTarget ?? null,
    failed_stage: options.failedStage ?? null,
    correlation_id: options.correlationId ?? null,
  });
}

async function requireAuth(request: FastifyRequest, reply: FastifyReply, store: Store) {
  const token = readBearerToken(request);
  if (!token) {
    store.incrementMetric('auth_invalid');
    return sendGatewayError(reply, 401, 'auth_invalid', 'The AI gateway request is missing authorization.', {
      retryable: true,
      correlationId: request.id,
    });
  }

  try {
    return verifyAccessToken(token);
  } catch {
    store.incrementMetric('auth_invalid');
    return sendGatewayError(reply, 401, 'auth_invalid', 'Your AI gateway session is invalid. Please reconnect the desktop app.', {
      retryable: true,
      correlationId: request.id,
    });
  }
}

function capabilityKeyForTarget(target: RegenerateTarget | 'memory'): CapabilityKey {
  switch (target) {
    case 'summary':
      return 'summary';
    case 'action_items':
      return 'action_items';
    case 'email_draft':
      return 'email_draft';
    case 'memory':
      return 'memory';
    case 'all':
    default:
      return 'analysis';
  }
}

function acceptedPolicyState(
  policy: GatewayPolicy,
  requestedTarget: RegenerateTarget | 'memory',
): AcceptedPolicyState {
  return {
    gatewayHealth: policy.gateway_health,
    rolloutMode: policy.rollout_mode,
    requestedTarget,
    capabilities: policy.capabilities,
    partialOutputBehavior: policy.partial_output_behavior,
  };
}

function routeModelSignature(policy: GatewayPolicy) {
  return [
    policy.default_extraction_model,
    policy.default_synthesis_model,
    policy.escalation_model,
    policy.embedding_model,
  ].join('|');
}

function idempotencyKey(input: {
  meetingId: string;
  transcriptHash: string;
  requestedTarget: RegenerateTarget;
  promptVersion: string;
  modelRoute: string;
}) {
  return [input.meetingId, input.transcriptHash, input.requestedTarget, input.promptVersion, input.modelRoute].join(':');
}

function capabilityBlockedMessage(policy: GatewayPolicy, target: RegenerateTarget | 'memory') {
  const capability = policy.capabilities[capabilityKeyForTarget(target)];
  return capability?.userMessage || 'This AI capability is temporarily unavailable.';
}

function enforceCapability(
  policy: GatewayPolicy,
  target: RegenerateTarget | 'memory',
  store: Store,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const capability = policy.capabilities[capabilityKeyForTarget(target)];
  if (!capability?.enabled) {
    store.incrementMetric('feature_flag_denials');
    store.recordAuditEvent('feature_denied', 'Capability denied by rollout policy', {
      target,
      reason: capability?.reason ?? 'feature_disabled',
      requestId: request.id,
    });
    return sendGatewayError(
      reply,
      policy.rollout_mode === 'blocked' ? 503 : 403,
      policy.rollout_mode === 'blocked' ? 'gateway_degraded' : 'feature_disabled',
      capabilityBlockedMessage(policy, target),
      {
        retryable: true,
        failedTarget: target,
        failedStage: 'policy_check',
        correlationId: request.id,
      },
    );
  }

  return null;
}

function recordIdempotency(
  store: Store,
  key: string,
  meetingId: string,
  transcriptHash: string,
  requestedTarget: RegenerateTarget,
  promptVersion: string,
  modelRoute: string,
  correlationId: string,
  jobId: string,
) {
  const now = new Date();
  store.upsertIdempotencyRecord({
    key,
    meetingId,
    jobId,
    transcriptHash,
    requestedTarget,
    promptVersion,
    modelRoute,
    correlationId,
    createdAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
  });
}

function maybeReuseIdempotentJob(
  store: Store,
  key: string,
  meetingId: string,
) {
  const existingRecord = store.getIdempotencyRecord(key);
  if (!existingRecord) {
    return null;
  }
  const existingJob = store.getJob(existingRecord.jobId) ?? store.getJobByMeeting(meetingId);
  if (!existingJob) {
    return null;
  }
  store.touchReplayGuard(key, 300);
  store.incrementMetric('idempotent_reuse');
  return {
    job: {
      ...existingJob,
      idempotentReuse: true,
      correlationId: existingRecord.correlationId,
    },
    correlationId: existingRecord.correlationId,
  };
}

export function registerMeetingRoutes(app: FastifyInstance, queue: QueueLike, store: Store) {
  app.get('/v1/ai/policy', async (request, reply) => {
    const auth = await requireAuth(request, reply, store);
    if (!auth || 'statusCode' in auth) {
      return;
    }

    store.touchPolicySync();
    return reply.send(getGatewayPolicy(store));
  });

  app.post('/v1/meetings/analyze', async (request, reply) => {
    const auth = await requireAuth(request, reply, store);
    if (!auth || 'statusCode' in auth) {
      return;
    }

    const parsed = meetingSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendGatewayError(reply, 400, 'invalid_request', 'The AI analysis request is missing required meeting fields.', {
        retryable: false,
        correlationId: request.id,
      });
    }

    const policy = getGatewayPolicy(store);
    const denied = enforceCapability(policy, 'all', store, request, reply);
    if (denied) {
      return denied;
    }

    const payload = parsed.data;
    const correlationId = crypto.randomUUID();
    const promptVersion = 'phase6-analysis-v1';
    const routeSignature = routeModelSignature(policy);
    const requestKey = idempotencyKey({
      meetingId: payload.meeting_id,
      transcriptHash: payload.transcript_hash,
      requestedTarget: 'all',
      promptVersion,
      modelRoute: routeSignature,
    });
    const reused = maybeReuseIdempotentJob(store, requestKey, payload.meeting_id);
    if (reused) {
      return reply.send({
        job_id: reused.job.jobId,
        status: reused.job.status,
        stage: reused.job.stage,
        accepted_at: reused.job.acceptedAt,
        cache_hit: reused.job.cacheHit,
        correlation_id: reused.correlationId,
        idempotent_reuse: true,
        accepted_policy_state: acceptedPolicyState(policy, 'all'),
      });
    }

    const job = queue.submit({
      meetingId: payload.meeting_id,
      title: payload.title,
      tags: payload.tags,
      participants: payload.participants,
      linkedMeetings: payload.linked_meetings.map((item) => ({
        meetingId: item.meeting_id,
        title: item.title,
        startTime: item.start_time ?? null,
        similarityScore: item.similarity_score,
        matchReason: item.match_reason,
        snippetSummary: item.snippet_summary,
        snippetDecisions: item.snippet_decisions,
        snippetRisks: item.snippet_risks,
        snippetFollowUps: item.snippet_follow_ups,
      })),
      transcriptText: payload.transcript_text,
      transcriptHash: payload.transcript_hash,
      startTime: payload.start_time ?? null,
      endTime: payload.end_time ?? null,
      chunkCount: payload.chunk_count,
      speakerCount: payload.speaker_count,
    });

    store.upsertJob({
      ...job,
      correlationId,
      retryable: true,
      userMessage: null,
      gatewayHealth: policy.gateway_health,
      rolloutMode: policy.rollout_mode,
      idempotentReuse: false,
      acceptedPolicyState: acceptedPolicyState(policy, 'all'),
    });
    recordIdempotency(
      store,
      requestKey,
      payload.meeting_id,
      payload.transcript_hash,
      'all',
      promptVersion,
      routeSignature,
      correlationId,
      job.jobId,
    );

    return reply.send({
      job_id: job.jobId,
      status: job.status,
      stage: job.stage,
      accepted_at: job.acceptedAt,
      cache_hit: job.cacheHit,
      correlation_id: correlationId,
      idempotent_reuse: false,
      accepted_policy_state: acceptedPolicyState(policy, 'all'),
    });
  });

  app.get('/v1/meetings/analyze/:jobId', async (request, reply) => {
    const auth = await requireAuth(request, reply, store);
    if (!auth || 'statusCode' in auth) {
      return;
    }

    const params = request.params as { jobId?: string };
    const jobId = params.jobId?.trim();
    if (!jobId) {
      return sendGatewayError(reply, 400, 'missing_job_id', 'The AI job id is required.', {
        correlationId: request.id,
      });
    }

    const job = queue.get(jobId);
    if (!job) {
      return sendGatewayError(reply, 404, 'job_not_found', 'That AI job could not be found.', {
        correlationId: request.id,
      });
    }

    const policy = getGatewayPolicy(store);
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
      correlation_id: job.correlationId ?? request.id,
      retryable: job.retryable ?? true,
      user_message: job.userMessage ?? null,
      gateway_health: job.gatewayHealth ?? policy.gateway_health,
      rollout_mode: job.rolloutMode ?? policy.rollout_mode,
    });
  });

  app.get('/v1/meetings/:meetingId/artifacts', async (request, reply) => {
    const auth = await requireAuth(request, reply, store);
    if (!auth || 'statusCode' in auth) {
      return;
    }

    const params = request.params as { meetingId?: string };
    const meetingId = params.meetingId?.trim();
    if (!meetingId) {
      return sendGatewayError(reply, 400, 'missing_meeting_id', 'The meeting id is required.', {
        correlationId: request.id,
      });
    }

    const policy = getGatewayPolicy(store);
    const artifacts = await queue.getRelatedMeetings(meetingId);
    if (!artifacts) {
      return sendGatewayError(reply, 404, 'artifacts_not_found', 'No AI artifacts are available for this meeting yet.', {
        correlationId: request.id,
      });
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
      gateway_health: artifacts.gatewayHealth ?? policy.gateway_health,
      rollout_mode: artifacts.rolloutMode ?? policy.rollout_mode,
      capabilities: artifacts.capabilities ?? policy.capabilities,
      diagnostics_summary: artifacts.diagnosticsSummary ?? policy.diagnostics_summary,
      rate_limit_policy: artifacts.rateLimitPolicy ?? policy.rate_limit_policy,
      idempotency_enabled: artifacts.idempotencyEnabled ?? policy.idempotency_enabled,
      diagnostics: artifacts.diagnostics ?? null,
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
    const auth = await requireAuth(request, reply, store);
    if (!auth || 'statusCode' in auth) {
      return;
    }

    const policy = getGatewayPolicy(store);
    const denied = enforceCapability(policy, 'memory', store, request, reply);
    if (denied) {
      return denied;
    }

    const params = request.params as { meetingId?: string };
    const meetingId = params.meetingId?.trim();
    if (!meetingId) {
      return sendGatewayError(reply, 400, 'missing_meeting_id', 'The meeting id is required.', {
        correlationId: request.id,
      });
    }

    const artifacts = await queue.rebuildMemory(meetingId);
    if (!artifacts) {
      return sendGatewayError(reply, 404, 'artifacts_not_found', 'No AI artifacts are available to build meeting memory yet.', {
        correlationId: request.id,
      });
    }

    return reply.send({
      meeting_id: artifacts.meetingId,
      memory_status: artifacts.memoryStatus ?? 'missing',
      embedding_model: artifacts.embeddingModel ?? null,
      embedding_version: artifacts.embeddingVersion ?? null,
      memory_last_updated_at: artifacts.memoryLastUpdatedAt ?? null,
      related_meetings: artifacts.relatedMeetings ?? [],
      memory_context_used_count: artifacts.memoryContextUsedCount ?? 0,
      gateway_health: artifacts.gatewayHealth ?? policy.gateway_health,
      rollout_mode: artifacts.rolloutMode ?? policy.rollout_mode,
    });
  });

  app.get('/v1/meetings/:meetingId/related', async (request, reply) => {
    const auth = await requireAuth(request, reply, store);
    if (!auth || 'statusCode' in auth) {
      return;
    }

    const params = request.params as { meetingId?: string };
    const meetingId = params.meetingId?.trim();
    if (!meetingId) {
      return sendGatewayError(reply, 400, 'missing_meeting_id', 'The meeting id is required.', {
        correlationId: request.id,
      });
    }

    const artifacts = await queue.getRelatedMeetings(meetingId);
    if (!artifacts) {
      return sendGatewayError(reply, 404, 'artifacts_not_found', 'No AI artifacts are available for this meeting yet.', {
        correlationId: request.id,
      });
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
    const auth = await requireAuth(request, reply, store);
    if (!auth || 'statusCode' in auth) {
      return;
    }

    const policy = getGatewayPolicy(store);
    const denied = enforceCapability(policy, 'email_draft', store, request, reply);
    if (denied) {
      return denied;
    }

    const params = request.params as { meetingId?: string };
    const meetingId = params.meetingId?.trim();
    if (!meetingId) {
      return sendGatewayError(reply, 400, 'missing_meeting_id', 'The meeting id is required.', {
        correlationId: request.id,
      });
    }

    const artifacts = await queue.generateEmailDraft(meetingId);
    if (!artifacts?.emailDraft) {
      return sendGatewayError(reply, 404, 'email_draft_not_available', 'An AI draft is not available for this meeting yet.', {
        retryable: true,
        failedTarget: 'email_draft',
        correlationId: request.id,
      });
    }

    return reply.send({
      meeting_id: artifacts.meetingId,
      email_draft: artifacts.emailDraft,
      correlation_id: artifacts.diagnostics?.correlationId ?? request.id,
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
    const auth = await requireAuth(request, reply, store);
    if (!auth || 'statusCode' in auth) {
      return;
    }

    const params = request.params as { meetingId?: string };
    const meetingId = params.meetingId?.trim();
    if (!meetingId) {
      return sendGatewayError(reply, 400, 'missing_meeting_id', 'The meeting id is required.', {
        correlationId: request.id,
      });
    }

    const parsed = regenerateSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return sendGatewayError(reply, 400, 'invalid_request', 'The regenerate request target is invalid.', {
        correlationId: request.id,
      });
    }

    const target = parsed.data.target;
    const policy = getGatewayPolicy(store);
    const denied = enforceCapability(policy, target, store, request, reply);
    if (denied) {
      return denied;
    }

    const existing = queue.getArtifacts(meetingId);
    const existingJob = store.getJobByMeeting(meetingId);
    const requestHash = existingJob?.transcriptHash ?? existing?.transcriptHash;
    if (!requestHash) {
      return sendGatewayError(reply, 404, 'artifact_not_found', 'No existing AI artifacts are available for this meeting yet.', {
        failedTarget: target,
        correlationId: request.id,
      });
    }

    const correlationId = crypto.randomUUID();
    const promptVersion = 'phase6-analysis-v1';
    const routeSignature = routeModelSignature(policy);
    const requestKey = idempotencyKey({
      meetingId,
      transcriptHash: requestHash,
      requestedTarget: target,
      promptVersion,
      modelRoute: routeSignature,
    });
    const reused = maybeReuseIdempotentJob(store, requestKey, meetingId);
    if (reused) {
      return reply.send({
        job_id: reused.job.jobId,
        status: reused.job.status,
        stage: reused.job.stage,
        accepted_at: reused.job.acceptedAt,
        cache_hit: reused.job.cacheHit,
        correlation_id: reused.correlationId,
        requested_target: target,
        idempotent_reuse: true,
        accepted_policy_state: acceptedPolicyState(policy, target),
      });
    }

    const job = queue.regenerate(meetingId, target);
    if (!job) {
      return sendGatewayError(reply, 404, 'target_not_supported', 'That AI target cannot be regenerated for this meeting yet.', {
        failedTarget: target,
        correlationId: request.id,
      });
    }

    store.upsertJob({
      ...job,
      correlationId,
      retryable: true,
      userMessage: null,
      gatewayHealth: policy.gateway_health,
      rolloutMode: policy.rollout_mode,
      idempotentReuse: false,
      acceptedPolicyState: acceptedPolicyState(policy, target),
    });
    recordIdempotency(
      store,
      requestKey,
      meetingId,
      requestHash,
      target,
      promptVersion,
      routeSignature,
      correlationId,
      job.jobId,
    );

    return reply.send({
      job_id: job.jobId,
      status: job.status,
      stage: job.stage,
      accepted_at: job.acceptedAt,
      cache_hit: job.cacheHit,
      correlation_id: correlationId,
      requested_target: target,
      idempotent_reuse: false,
      accepted_policy_state: acceptedPolicyState(policy, target),
    });
  });
}
