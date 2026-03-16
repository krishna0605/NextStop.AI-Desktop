import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AcceptedPolicyState,
  AiOverallStatus,
  ArtifactBundle,
  AuditEvent,
  DeviceRecord,
  DiagnosticsSnapshot,
  DiagnosticsSummary,
  FeatureFlags,
  GatewayHealth,
  IdempotencyRecord,
  JobRecord,
  MeetingMemoryRecord,
  MetricsState,
  RateLimitCounter,
  ReplayGuardRecord,
  RolloutMode,
  StoreData,
  TargetState,
} from '../types.js';

type StoreOptions = {
  dataDir?: string;
  storePath?: string;
  persist?: boolean;
};

function nowIso() {
  return new Date().toISOString();
}

function envFlag(name: string, fallback: boolean) {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) {
    return fallback;
  }
  if (['1', 'true', 'yes', 'on'].includes(raw)) {
    return true;
  }
  if (['0', 'false', 'no', 'off'].includes(raw)) {
    return false;
  }
  return fallback;
}

function envRolloutMode(): RolloutMode {
  const raw = process.env.ROLLOUT_MODE?.trim().toLowerCase();
  if (raw === 'degraded' || raw === 'read_only_results' || raw === 'blocked') {
    return raw;
  }
  return 'normal';
}

function defaultFeatureFlags(): FeatureFlags {
  return {
    analysisEnabled: envFlag('ANALYSIS_ENABLED', true),
    summaryEnabled: envFlag('SUMMARY_ENABLED', true),
    tasksEnabled: envFlag('TASKS_ENABLED', true),
    draftEnabled: envFlag('DRAFT_ENABLED', true),
    memoryEnabled: envFlag('MEMORY_ENABLED', true),
    premiumEscalationEnabled: envFlag('PREMIUM_ESCALATION_ENABLED', true),
    rolloutMode: envRolloutMode(),
    updatedAt: nowIso(),
  };
}

function emptyMetrics(): MetricsState {
  return {
    counters: {},
    modelUsage: {},
    updatedAt: nowIso(),
  };
}

function defaultDiagnosticsSnapshot(): DiagnosticsSnapshot {
  return {
    gatewayHealth: process.env.OPENAI_API_KEY?.trim() ? 'healthy' : 'blocked',
    message: null,
    updatedAt: nowIso(),
  };
}

function emptyStore(): StoreData {
  return {
    devices: {},
    jobs: {},
    meetingJobs: {},
    artifacts: {},
    memories: {},
    idempotency: {},
    replayGuards: {},
    rateLimits: {},
    metrics: emptyMetrics(),
    featureFlags: defaultFeatureFlags(),
    diagnostics: defaultDiagnosticsSnapshot(),
    audits: [],
  };
}

function defaultTargetState(
  target: TargetState['target'],
  artifactState: TargetState['artifactState'],
  updatedAt: string,
): TargetState {
  const status =
    artifactState === 'not_generated'
      ? 'not_generated'
      : artifactState === 'failed'
        ? 'failed'
        : 'ready';
  return {
    target,
    status,
    artifactState,
    updatedAt,
    errorCode: null,
    errorMessage: null,
    lastRegeneratedAt: null,
  };
}

function defaultTargetStates(input: {
  createdAt: string;
  hasDraft: boolean;
  hasMemory: boolean;
  cacheHit: boolean;
}) {
  const readyState = input.cacheHit ? 'cached' : 'ready';
  return {
    summary: defaultTargetState('summary', readyState, input.createdAt),
    action_items: defaultTargetState('action_items', readyState, input.createdAt),
    email_draft: defaultTargetState('email_draft', input.hasDraft ? readyState : 'not_generated', input.createdAt),
    memory: defaultTargetState('memory', input.hasMemory ? readyState : 'not_generated', input.createdAt),
  };
}

