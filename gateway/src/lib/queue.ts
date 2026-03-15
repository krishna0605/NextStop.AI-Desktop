import crypto from 'node:crypto';
import {
  buildArtifactFromResults,
  buildSynthesisContextMeetings,
  findRelatedMeetings,
  generateMeetingEmailDraft,
  generateMeetingEmbedding,
  prepareMeetingMemory,
  runExtraction,
  runSynthesis,
} from './openai.js';
import { Store } from './store.js';
import type {
  AiArtifactState,
  AiOverallStatus,
  AiTargetStatus,
  ArtifactBundle,
  JobRecord,
  JobStage,
  JobStatus,
  MeetingMemoryRecord,
  RegenerateTarget,
  RelatedMeeting,
  TargetState,
} from '../types.js';

type MeetingSubmission = {
  meetingId: string;
  title: string;
  tags: string[];
  participants: string[];
  linkedMeetings?: RelatedMeeting[];
  transcriptText: string;
  transcriptHash: string;
  startTime?: string | null;
  endTime?: string | null;
  chunkCount: number;
  speakerCount: number;
};

type SubmitOptions = {
  force?: boolean;
};

export class QueueManager {
  constructor(private readonly store: Store) {}

  private nowIso() {
    return new Date().toISOString();
  }

  private hasPartialOutput(meetingId: string) {
    const bundle = this.store.getArtifacts(meetingId);
    return Boolean(
      bundle &&
        (
          bundle.summaryShort ||
          bundle.summaryFull ||
          bundle.actionItems.length > 0 ||
          bundle.decisions.length > 0 ||
          bundle.risks.length > 0 ||
          bundle.followUps.length > 0
        ),
    );
  }

  private cloneTargetStates(bundle?: ArtifactBundle | null, timestamp = this.nowIso()): Record<string, TargetState> {
    const states = bundle?.targetStates ?? {};
    return {
      summary: states.summary ?? {
        target: 'summary',
        status: bundle ? 'ready' : 'idle',
        artifactState: bundle ? (bundle.cacheHit ? 'cached' : 'ready') : 'not_generated',
        updatedAt: timestamp,
        errorCode: null,
        errorMessage: null,
        lastRegeneratedAt: null,
      },
      action_items: states.action_items ?? {
        target: 'action_items',
        status: bundle ? 'ready' : 'idle',
        artifactState: bundle ? (bundle.cacheHit ? 'cached' : 'ready') : 'not_generated',
        updatedAt: timestamp,
        errorCode: null,
        errorMessage: null,
        lastRegeneratedAt: null,
      },
      email_draft: states.email_draft ?? {
        target: 'email_draft',
        status: bundle?.emailDraft ? 'ready' : 'not_generated',
        artifactState: bundle?.emailDraft ? (bundle.cacheHit ? 'cached' : 'ready') : 'not_generated',
        updatedAt: timestamp,
        errorCode: null,
        errorMessage: null,
        lastRegeneratedAt: null,
      },
      memory: states.memory ?? {
        target: 'memory',
        status: bundle?.memoryStatus === 'ready' ? 'ready' : 'not_generated',
        artifactState: bundle?.memoryStatus === 'ready' ? (bundle.cacheHit ? 'cached' : 'ready') : 'not_generated',
        updatedAt: timestamp,
        errorCode: null,
        errorMessage: null,
        lastRegeneratedAt: null,
      },
    };
  }

  private setTargetState(
    states: Record<string, TargetState>,
    target: keyof typeof states,
    status: AiTargetStatus,
    artifactState: AiArtifactState,
    patch: Partial<TargetState> = {},
  ) {
    const existing = states[target];
    states[target] = {
      ...existing,
      status,
      artifactState,
      updatedAt: patch.updatedAt ?? this.nowIso(),
      errorCode: patch.errorCode ?? null,
      errorMessage: patch.errorMessage ?? null,
      lastRegeneratedAt: patch.lastRegeneratedAt ?? existing.lastRegeneratedAt ?? null,
    };
  }

  private inferOverallStatus(status: JobStatus, requestedTarget: RegenerateTarget, partialOutputAvailable: boolean): AiOverallStatus {
    if (status === 'queued') {
      return 'queued';
    }
    if (status === 'processing') {
      return 'processing';
    }
    if (status === 'completed') {
      return requestedTarget === 'all' ? 'completed' : 'completed';
    }
    if (status === 'failed' && partialOutputAvailable) {
      return 'partial_failure';
    }
    return 'failed';
  }

