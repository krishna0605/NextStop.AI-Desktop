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
  ArtifactBundle,
  JobRecord,
  JobStage,
  JobStatus,
  MeetingMemoryRecord,
  RelatedMeeting,
} from '../types.js';

type MeetingSubmission = {
  meetingId: string;
  title: string;
  tags: string[];
  participants: string[];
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

type RegenerateTarget = 'all' | 'summary' | 'email_draft';

export class QueueManager {
  constructor(private readonly store: Store) {}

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
    return {
      ...bundle,
      artifactHash: memory?.artifactHash ?? bundle.artifactHash,
      memoryStatus: memory ? 'ready' : 'missing',
      embeddingModel: memory?.embeddingModel ?? null,
      embeddingVersion: memory?.embeddingVersion ?? null,
      memoryLastUpdatedAt: memory?.updatedAt ?? null,
      relatedMeetings,
      memoryContextUsedCount: bundle.memoryContextUsedCount ?? relatedMeetings.length,
    };
  }

  submit(job: MeetingSubmission, options: SubmitOptions = {}): JobRecord {
    const existing = this.store.getJobByMeeting(job.meetingId);
    const cachedArtifacts = this.store.getArtifacts(job.meetingId);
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
        updatedAt: new Date().toISOString(),
      };
      this.store.upsertJob(cached);
      return cached;
    }

    const now = new Date().toISOString();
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
      startTime: job.startTime,
      endTime: job.endTime,
      chunkCount: job.chunkCount,
      speakerCount: job.speakerCount,
    };

    this.store.upsertJob(record);
    void this.process(record.jobId);
    return record;
  }

  regenerate(meetingId: string, target: RegenerateTarget = 'all'): JobRecord | null {
    if (target === 'email_draft') {
      return null;
    }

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
        transcriptText: existing.transcriptText,
        transcriptHash: existing.transcriptHash,
        startTime: existing.startTime,
        endTime: existing.endTime,
        chunkCount: existing.chunkCount,
        speakerCount: existing.speakerCount,
      },
      { force: true },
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

  async generateEmailDraft(meetingId: string): Promise<ArtifactBundle | null> {
    const existing = this.store.getJobByMeeting(meetingId);
    const bundle = this.getArtifacts(meetingId);
    if (!existing?.transcriptText?.trim() || !bundle) {
      return null;
    }

    const stageUpdated = this.update(existing.jobId, 'processing', 'drafting', {
      extractionModel: bundle.extractionModel,
      synthesisModel: bundle.synthesisModel,
      promptVersion: bundle.promptVersion,
      tokenEstimate: bundle.tokenEstimate,
      extractionTokenEstimate: bundle.extractionTokenEstimate,
      synthesisTokenEstimate: bundle.synthesisTokenEstimate,
      costEstimate: bundle.costEstimate,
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

      const nextBundle: ArtifactBundle = {
        ...sourceBundle,
        emailDraft: draftResult.emailDraft,
        synthesisModel: draftResult.synthesisModel,
        synthesisTokenEstimate: Math.max(sourceBundle.synthesisTokenEstimate, draftResult.synthesisTokenEstimate),
        tokenEstimate: sourceBundle.extractionTokenEstimate + Math.max(sourceBundle.synthesisTokenEstimate, draftResult.synthesisTokenEstimate),
        costEstimate: Number((sourceBundle.costEstimate + draftResult.costEstimate).toFixed(4)),
        createdAt: new Date().toISOString(),
      };
      this.store.upsertArtifacts(nextBundle);
      this.update(existing.jobId, 'completed', 'complete', {
        synthesisModel: nextBundle.synthesisModel,
        tokenEstimate: nextBundle.tokenEstimate,
        extractionTokenEstimate: nextBundle.extractionTokenEstimate,
        synthesisTokenEstimate: nextBundle.synthesisTokenEstimate,
        costEstimate: nextBundle.costEstimate,
        errorCode: undefined,
        errorMessage: undefined,
      });
      return nextBundle;
    } catch (error) {
      this.fail(existing.jobId, 'draft_failed', error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  private update(jobId: string, status: JobStatus, stage: JobStage, patch: Partial<JobRecord> = {}) {
    const existing = this.store.getJob(jobId);
    if (!existing) {
      return null;
    }

    const next: JobRecord = {
      ...existing,
      ...patch,
      status,
      stage,
      updatedAt: new Date().toISOString(),
    };
    this.store.upsertJob(next);
    return next;
  }

  private fail(jobId: string, errorCode: string, errorMessage: string) {
    this.update(jobId, 'failed', 'failed', {
      errorCode,
      errorMessage,
      cacheHit: false,
      promptVersion: undefined,
      extractionModel: undefined,
      synthesisModel: undefined,
      tokenEstimate: undefined,
      extractionTokenEstimate: undefined,
      synthesisTokenEstimate: undefined,
      costEstimate: undefined,
    });
    const existing = this.store.getJob(jobId);
    if (existing) {
      this.store.upsertJob({
        ...existing,
        status: 'failed',
        stage: 'failed',
        updatedAt: new Date().toISOString(),
        errorCode,
        errorMessage,
        cacheHit: false,
      });
    }
    console.error(`[AI Gateway] ${jobId} failed: ${errorCode} - ${errorMessage}`);
  }

  private async process(jobId: string) {
    const queued = this.update(jobId, 'processing', 'validating');
    if (!queued) {
      return;
    }

    if (!queued.transcriptText?.trim()) {
      this.fail(jobId, 'empty_transcript', 'No transcript is available for extraction');
      return;
    }

    try {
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
      const relatedMeetings = buildSynthesisContextMeetings(
        findRelatedMeetings(
          extracting.meetingId,
          queryEmbedding.vector,
          extracting.tags,
          this.relatedMeetingCandidates(extracting.meetingId),
        ),
      );

      const synthesis = await runSynthesis(
        {
          meetingId: extracting.meetingId,
          transcriptHash: extracting.transcriptHash,
          title: extracting.title,
          tags: extracting.tags,
          participants: extracting.participants,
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

      this.update(jobId, 'processing', 'embedding');
      const memory = await this.ensureMemory(artifacts, {
        title: extracting.title,
        startTime: extracting.startTime,
        tags: extracting.tags,
      });
      const hydratedArtifacts = this.attachMemoryMetadata(
        artifacts,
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
        errorCode: undefined,
        errorMessage: undefined,
      });
    } catch (error) {
      this.fail(jobId, 'extraction_failed', error instanceof Error ? error.message : String(error));
    }
  }
}