function normalizeArtifactBundle(bundle: Partial<ArtifactBundle> & { meetingId: string; transcriptHash: string }): ArtifactBundle {
  const legacyModel = (bundle as Partial<ArtifactBundle> & { model?: string }).model;
  const summaryShort = bundle.summaryShort ?? '';
  const createdAt = bundle.createdAt ?? nowIso();
  const overallStatus = bundle.overallStatus ?? (bundle.cacheHit ? 'cached_complete' : 'completed');
  const requestedTarget = bundle.requestedTarget ?? 'all';
  return {
    meetingId: bundle.meetingId,
    transcriptHash: bundle.transcriptHash,
    summaryShort,
    summaryFull: bundle.summaryFull ?? summaryShort,
    executiveBullets:
      bundle.executiveBullets && bundle.executiveBullets.length > 0
        ? bundle.executiveBullets
        : summaryShort
          ? [summaryShort]
          : [],
    sectionSummaries: bundle.sectionSummaries ?? [],
    highlights: bundle.highlights ?? [],
    decisions: bundle.decisions ?? [],
    actionItems: bundle.actionItems ?? [],
    risks: bundle.risks ?? [],
    followUps: bundle.followUps ?? [],
    emailDraft: bundle.emailDraft ?? null,
    extractionModel: bundle.extractionModel ?? legacyModel ?? 'gpt-4o-mini',
    synthesisModel: bundle.synthesisModel ?? legacyModel ?? 'gpt-4o-mini',
    promptVersion: bundle.promptVersion ?? 'phase3-synthesis-v1',
    cacheHit: bundle.cacheHit ?? false,
    createdAt,
    tokenEstimate: bundle.tokenEstimate ?? 0,
    extractionTokenEstimate: bundle.extractionTokenEstimate ?? bundle.tokenEstimate ?? 0,
    synthesisTokenEstimate: bundle.synthesisTokenEstimate ?? 0,
    costEstimate: bundle.costEstimate ?? 0,
    artifactHash: bundle.artifactHash,
    memoryStatus: bundle.memoryStatus ?? 'missing',
    embeddingModel: bundle.embeddingModel ?? null,
    embeddingVersion: bundle.embeddingVersion ?? null,
    memoryLastUpdatedAt: bundle.memoryLastUpdatedAt ?? null,
    relatedMeetings: bundle.relatedMeetings ?? [],
    memoryContextUsedCount: bundle.memoryContextUsedCount ?? 0,
    overallStatus,
    requestedTarget,
    targetStates:
      bundle.targetStates ??
      defaultTargetStates({
        createdAt,
        hasDraft: Boolean(bundle.emailDraft),
        hasMemory: (bundle.memoryStatus ?? 'missing') === 'ready',
        cacheHit: bundle.cacheHit ?? false,
      }),
    failure: bundle.failure ?? {
      failedStage: null,
      failedTarget: null,
      errorCode: null,
      errorMessage: null,
      partialOutputAvailable: false,
      retryable: false,
      userMessage: null,
      correlationId: null,
    },
    costSnapshot: bundle.costSnapshot ?? {
      approximateTotalCost: bundle.costEstimate ?? 0,
      cacheHit: bundle.cacheHit ?? false,
      extractionModel: bundle.extractionModel ?? legacyModel ?? 'gpt-4o-mini',
      synthesisModel: bundle.synthesisModel ?? legacyModel ?? 'gpt-4o-mini',
      embeddingModel: bundle.embeddingModel ?? null,
    },
    lastRun: bundle.lastRun ?? {
      requestedTarget,
      startedAt: createdAt,
      completedAt: createdAt,
      updatedAt: createdAt,
    },
    gatewayHealth: bundle.gatewayHealth ?? 'healthy',
    rolloutMode: bundle.rolloutMode ?? 'normal',
    capabilities: bundle.capabilities ?? undefined,
    diagnosticsSummary: bundle.diagnosticsSummary ?? undefined,
    rateLimitPolicy: bundle.rateLimitPolicy ?? undefined,
    idempotencyEnabled: bundle.idempotencyEnabled ?? true,
    acceptedPolicyState: bundle.acceptedPolicyState ?? null,
    diagnostics: bundle.diagnostics ?? null,
  };
}

