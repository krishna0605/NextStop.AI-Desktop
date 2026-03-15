import fs from 'node:fs';
import path from 'node:path';
import type {
  AiOverallStatus,
  ArtifactBundle,
  DeviceRecord,
  JobRecord,
  MeetingMemoryRecord,
  StoreData,
  TargetState,
} from '../types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

function emptyStore(): StoreData {
  return {
    devices: {},
    jobs: {},
    meetingJobs: {},
    artifacts: {},
    memories: {},
  };
}

function normalizeArtifactBundle(bundle: Partial<ArtifactBundle> & { meetingId: string; transcriptHash: string; summaryShort?: string }): ArtifactBundle {
  const legacyModel = (bundle as Partial<ArtifactBundle> & { model?: string }).model;
  const summaryShort = bundle.summaryShort ?? '';
  const createdAt = bundle.createdAt ?? new Date().toISOString();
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
        overallStatus,
        requestedTarget,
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
  overallStatus: AiOverallStatus;
  requestedTarget: ArtifactBundle['requestedTarget'];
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

function normalizeJob(job: JobRecord): JobRecord {
  const overallStatus = job.overallStatus ?? (job.cacheHit ? 'cached_complete' : job.status === 'failed' ? 'failed' : job.status === 'completed' ? 'completed' : job.status);
  return {
    ...job,
    requestedTarget: job.requestedTarget ?? 'all',
    overallStatus,
    summaryStatus: job.summaryStatus ?? (job.status === 'failed' ? 'failed' : job.status === 'completed' ? 'ready' : job.status === 'processing' ? 'processing' : 'queued'),
    tasksStatus: job.tasksStatus ?? (job.status === 'failed' ? 'failed' : job.status === 'completed' ? 'ready' : job.status === 'processing' ? 'processing' : 'queued'),
    draftStatus:
      job.draftStatus ??
      (job.status === 'failed'
        ? 'failed'
        : job.status === 'completed'
          ? 'not_generated'
          : job.status === 'processing'
            ? 'processing'
            : 'not_generated'),
    memoryStatus: job.memoryStatus ?? (job.status === 'completed' ? 'ready' : job.status === 'failed' ? 'failed' : 'queued'),
    failedStage: job.failedStage ?? null,
    failedTarget: job.failedTarget ?? null,
    partialOutputAvailable: job.partialOutputAvailable ?? false,
  };
}

function normalizeMemoryRecord(
  record: Partial<MeetingMemoryRecord> & { meetingId: string; artifactHash: string },
): MeetingMemoryRecord {
  const timestamp = new Date().toISOString();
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

export class Store {
  private data: StoreData;

  constructor() {
    this.data = this.load();
  }

  private load(): StoreData {
    fs.mkdirSync(DATA_DIR, { recursive: true });

    if (!fs.existsSync(STORE_PATH)) {
      const seed = emptyStore();
      fs.writeFileSync(STORE_PATH, JSON.stringify(seed, null, 2), 'utf8');
      return seed;
    }

    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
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
      };
    } catch {
      const seed = emptyStore();
      fs.writeFileSync(STORE_PATH, JSON.stringify(seed, null, 2), 'utf8');
      return seed;
    }
  }

  private persist() {
    fs.writeFileSync(STORE_PATH, JSON.stringify(this.data, null, 2), 'utf8');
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
    this.data.jobs[job.jobId] = job;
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
    this.data.artifacts[bundle.meetingId] = bundle;
    this.persist();
  }

  getArtifacts(meetingId: string): ArtifactBundle | null {
    return this.data.artifacts[meetingId] ?? null;
  }

  upsertMemory(record: MeetingMemoryRecord) {
    this.data.memories[record.meetingId] = record;
    this.persist();
  }

  getMemory(meetingId: string): MeetingMemoryRecord | null {
    return this.data.memories[meetingId] ?? null;
  }

  getAllMemories(): MeetingMemoryRecord[] {
    return Object.values(this.data.memories);
  }
}
