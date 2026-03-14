import crypto from 'node:crypto';
import type { JobRecord, JobStage, JobStatus } from '../types.js';
import { Store } from './store.js';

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

export class QueueManager {
  constructor(private readonly store: Store) {}

  submit(job: MeetingSubmission): JobRecord {
    const existing = this.store.getJobByMeeting(job.meetingId);
    if (existing && existing.transcriptHash === job.transcriptHash) {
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
    this.advance(record.jobId, 'processing', 'validating', 300);
    this.advance(record.jobId, 'processing', 'awaiting_analysis', 1200);
    this.advance(record.jobId, 'completed', 'complete', 2200);

    return record;
  }

  get(jobId: string): JobRecord | null {
    return this.store.getJob(jobId);
  }

  private advance(jobId: string, status: JobStatus, stage: JobStage, delayMs: number) {
    setTimeout(() => {
      const existing = this.store.getJob(jobId);
      if (!existing || existing.status === 'failed' || existing.status === 'completed') {
        return;
      }

      const next: JobRecord = {
        ...existing,
        status,
        stage,
        updatedAt: new Date().toISOString(),
      };
      this.store.upsertJob(next);
    }, delayMs);
  }
}