function normalizeJob(job: JobRecord): JobRecord {
  const overallStatus =
    job.overallStatus ??
    (job.cacheHit
      ? 'cached_complete'
      : job.status === 'failed'
        ? 'failed'
        : job.status === 'completed'
          ? 'completed'
          : job.status);
  return {
    ...job,
    requestedTarget: job.requestedTarget ?? 'all',
    overallStatus,
    summaryStatus:
      job.summaryStatus ??
      (job.status === 'failed' ? 'failed' : job.status === 'completed' ? 'ready' : job.status === 'processing' ? 'processing' : 'queued'),
    tasksStatus:
      job.tasksStatus ??
      (job.status === 'failed' ? 'failed' : job.status === 'completed' ? 'ready' : job.status === 'processing' ? 'processing' : 'queued'),
    draftStatus:
      job.draftStatus ??
      (job.status === 'failed'
        ? 'failed'
        : job.status === 'completed'
          ? 'not_generated'
          : job.status === 'processing'
            ? 'processing'
            : 'not_generated'),
    memoryStatus:
      job.memoryStatus ?? (job.status === 'completed' ? 'ready' : job.status === 'failed' ? 'failed' : 'queued'),
    failedStage: job.failedStage ?? null,
    failedTarget: job.failedTarget ?? null,
    partialOutputAvailable: job.partialOutputAvailable ?? false,
    correlationId: job.correlationId ?? null,
    retryable: job.retryable ?? false,
    userMessage: job.userMessage ?? null,
    gatewayHealth: job.gatewayHealth ?? 'healthy',
    rolloutMode: job.rolloutMode ?? 'normal',
    idempotentReuse: job.idempotentReuse ?? false,
    acceptedPolicyState: job.acceptedPolicyState ?? null,
  };
}

function normalizeMemoryRecord(
  record: Partial<MeetingMemoryRecord> & { meetingId: string; artifactHash: string },
): MeetingMemoryRecord {
  const timestamp = nowIso();
  return {
    meetingId: record.meetingId,
    artifactHash: record.artifactHash,
    embeddingModel: record.embeddingModel ?? 'text-embedding-3-small',
    embeddingVersion: record.embeddingVersion ?? 'phase4-memory-v1',
    vector: Array.isArray(record.vector) ? record.vector : [],
    memoryDocument: record.memoryDocument ?? '',
    memorySummary: record.memorySummary ?? '',
    title: record.title ?? 'Meeting',
    startTime: record.startTime ?? null,
    tags: record.tags ?? [],
    createdAt: record.createdAt ?? timestamp,
    updatedAt: record.updatedAt ?? timestamp,
  };
}

function isExpired(isoString: string) {
  return new Date(isoString).getTime() <= Date.now();
}

export class Store {
  private data: StoreData;
  private readonly dataDir: string;
  private readonly storePath: string;
  private readonly persistEnabled: boolean;

  constructor(options: StoreOptions = {}) {
    this.dataDir = options.dataDir ?? path.resolve(process.cwd(), 'data');
    this.storePath = options.storePath ?? path.join(this.dataDir, 'store.json');
    this.persistEnabled = options.persist ?? true;
    this.data = this.load();
  }

  private load(): StoreData {
    if (!this.persistEnabled) {
      return emptyStore();
    }

    fs.mkdirSync(this.dataDir, { recursive: true });

    if (!fs.existsSync(this.storePath)) {
      const seed = emptyStore();
      fs.writeFileSync(this.storePath, JSON.stringify(seed, null, 2), 'utf8');
      return seed;
    }

    try {
      const raw = fs.readFileSync(this.storePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      return {
        devices: parsed.devices ?? {},
        jobs: Object.fromEntries(
          Object.entries(parsed.jobs ?? {}).map(([jobId, value]) => [jobId, normalizeJob(value as JobRecord)]),
        ),
        meetingJobs: parsed.meetingJobs ?? {},
        artifacts: Object.fromEntries(
          Object.entries(parsed.artifacts ?? {}).map(([meetingId, value]) => [
            meetingId,
            normalizeArtifactBundle(value as Partial<ArtifactBundle> & { meetingId: string; transcriptHash: string }),
          ]),
        ),
        memories: Object.fromEntries(
          Object.entries(parsed.memories ?? {}).map(([meetingId, value]) => [
            meetingId,
            normalizeMemoryRecord(value as Partial<MeetingMemoryRecord> & { meetingId: string; artifactHash: string }),
          ]),
        ),
        idempotency: parsed.idempotency ?? {},
        replayGuards: parsed.replayGuards ?? {},
        rateLimits: parsed.rateLimits ?? {},
        metrics: parsed.metrics ?? emptyMetrics(),
        featureFlags: {
          ...defaultFeatureFlags(),
          ...(parsed.featureFlags ?? {}),
          updatedAt: parsed.featureFlags?.updatedAt ?? nowIso(),
        },
        diagnostics: {
          ...defaultDiagnosticsSnapshot(),
          ...(parsed.diagnostics ?? {}),
          updatedAt: parsed.diagnostics?.updatedAt ?? nowIso(),
        },
        audits: parsed.audits ?? [],
      };
    } catch {
      const seed = emptyStore();
      fs.writeFileSync(this.storePath, JSON.stringify(seed, null, 2), 'utf8');
      return seed;
    }
  }

  private persist() {
    if (!this.persistEnabled) {
      return;
    }
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.storePath, JSON.stringify(this.data, null, 2), 'utf8');
  }