  private classifyFailure(error: unknown): { errorCode: string; errorMessage: string; internalDetail: string; retryable: boolean } {
    const message = error instanceof Error ? error.message : String(error);
    const normalized = message.toLowerCase();

    if (normalized.includes('timeout')) {
      return {
        errorCode: 'provider_timeout',
        errorMessage: 'The AI provider timed out while processing this meeting. Please retry.',
        internalDetail: message,
        retryable: true,
      };
    }
    if (normalized.includes('model_not_found') || normalized.includes('does not have access to model')) {
      return {
        errorCode: 'model_not_allowed',
        errorMessage: 'The configured AI model is not available for this project. Please update the gateway policy.',
        internalDetail: message,
        retryable: false,
      };
    }
    if (normalized.includes('invalid json') || normalized.includes('invalid model output')) {
      return {
        errorCode: 'invalid_model_output',
        errorMessage: 'The AI provider returned an invalid structured response. Please retry.',
        internalDetail: message,
        retryable: true,
      };
    }
    if (normalized.includes('transcript') && normalized.includes('missing')) {
      return {
        errorCode: 'transcript_missing',
        errorMessage: 'No transcript is available for this meeting yet.',
        internalDetail: message,
        retryable: false,
      };
    }

    return {
      errorCode: 'gateway_unavailable',
      errorMessage: 'The AI gateway could not complete this request right now. Please retry shortly.',
      internalDetail: message,
      retryable: true,
    };
  }

  private createFailureState(
    bundle: ArtifactBundle,
    target: keyof ReturnType<QueueManager['cloneTargetStates']>,
    job: JobRecord,
    errorCode: string,
    errorMessage: string,
  ): ArtifactBundle {
    const targetStates = this.cloneTargetStates(bundle);
    this.setTargetState(targetStates, target, 'failed', 'failed', {
      errorCode,
      errorMessage,
      updatedAt: this.nowIso(),
    });

    return {
      ...bundle,
      overallStatus: 'partial_failure',
      requestedTarget: job.requestedTarget ?? 'all',
      targetStates,
      failure: {
        failedStage: job.stage,
        failedTarget: job.requestedTarget ?? (target as RegenerateTarget | 'memory'),
        errorCode,
        errorMessage,
        partialOutputAvailable: true,
        retryable: true,
        userMessage: errorMessage,
        correlationId: job.correlationId ?? null,
      },
      lastRun: {
        requestedTarget: job.requestedTarget ?? 'all',
        startedAt: job.acceptedAt,
        completedAt: null,
        updatedAt: this.nowIso(),
      },
    };
  }

  private finalizeBundle(
    bundle: ArtifactBundle,
    job: JobRecord,
    overrides: Partial<ArtifactBundle> = {},
  ): ArtifactBundle {
    const now = this.nowIso();
    const nextBundle: ArtifactBundle = {
      ...bundle,
      ...overrides,
      requestedTarget: overrides.requestedTarget ?? job.requestedTarget ?? 'all',
      overallStatus: overrides.overallStatus ?? 'completed',
      failure: overrides.failure ?? {
        failedStage: null,
        failedTarget: null,
        errorCode: null,
        errorMessage: null,
        partialOutputAvailable: true,
        retryable: true,
        userMessage: null,
        correlationId: job.correlationId ?? null,
      },
      costSnapshot: overrides.costSnapshot ?? {
        approximateTotalCost: overrides.costEstimate ?? bundle.costEstimate,
        cacheHit: overrides.cacheHit ?? bundle.cacheHit,
        extractionModel: overrides.extractionModel ?? bundle.extractionModel,
        synthesisModel: overrides.synthesisModel ?? bundle.synthesisModel,
        embeddingModel: overrides.embeddingModel ?? bundle.embeddingModel ?? null,
      },
      lastRun: overrides.lastRun ?? {
        requestedTarget: overrides.requestedTarget ?? job.requestedTarget ?? 'all',
        startedAt: job.acceptedAt,
        completedAt: now,
        updatedAt: now,
      },
      createdAt: overrides.createdAt ?? now,
    };
    return nextBundle;
  }

  private relatedMeetingCandidates(currentMeetingId: string) {
    return this.store
      .getAllMemories()
      .map((memory) => {
        const artifact = this.store.getArtifacts(memory.meetingId);
        if (!artifact || memory.meetingId === currentMeetingId) {
          return null;
        }
        return { memory, artifact };
      })
      .filter((item): item is { memory: MeetingMemoryRecord; artifact: ArtifactBundle } => Boolean(item));
  }

