import fs from 'node:fs';
import path from 'node:path';
import type { ArtifactBundle, DeviceRecord, JobRecord, MeetingMemoryRecord, StoreData } from '../types.js';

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
    createdAt: bundle.createdAt ?? new Date().toISOString(),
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
        jobs: parsed.jobs ?? {},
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