  private cleanupVolatileState() {
    let dirty = false;
    for (const [key, value] of Object.entries(this.data.rateLimits)) {
      if (isExpired(value.resetAt)) {
        delete this.data.rateLimits[key];
        dirty = true;
      }
    }
    for (const [key, value] of Object.entries(this.data.idempotency)) {
      if (isExpired(value.expiresAt)) {
        delete this.data.idempotency[key];
        dirty = true;
      }
    }
    for (const [key, value] of Object.entries(this.data.replayGuards)) {
      if (isExpired(value.expiresAt)) {
        delete this.data.replayGuards[key];
        dirty = true;
      }
    }
    if (dirty) {
      this.persist();
    }
  }

  upsertDevice(record: DeviceRecord) {
    this.data.devices[record.deviceId] = record;
    this.persist();
  }

  getDevice(deviceId: string): DeviceRecord | null {
    return this.data.devices[deviceId] ?? null;
  }

  findDeviceByRefreshTokenHash(tokenHash: string): DeviceRecord | null {
    for (const device of Object.values(this.data.devices)) {
      if (device.refreshTokenHash === tokenHash) {
        return device;
      }
    }
    return null;
  }

  upsertJob(job: JobRecord) {
    this.data.jobs[job.jobId] = normalizeJob(job);
    this.data.meetingJobs[job.meetingId] = job.jobId;
    this.persist();
  }

  getJob(jobId: string): JobRecord | null {
    return this.data.jobs[jobId] ?? null;
  }

  getJobByMeeting(meetingId: string): JobRecord | null {
    const jobId = this.data.meetingJobs[meetingId];
    if (!jobId) {
      return null;
    }
    return this.data.jobs[jobId] ?? null;
  }

  upsertArtifacts(bundle: ArtifactBundle) {
    this.data.artifacts[bundle.meetingId] = normalizeArtifactBundle(bundle);
    this.persist();
  }

  getArtifacts(meetingId: string): ArtifactBundle | null {
    return this.data.artifacts[meetingId] ?? null;
  }

  upsertMemory(record: MeetingMemoryRecord) {
    this.data.memories[record.meetingId] = normalizeMemoryRecord(record);
    this.persist();
  }

  getMemory(meetingId: string): MeetingMemoryRecord | null {
    return this.data.memories[meetingId] ?? null;
  }

  getAllMemories(): MeetingMemoryRecord[] {
    return Object.values(this.data.memories);
  }

  getFeatureFlags(): FeatureFlags {
    return this.data.featureFlags;
  }

  setFeatureFlags(flags: Partial<FeatureFlags>) {
    this.data.featureFlags = {
      ...this.data.featureFlags,
      ...flags,
      updatedAt: nowIso(),
    };
    this.recordAuditEvent('feature_flags_updated', 'Gateway feature flags updated', {
      rolloutMode: this.data.featureFlags.rolloutMode,
    });
    this.persist();
  }

  getGatewayHealth(): GatewayHealth {
    if (!process.env.OPENAI_API_KEY?.trim()) {
      return 'blocked';
    }
    if (this.data.featureFlags.rolloutMode === 'blocked') {
      return 'blocked';
    }
    if (this.data.featureFlags.rolloutMode === 'degraded' || this.data.featureFlags.rolloutMode === 'read_only_results') {
      return 'degraded';
    }
    return this.data.diagnostics.gatewayHealth ?? 'healthy';
  }