  private async ensureMemory(
    bundle: ArtifactBundle,
    metadata: { title: string; startTime?: string | null; tags: string[] },
    force = false,
  ): Promise<MeetingMemoryRecord> {
    const prepared = prepareMeetingMemory(bundle);
    const existing = this.store.getMemory(bundle.meetingId);
    if (!force && existing && existing.artifactHash === prepared.artifactHash && existing.vector.length > 0) {
      return existing;
    }

    const embedding = await generateMeetingEmbedding(prepared.memoryDocument);
    const now = new Date().toISOString();
    const record: MeetingMemoryRecord = {
      meetingId: bundle.meetingId,
      artifactHash: prepared.artifactHash,
      embeddingModel: embedding.model,
      embeddingVersion: 'phase4-memory-v1',
      vector: embedding.vector,
      memoryDocument: prepared.memoryDocument,
      memorySummary: prepared.memorySummary,
      title: metadata.title,
      startTime: metadata.startTime ?? null,
      tags: metadata.tags,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.store.upsertMemory(record);
    return record;
  }

  private relatedMeetingsForMemory(
    meetingId: string,
    currentMemory: MeetingMemoryRecord,
    tags: string[],
  ): RelatedMeeting[] {
    return findRelatedMeetings(
      meetingId,
      currentMemory.vector,
      tags,
      this.relatedMeetingCandidates(meetingId),
    );
  }

  private attachMemoryMetadata(
    bundle: ArtifactBundle,
    memory: MeetingMemoryRecord | null,
    relatedMeetings: RelatedMeeting[],
  ): ArtifactBundle {
    const targetStates = this.cloneTargetStates(bundle);
    this.setTargetState(
      targetStates,
      'memory',
      memory ? 'ready' : 'not_generated',
      memory ? (bundle.cacheHit ? 'cached' : 'ready') : 'not_generated',
      {
        updatedAt: memory?.updatedAt ?? this.nowIso(),
      },
    );
    return {
      ...bundle,
      artifactHash: memory?.artifactHash ?? bundle.artifactHash,
      memoryStatus: memory ? 'ready' : 'missing',
      embeddingModel: memory?.embeddingModel ?? null,
      embeddingVersion: memory?.embeddingVersion ?? null,
      memoryLastUpdatedAt: memory?.updatedAt ?? null,
      relatedMeetings,
      memoryContextUsedCount: bundle.memoryContextUsedCount ?? relatedMeetings.length,
      targetStates,
      costSnapshot: {
        approximateTotalCost: bundle.costEstimate,
        cacheHit: bundle.cacheHit,
        extractionModel: bundle.extractionModel,
        synthesisModel: bundle.synthesisModel,
        embeddingModel: memory?.embeddingModel ?? bundle.embeddingModel ?? null,
      },
      lastRun: bundle.lastRun ?? {
        requestedTarget: bundle.requestedTarget ?? 'all',
        startedAt: bundle.createdAt,
        completedAt: bundle.createdAt,
        updatedAt: this.nowIso(),
      },
    };
  }

  submit(job: MeetingSubmission, options: SubmitOptions & { target?: RegenerateTarget } = {}): JobRecord {
    const existing = this.store.getJobByMeeting(job.meetingId);
    const cachedArtifacts = this.store.getArtifacts(job.meetingId);
    const requestedTarget = options.target ?? 'all';
    if (
      !options.force &&
      existing &&
      existing.transcriptHash === job.transcriptHash &&
      existing.status === 'completed' &&
      cachedArtifacts &&
      cachedArtifacts.transcriptHash === job.transcriptHash
    ) {
      const cached: JobRecord = {
        ...existing,
        cacheHit: true,
        updatedAt: this.nowIso(),
        requestedTarget,
        overallStatus: 'cached_complete',
      };
      this.store.upsertJob(cached);
      this.store.incrementMetric('accepted_jobs');
      this.store.incrementMetric('cache_hits');
      return cached;
    }

    const now = this.nowIso();
    const record: JobRecord = {
      jobId: crypto.randomUUID(),
      meetingId: job.meetingId,
      transcriptHash: job.transcriptHash,
      status: 'queued',
      stage: 'queued',
      acceptedAt: now,
      updatedAt: now,
      cacheHit: false,
      transcriptText: job.transcriptText,
      title: job.title,
      tags: job.tags,
      participants: job.participants,
      linkedMeetings: job.linkedMeetings ?? [],
      startTime: job.startTime,
      endTime: job.endTime,
      chunkCount: job.chunkCount,
      speakerCount: job.speakerCount,
      requestedTarget,
      overallStatus: 'queued',
      summaryStatus: requestedTarget === 'summary' || requestedTarget === 'all' ? 'queued' : 'ready',
      tasksStatus: requestedTarget === 'action_items' || requestedTarget === 'all' ? 'queued' : 'ready',
      draftStatus: requestedTarget === 'email_draft' ? 'queued' : 'not_generated',
      memoryStatus: requestedTarget === 'all' ? 'queued' : (cachedArtifacts?.memoryStatus === 'ready' ? 'ready' : 'not_generated'),
      failedStage: null,
      failedTarget: null,
      partialOutputAvailable: Boolean(cachedArtifacts),
    };

    this.store.upsertJob(record);
    this.store.incrementMetric('accepted_jobs');
    void this.process(record.jobId);
    return record;
  }

  regenerate(meetingId: string, target: RegenerateTarget = 'all'): JobRecord | null {
    const existing = this.store.getJobByMeeting(meetingId);
    if (!existing?.transcriptText?.trim()) {
      return null;
    }

    return this.submit(
      {
        meetingId: existing.meetingId,
        title: existing.title,
        tags: existing.tags,
        participants: existing.participants,
        linkedMeetings: existing.linkedMeetings ?? [],
        transcriptText: existing.transcriptText,
        transcriptHash: existing.transcriptHash,
        startTime: existing.startTime,
        endTime: existing.endTime,
        chunkCount: existing.chunkCount,
        speakerCount: existing.speakerCount,
      },
      { force: true, target },
    );
  }

  get(jobId: string): JobRecord | null {
    return this.store.getJob(jobId);
  }

  getArtifacts(meetingId: string): ArtifactBundle | null {
    const bundle = this.store.getArtifacts(meetingId);
    if (!bundle) {
      return null;
    }

    const memory = this.store.getMemory(meetingId);
    const relatedMeetings =
      memory ? this.relatedMeetingsForMemory(meetingId, memory, this.store.getJobByMeeting(meetingId)?.tags ?? []) : [];
    const nextBundle = this.attachMemoryMetadata(bundle, memory, relatedMeetings);
    if (JSON.stringify(nextBundle) !== JSON.stringify(bundle)) {
      this.store.upsertArtifacts(nextBundle);
    }
    return nextBundle;
  }

  async rebuildMemory(meetingId: string): Promise<ArtifactBundle | null> {
    const job = this.store.getJobByMeeting(meetingId);
    const bundle = this.store.getArtifacts(meetingId);
    if (!job || !bundle) {
      return null;
    }

    const memory = await this.ensureMemory(bundle, {
      title: job.title,
      startTime: job.startTime,
      tags: job.tags,
    }, true);
    const relatedMeetings = this.relatedMeetingsForMemory(meetingId, memory, job.tags);
    const nextBundle = this.attachMemoryMetadata(bundle, memory, relatedMeetings);
    this.store.upsertArtifacts(nextBundle);
    return nextBundle;
  }

  async getRelatedMeetings(meetingId: string): Promise<ArtifactBundle | null> {
    const bundle = this.store.getArtifacts(meetingId);
    if (!bundle) {
      return null;
    }

    let memory = this.store.getMemory(meetingId);
    const job = this.store.getJobByMeeting(meetingId);
    if (!memory && job) {
      memory = await this.ensureMemory(bundle, {
        title: job.title,
        startTime: job.startTime,
        tags: job.tags,
      });
    }

    const relatedMeetings =
      memory && job ? this.relatedMeetingsForMemory(meetingId, memory, job.tags) : [];
    const nextBundle = this.attachMemoryMetadata(bundle, memory ?? null, relatedMeetings);
    this.store.upsertArtifacts(nextBundle);
    return nextBundle;
  }

  private extractionFromBundle(bundle: ArtifactBundle) {
    return {
      summary_short: bundle.summaryShort,
      section_summaries: bundle.sectionSummaries.map((item) => ({
        index: item.index,
        heading: item.heading,
        summary: item.summary,
      })),
      highlights: bundle.highlights.map((item) => ({
        text: item.text,
        label: item.label,
      })),
      decisions: bundle.decisions.map((item) => ({
        text: item.text,
        confidence: item.confidence,
      })),
      action_items: bundle.actionItems.map((item) => ({
        description: item.description,
        assignee: item.assignee,
        due_date: item.dueDate,
        confidence: item.confidence,
      })),
      risks: bundle.risks.map((item) => ({
        text: item.text,
        confidence: item.confidence,
      })),
      follow_ups: bundle.followUps.map((item) => ({
        text: item.text,
        confidence: item.confidence,
      })),
      meta: {
        model: bundle.extractionModel,
        prompt_version: bundle.promptVersion,
      },
    };
  }

  private async runSummaryRegeneration(job: JobRecord, bundle: ArtifactBundle) {
    const targetStates = this.cloneTargetStates(bundle);
    this.setTargetState(targetStates, 'summary', 'processing', 'regenerated');
    const relatedBundle = await this.getRelatedMeetings(job.meetingId);
    const sourceBundle = relatedBundle ?? bundle;
    const synthesis = await runSynthesis(
      {
        meetingId: job.meetingId,
        transcriptHash: job.transcriptHash,
        title: job.title,
        tags: job.tags,
        participants: job.participants,
        startTime: job.startTime,
        endTime: job.endTime,
        transcriptText: job.transcriptText ?? '',
        chunkCount: job.chunkCount,
        speakerCount: job.speakerCount,
      },
      this.extractionFromBundle(sourceBundle),
      sourceBundle.extractionModel,
      false,
      buildSynthesisContextMeetings(sourceBundle.relatedMeetings ?? []),
    );

    const now = this.nowIso();
    this.setTargetState(targetStates, 'summary', 'ready', 'regenerated', {
      updatedAt: now,
      lastRegeneratedAt: now,
    });

    const nextCost = bundle.costEstimate;

    return this.finalizeBundle({
      ...sourceBundle,
      summaryShort: synthesis.result.summary_short,
      summaryFull: synthesis.result.summary_full,
      executiveBullets: synthesis.result.executive_bullets,
      synthesisModel: synthesis.model,
      promptVersion: synthesis.result.meta.prompt_version,
      createdAt: now,
      tokenEstimate: sourceBundle.tokenEstimate,
      synthesisTokenEstimate: sourceBundle.synthesisTokenEstimate,
      costEstimate: nextCost,
      targetStates,
      requestedTarget: 'summary',
    }, job, {
      requestedTarget: 'summary',
      costEstimate: nextCost,
      costSnapshot: {
        approximateTotalCost: nextCost,
        cacheHit: false,
        extractionModel: sourceBundle.extractionModel,
        synthesisModel: synthesis.model,
        embeddingModel: sourceBundle.embeddingModel ?? null,
      },
      targetStates,
    });
  }

  private async runActionItemsRegeneration(job: JobRecord, bundle: ArtifactBundle) {
    const targetStates = this.cloneTargetStates(bundle);
    this.setTargetState(targetStates, 'action_items', 'processing', 'regenerated');
    const extraction = await runExtraction({
      meetingId: job.meetingId,
      transcriptHash: job.transcriptHash,
      title: job.title,
      tags: job.tags,
      participants: job.participants,
      startTime: job.startTime,
      endTime: job.endTime,
      transcriptText: job.transcriptText ?? '',
      chunkCount: job.chunkCount,
      speakerCount: job.speakerCount,
    });

    const now = this.nowIso();
    this.setTargetState(targetStates, 'action_items', 'ready', 'regenerated', {
      updatedAt: now,
      lastRegeneratedAt: now,
    });
    const nextCost = bundle.costEstimate;
    return this.finalizeBundle({
      ...bundle,
      actionItems: extraction.result.action_items.map((item) => ({
        description: item.description,
        assignee: item.assignee,
        dueDate: item.due_date,
        confidence: item.confidence,
      })),
      extractionModel: extraction.model,
      tokenEstimate: bundle.tokenEstimate,
      extractionTokenEstimate: bundle.extractionTokenEstimate,
      costEstimate: nextCost,
      createdAt: now,
      targetStates,
      requestedTarget: 'action_items',
    }, job, {
      requestedTarget: 'action_items',
      costEstimate: nextCost,
      costSnapshot: {
        approximateTotalCost: nextCost,
        cacheHit: false,
        extractionModel: extraction.model,
        synthesisModel: bundle.synthesisModel,
        embeddingModel: bundle.embeddingModel ?? null,
      },
      targetStates,
    });
  }

  async generateEmailDraft(meetingId: string): Promise<ArtifactBundle | null> {
    const existing = this.store.getJobByMeeting(meetingId);
    const bundle = this.getArtifacts(meetingId);
    if (!existing?.transcriptText?.trim() || !bundle) {
      return null;
    }

    const draftStates = this.cloneTargetStates(bundle);
    this.setTargetState(draftStates, 'email_draft', 'processing', 'regenerated');
    const stageUpdated = this.update(existing.jobId, 'processing', 'drafting', {
      extractionModel: bundle.extractionModel,
      synthesisModel: bundle.synthesisModel,
      promptVersion: bundle.promptVersion,
      tokenEstimate: bundle.tokenEstimate,
      extractionTokenEstimate: bundle.extractionTokenEstimate,
      synthesisTokenEstimate: bundle.synthesisTokenEstimate,
      costEstimate: bundle.costEstimate,
      draftStatus: 'processing',
      errorCode: undefined,
      errorMessage: undefined,
    });
    if (!stageUpdated) {
      return null;
    }

    try {
      const relatedBundle = await this.getRelatedMeetings(meetingId);
      const sourceBundle = relatedBundle ?? bundle;
      const draftResult = await generateMeetingEmailDraft(
        {
          meetingId: existing.meetingId,
          transcriptHash: existing.transcriptHash,
          title: existing.title,
          tags: existing.tags,
          participants: existing.participants,
          startTime: existing.startTime,
          endTime: existing.endTime,
          transcriptText: existing.transcriptText ?? '',
          chunkCount: existing.chunkCount,
          speakerCount: existing.speakerCount,
        },
        sourceBundle,
      );

      const now = this.nowIso();
      const targetStates = this.cloneTargetStates(sourceBundle);
      this.setTargetState(targetStates, 'email_draft', 'ready', 'regenerated', {
        updatedAt: now,
        lastRegeneratedAt: now,
      });
      const nextCost = Number((sourceBundle.costEstimate + draftResult.costEstimate).toFixed(4));
      const nextBundle = this.finalizeBundle({
        ...sourceBundle,
        emailDraft: draftResult.emailDraft,
        synthesisModel: draftResult.synthesisModel,
        synthesisTokenEstimate: Math.max(sourceBundle.synthesisTokenEstimate, draftResult.synthesisTokenEstimate),
        tokenEstimate: sourceBundle.extractionTokenEstimate + Math.max(sourceBundle.synthesisTokenEstimate, draftResult.synthesisTokenEstimate),
        costEstimate: nextCost,
        createdAt: now,
        requestedTarget: 'email_draft',
        targetStates,
      }, existing, {
        requestedTarget: 'email_draft',
        costEstimate: nextCost,
        costSnapshot: {
          approximateTotalCost: nextCost,
          cacheHit: false,
          extractionModel: sourceBundle.extractionModel,
          synthesisModel: draftResult.synthesisModel,
          embeddingModel: sourceBundle.embeddingModel ?? null,
        },
        targetStates,
      });
      this.store.upsertArtifacts(nextBundle);
      this.update(existing.jobId, 'completed', 'complete', {
        synthesisModel: nextBundle.synthesisModel,
        tokenEstimate: nextBundle.tokenEstimate,
        extractionTokenEstimate: nextBundle.extractionTokenEstimate,
        synthesisTokenEstimate: nextBundle.synthesisTokenEstimate,
        costEstimate: nextBundle.costEstimate,
        requestedTarget: 'email_draft',
        draftStatus: 'ready',
        overallStatus: 'completed',
        failedStage: null,
        failedTarget: null,
        partialOutputAvailable: true,
        errorCode: undefined,
        errorMessage: undefined,
      });
      this.store.incrementMetric('completed_jobs');
      this.store.recordModelUsage(nextBundle.synthesisModel, 'email_draft', draftResult.costEstimate);
      return nextBundle;
    } catch (error) {
      const failure = this.classifyFailure(error);
      const failedBundle = this.createFailureState(bundle, 'email_draft', existing, failure.errorCode, failure.errorMessage);
      this.store.upsertArtifacts(failedBundle);
      this.fail(existing.jobId, failure.errorCode, failure.errorMessage, failure.internalDetail, {
        draftStatus: 'failed',
        failedStage: 'drafting',
        failedTarget: 'email_draft',
        partialOutputAvailable: true,
      });
      return null;
    }
  }

  private update(jobId: string, status: JobStatus, stage: JobStage, patch: Partial<JobRecord> = {}) {
    const existing = this.store.getJob(jobId);
    if (!existing) {
      return null;
    }

    const requestedTarget = patch.requestedTarget ?? existing.requestedTarget ?? 'all';
    const partialOutputAvailable =
      patch.partialOutputAvailable ?? existing.partialOutputAvailable ?? this.hasPartialOutput(existing.meetingId);
    const next: JobRecord = {
      ...existing,
      ...patch,
      status,
      stage,
      requestedTarget,
      overallStatus: patch.overallStatus ?? this.inferOverallStatus(status, requestedTarget, partialOutputAvailable),
      partialOutputAvailable,
      updatedAt: this.nowIso(),
    };
    this.store.upsertJob(next);
    return next;
  }

  private fail(
    jobId: string,
    errorCode: string,
    errorMessage: string,
    internalDetail?: string,
    patch: Partial<JobRecord> = {},
  ) {
    const existing = this.store.getJob(jobId);
    const partialOutputAvailable = patch.partialOutputAvailable ?? this.hasPartialOutput(existing?.meetingId ?? '');
    this.update(jobId, 'failed', 'failed', {
      errorCode,
      errorMessage,
      cacheHit: false,
      partialOutputAvailable,
      overallStatus: partialOutputAvailable ? 'partial_failure' : 'failed',
      failedStage: patch.failedStage ?? 'failed',
      failedTarget: patch.failedTarget ?? existing?.requestedTarget ?? 'all',
      ...patch,
    });
    const refreshed = this.store.getJob(jobId);
    if (refreshed) {
      this.store.upsertJob({
        ...refreshed,
        status: 'failed',
        stage: 'failed',
        updatedAt: this.nowIso(),
        errorCode,
        errorMessage,
        cacheHit: false,
        overallStatus: partialOutputAvailable ? 'partial_failure' : 'failed',
        partialOutputAvailable,
      });
    }
    this.store.incrementMetric(partialOutputAvailable ? 'partial_failures' : 'failed_jobs');
    console.error(`[AI Gateway] ${jobId} failed: ${errorCode} - ${internalDetail ?? errorMessage}`);
  }

  private async process(jobId: string) {
    const queued = this.update(jobId, 'processing', 'validating');
    if (!queued) {
      return;
    }

    if (!queued.transcriptText?.trim()) {
      this.fail(jobId, 'transcript_missing', 'No transcript is available for extraction', undefined, {
        failedStage: 'validating',
      });
      return;
    }

    try {
      if (queued.requestedTarget === 'summary' || queued.requestedTarget === 'action_items') {
        const existingBundle = this.store.getArtifacts(queued.meetingId);
        if (!existingBundle) {
          this.fail(jobId, 'artifact_not_found', 'No existing artifacts are available for targeted regeneration', undefined, {
            failedStage: 'validating',
            failedTarget: queued.requestedTarget,
          });
          return;
        }

        const targetBundle =
          queued.requestedTarget === 'summary'
            ? await this.runSummaryRegeneration(queued, existingBundle)
            : await this.runActionItemsRegeneration(queued, existingBundle);
        this.store.upsertArtifacts(targetBundle);
        this.update(jobId, 'completed', 'complete', {
          cacheHit: false,
          requestedTarget: queued.requestedTarget,
          overallStatus: 'completed',
          summaryStatus: targetBundle.targetStates?.summary?.status === 'ready' ? 'ready' : queued.summaryStatus,
          tasksStatus: targetBundle.targetStates?.action_items?.status === 'ready' ? 'ready' : queued.tasksStatus,
          draftStatus: targetBundle.targetStates?.email_draft?.status ?? queued.draftStatus,
          memoryStatus: targetBundle.targetStates?.memory?.status ?? queued.memoryStatus,
          extractionModel: targetBundle.extractionModel,
          synthesisModel: targetBundle.synthesisModel,
          promptVersion: targetBundle.promptVersion,
          tokenEstimate: targetBundle.tokenEstimate,
          extractionTokenEstimate: targetBundle.extractionTokenEstimate,
          synthesisTokenEstimate: targetBundle.synthesisTokenEstimate,
          costEstimate: targetBundle.costEstimate,
          errorCode: undefined,
          errorMessage: undefined,
          failedStage: null,
          failedTarget: null,
          partialOutputAvailable: true,
        });
        this.store.incrementMetric('completed_jobs');
        this.store.recordModelUsage(targetBundle.extractionModel, queued.requestedTarget ?? 'all', targetBundle.costEstimate);
        this.store.recordModelUsage(targetBundle.synthesisModel, 'summary', targetBundle.costEstimate);
        return;
      }

      const normalizing = this.update(jobId, 'processing', 'normalizing');
      if (!normalizing) {
        return;
      }

      const extracting = this.update(jobId, 'processing', 'extracting');
      if (!extracting) {
        return;
      }

      const extraction = await runExtraction({
        meetingId: extracting.meetingId,
        transcriptHash: extracting.transcriptHash,
        title: extracting.title,
        tags: extracting.tags,
        participants: extracting.participants,
        linkedMeetings: extracting.linkedMeetings ?? [],
        startTime: extracting.startTime,
        endTime: extracting.endTime,
        transcriptText: extracting.transcriptText ?? '',
        chunkCount: extracting.chunkCount,
        speakerCount: extracting.speakerCount,
      });

      this.update(jobId, 'processing', 'synthesizing');
      const extractionSeed = buildArtifactFromResults(
        {
          meetingId: extracting.meetingId,
          transcriptHash: extracting.transcriptHash,
          title: extracting.title,
          tags: extracting.tags,
          participants: extracting.participants,
          linkedMeetings: extracting.linkedMeetings ?? [],
          startTime: extracting.startTime,
          endTime: extracting.endTime,
          transcriptText: extracting.transcriptText ?? '',
          chunkCount: extracting.chunkCount,
          speakerCount: extracting.speakerCount,
        },
        extraction.result,
        extraction.model,
        {
          summary_short: extraction.result.summary_short,
          summary_full: extraction.result.summary_short,
          executive_bullets: extraction.result.summary_short ? [extraction.result.summary_short] : [],
          email_draft: null,
          meta: {
            extraction_model: extraction.model,
            synthesis_model: extraction.model,
            prompt_version: 'phase4-synthesis-seed',
          },
        },
        extraction.model,
        false,
        [],
      );
      const queryEmbedding = await generateMeetingEmbedding(prepareMeetingMemory(extractionSeed).memoryDocument);
      const explicitLinkedMeetings = buildSynthesisContextMeetings(extracting.linkedMeetings ?? []);
      const semanticRelatedMeetings = buildSynthesisContextMeetings(
        findRelatedMeetings(
          extracting.meetingId,
          queryEmbedding.vector,
          extracting.tags,
          this.relatedMeetingCandidates(extracting.meetingId),
        ),
      );
      const relatedMeetings = [...explicitLinkedMeetings];
      for (const candidate of semanticRelatedMeetings) {
        if (!relatedMeetings.some((existing) => existing.meetingId === candidate.meetingId)) {
          relatedMeetings.push(candidate);
        }
      }

      const synthesis = await runSynthesis(
        {
          meetingId: extracting.meetingId,
          transcriptHash: extracting.transcriptHash,
          title: extracting.title,
          tags: extracting.tags,
          participants: extracting.participants,
          linkedMeetings: extracting.linkedMeetings ?? [],
          startTime: extracting.startTime,
          endTime: extracting.endTime,
          transcriptText: extracting.transcriptText ?? '',
          chunkCount: extracting.chunkCount,
          speakerCount: extracting.speakerCount,
        },
        extraction.result,
        extraction.model,
        false,
        relatedMeetings,
      );

      const artifacts = buildArtifactFromResults(
        {
          meetingId: extracting.meetingId,
          transcriptHash: extracting.transcriptHash,
          title: extracting.title,
          tags: extracting.tags,
          participants: extracting.participants,
          linkedMeetings: extracting.linkedMeetings ?? [],
          startTime: extracting.startTime,
          endTime: extracting.endTime,
          transcriptText: extracting.transcriptText ?? '',
          chunkCount: extracting.chunkCount,
          speakerCount: extracting.speakerCount,
        },
        extraction.result,
        extraction.model,
        synthesis.result,
        synthesis.model,
        false,
        relatedMeetings,
      );
      const initialTargetStates = this.cloneTargetStates(undefined, this.nowIso());
      this.setTargetState(initialTargetStates, 'summary', 'ready', 'ready');
      this.setTargetState(initialTargetStates, 'action_items', 'ready', 'ready');
      this.setTargetState(initialTargetStates, 'email_draft', 'not_generated', 'not_generated');

      this.update(jobId, 'processing', 'embedding');
      const memory = await this.ensureMemory(artifacts, {
        title: extracting.title,
        startTime: extracting.startTime,
        tags: extracting.tags,
      });
      const hydratedArtifacts = this.attachMemoryMetadata(
        {
          ...artifacts,
          requestedTarget: 'all',
          overallStatus: 'completed',
          targetStates: initialTargetStates,
          failure: {
            failedStage: null,
            failedTarget: null,
            errorCode: null,
            errorMessage: null,
            partialOutputAvailable: true,
          },
        },
        memory,
        this.relatedMeetingsForMemory(extracting.meetingId, memory, extracting.tags),
      );

      const persisting = this.update(jobId, 'processing', 'persisting', {
        extractionModel: hydratedArtifacts.extractionModel,
        synthesisModel: hydratedArtifacts.synthesisModel,
        promptVersion: hydratedArtifacts.promptVersion,
        tokenEstimate: hydratedArtifacts.tokenEstimate,
        extractionTokenEstimate: hydratedArtifacts.extractionTokenEstimate,
        synthesisTokenEstimate: hydratedArtifacts.synthesisTokenEstimate,
        costEstimate: hydratedArtifacts.costEstimate,
      });
      if (!persisting) {
        return;
      }

      this.store.upsertArtifacts(hydratedArtifacts);
      this.update(jobId, 'completed', 'complete', {
        cacheHit: false,
        extractionModel: hydratedArtifacts.extractionModel,
        synthesisModel: hydratedArtifacts.synthesisModel,
        promptVersion: hydratedArtifacts.promptVersion,
        tokenEstimate: hydratedArtifacts.tokenEstimate,
        extractionTokenEstimate: hydratedArtifacts.extractionTokenEstimate,
        synthesisTokenEstimate: hydratedArtifacts.synthesisTokenEstimate,
        costEstimate: hydratedArtifacts.costEstimate,
        requestedTarget: 'all',
        overallStatus: hydratedArtifacts.overallStatus,
        summaryStatus: hydratedArtifacts.targetStates?.summary?.status ?? 'ready',
        tasksStatus: hydratedArtifacts.targetStates?.action_items?.status ?? 'ready',
        draftStatus: hydratedArtifacts.targetStates?.email_draft?.status ?? 'not_generated',
        memoryStatus: hydratedArtifacts.targetStates?.memory?.status ?? 'ready',
        errorCode: undefined,
        errorMessage: undefined,
        failedStage: null,
        failedTarget: null,
        partialOutputAvailable: true,
      });
      this.store.incrementMetric('completed_jobs');
      this.store.recordModelUsage(hydratedArtifacts.extractionModel, 'analysis', hydratedArtifacts.costEstimate);
      this.store.recordModelUsage(hydratedArtifacts.synthesisModel, 'summary', hydratedArtifacts.costEstimate);
      this.store.recordModelUsage(hydratedArtifacts.embeddingModel, 'memory', hydratedArtifacts.costEstimate);
    } catch (error) {
      const failure = this.classifyFailure(error);
      const existingBundle = this.store.getArtifacts(queued.meetingId);
      if (existingBundle) {
        const failedTarget =
          queued.requestedTarget === 'summary'
            ? 'summary'
            : queued.requestedTarget === 'action_items'
              ? 'action_items'
              : queued.requestedTarget === 'email_draft'
                ? 'email_draft'
                : 'summary';
        const failedBundle = this.createFailureState(
          existingBundle,
          failedTarget,
          queued,
          failure.errorCode,
          failure.errorMessage,
        );
        this.store.upsertArtifacts(failedBundle);
      }
      this.fail(jobId, failure.errorCode, failure.errorMessage, failure.internalDetail, {
        failedStage: this.store.getJob(jobId)?.stage ?? 'failed',
      });
    }
  }
}