  getDiagnosticsSummary(): DiagnosticsSummary {
    const counters = this.data.metrics.counters;
    const completed = counters.completed_jobs ?? 0;
    const failed = counters.failed_jobs ?? 0;
    const partial = counters.partial_failures ?? 0;
    const queueHealth =
      failed > completed && failed > 0
        ? 'degraded'
        : partial > completed && partial > 0
          ? 'busy'
          : 'normal';
    return {
      recentCriticalErrors: failed,
      recentWarnings: partial + (counters.feature_flag_denials ?? 0),
      queueHealth,
      lastPolicySync: counters.last_policy_sync_at
        ? new Date(Number(counters.last_policy_sync_at)).toISOString()
        : this.data.diagnostics.updatedAt,
      featureFlagDenials: counters.feature_flag_denials ?? 0,
      rateLimitRejections: counters.rate_limit_rejections ?? 0,
      quotaRejections: counters.quota_rejections ?? 0,
    };
  }

  touchPolicySync() {
    this.data.metrics.counters.last_policy_sync_at = Date.now();
    this.recordAuditEvent('policy_sync', 'Gateway policy was refreshed');
    this.persist();
  }

  setDiagnosticsSnapshot(snapshot: Partial<DiagnosticsSnapshot>) {
    this.data.diagnostics = {
      ...this.data.diagnostics,
      ...snapshot,
      updatedAt: nowIso(),
    };
    this.persist();
  }

  incrementMetric(name: string, amount = 1) {
    this.data.metrics.counters[name] = (this.data.metrics.counters[name] ?? 0) + amount;
    this.data.metrics.updatedAt = nowIso();
    this.persist();
  }

  recordModelUsage(model: string | null | undefined, target: string, estimatedCost = 0) {
    if (!model) {
      return;
    }
    const key = `${target}:${model}`;
    const current = this.data.metrics.modelUsage[key] ?? { count: 0, estimatedCost: 0 };
    this.data.metrics.modelUsage[key] = {
      count: current.count + 1,
      estimatedCost: Number((current.estimatedCost + estimatedCost).toFixed(4)),
    };
    this.data.metrics.updatedAt = nowIso();
    this.persist();
  }

  recordAuditEvent(type: string, message: string, metadata?: Record<string, unknown>) {
    const event: AuditEvent = {
      id: crypto.randomUUID(),
      type,
      message,
      createdAt: nowIso(),
      metadata: metadata ?? null,
    };
    this.data.audits = [...this.data.audits.slice(-199), event];
    this.persist();
  }

  consumeRateLimit(key: string, windowSeconds: number, maxRequests: number) {
    this.cleanupVolatileState();
    const now = Date.now();
    const current = this.data.rateLimits[key];
    if (!current || new Date(current.resetAt).getTime() <= now) {
      const counter: RateLimitCounter = {
        key,
        count: 1,
        resetAt: new Date(now + windowSeconds * 1000).toISOString(),
      };
      this.data.rateLimits[key] = counter;
      this.persist();
      return { allowed: true, count: 1, resetAt: counter.resetAt };
    }

    current.count += 1;
    this.data.rateLimits[key] = current;
    if (current.count > maxRequests) {
      this.incrementMetric('rate_limit_rejections');
      this.recordAuditEvent('rate_limited', 'Gateway rate limit rejected a request', { key, count: current.count });
      this.persist();
      return { allowed: false, count: current.count, resetAt: current.resetAt };
    }

    this.persist();
    return { allowed: true, count: current.count, resetAt: current.resetAt };
  }

  getIdempotencyRecord(key: string): IdempotencyRecord | null {
    this.cleanupVolatileState();
    const record = this.data.idempotency[key];
    if (!record || isExpired(record.expiresAt)) {
      return null;
    }
    return record;
  }

  upsertIdempotencyRecord(record: IdempotencyRecord) {
    this.data.idempotency[record.key] = record;
    this.persist();
  }

  touchReplayGuard(key: string, windowSeconds: number) {
    this.cleanupVolatileState();
    const existing = this.data.replayGuards[key];
    const now = nowIso();
    if (!existing) {
      const record: ReplayGuardRecord = {
        key,
        count: 1,
        firstSeenAt: now,
        lastSeenAt: now,
        expiresAt: new Date(Date.now() + windowSeconds * 1000).toISOString(),
      };
      this.data.replayGuards[key] = record;
      this.persist();
      return record;
    }

    existing.count += 1;
    existing.lastSeenAt = now;
    this.data.replayGuards[key] = existing;
    this.persist();
    return existing;
  }
}
