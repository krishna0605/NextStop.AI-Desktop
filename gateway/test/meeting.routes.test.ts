import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGatewayApp } from '../src/app.js';
import { Store } from '../src/lib/store.js';
import { issueAccessToken } from '../src/lib/tokens.js';
import type { ArtifactBundle, JobRecord, RegenerateTarget } from '../src/types.js';
import { artifactFixture, jobFixture, linkedMeetingsFixture } from './fixtures.js';

class FakeQueue {
  public submit = vi.fn((payload: any) => {
    const job = jobFixture({
      meetingId: payload.meetingId,
      transcriptHash: payload.transcriptHash,
      linkedMeetings: payload.linkedMeetings,
      status: 'queued',
      stage: 'queued',
      overallStatus: 'queued',
      summaryStatus: 'queued',
      tasksStatus: 'queued',
      draftStatus: 'not_generated',
      memoryStatus: 'queued',
    });
    this.jobs.set(job.jobId, job);
    this.jobsByMeeting.set(job.meetingId, job);
    return job;
  });

  public get = vi.fn((jobId: string) => this.jobs.get(jobId) ?? null);

  public getArtifacts = vi.fn((meetingId: string) => this.artifacts.get(meetingId) ?? null);

  public regenerate = vi.fn((meetingId: string, target: RegenerateTarget) => {
    const job = jobFixture({
      meetingId,
      requestedTarget: target,
      status: 'queued',
      stage: 'queued',
      overallStatus: 'queued',
      summaryStatus: target === 'summary' || target === 'all' ? 'queued' : 'ready',
      tasksStatus: target === 'action_items' || target === 'all' ? 'queued' : 'ready',
      draftStatus: target === 'email_draft' ? 'queued' : 'ready',
      memoryStatus: 'ready',
    });
    this.jobs.set(job.jobId, job);
    this.jobsByMeeting.set(job.meetingId, job);
    return job;
  });

  public generateEmailDraft = vi.fn((meetingId: string) => {
    const artifact = this.artifacts.get(meetingId);
    return artifact?.emailDraft ? artifact : null;
  });

  public rebuildMemory = vi.fn((meetingId: string) => {
    const artifact = this.artifacts.get(meetingId);
    return artifact ?? null;
  });

  public getRelatedMeetings = vi.fn(async (meetingId: string) => this.artifacts.get(meetingId) ?? null);

  public readonly jobs = new Map<string, JobRecord>();
  public readonly jobsByMeeting = new Map<string, JobRecord>();
  public readonly artifacts = new Map<string, ArtifactBundle>();
}

describe('gateway meeting routes', () => {
  beforeEach(() => {
    process.env.AI_GATEWAY_JWT_SECRET = 'test-secret';
    process.env.OPENAI_API_KEY = 'test-openai-key';
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    delete process.env.AI_GATEWAY_JWT_SECRET;
    delete process.env.OPENAI_API_KEY;
    delete process.env.NODE_ENV;
  });

  function buildAuthorizedApp() {
    const store = new Store({ persist: false });
    const queue = new FakeQueue();
    const app = buildGatewayApp({
      store,
      queue,
      logger: false,
      shouldBypassLocalRateLimit: false,
    });
    const token = issueAccessToken('device-1', '1.0.0', 'windows');
    return { app, store, queue, token };
  }

  const analyzePayload = {
    meeting_id: 'meeting-123',
    title: 'Weekly Product Sync',
    tags: ['Product'],
    participants: ['Alicia', 'Jordan'],
    start_time: '2026-03-15T10:30:00.000Z',
    end_time: '2026-03-15T11:00:00.000Z',
    transcript_text: 'Alicia: We need to finalize the checklist.',
    transcript_hash: 'hash-123',
    chunk_count: 24,
    speaker_count: 4,
    linked_meetings: [
      {
        meeting_id: 'meeting-linked',
        title: 'Previous Weekly Product Sync',
        start_time: '2026-03-08T10:30:00.000Z',
        similarity_score: 1,
        match_reason: 'Explicitly linked before recording',
        snippet_summary: 'Previous risks and owners were reviewed here.',
        snippet_decisions: ['Keep rollout timing unchanged'],
        snippet_risks: ['Waiting on QA sign-off'],
        snippet_follow_ups: ['Bring final checklist to next sync'],
      },
    ],
  };

  it('returns the health envelope', async () => {
    const { app } = buildAuthorizedApp();
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      ok: true,
      service: 'nextstop-ai-gateway',
      gateway_health: 'healthy',
      rollout_mode: 'normal',
    });

    await app.close();
  });

  it('rejects policy requests without auth', async () => {
    const { app } = buildAuthorizedApp();
    const response = await app.inject({ method: 'GET', url: '/v1/ai/policy' });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      error_code: 'auth_invalid',
      retryable: true,
    });

    await app.close();
  });

  it('validates analyze request payloads', async () => {
    const { app, token } = buildAuthorizedApp();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/meetings/analyze',
      headers: { authorization: `Bearer ${token}` },
      payload: { title: 'Missing required fields' },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error_code: 'invalid_request',
    });

    await app.close();
  });

  it('queues analysis and forwards linked meeting context', async () => {
    const { app, token, queue } = buildAuthorizedApp();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/meetings/analyze',
      headers: { authorization: `Bearer ${token}` },
      payload: analyzePayload,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'queued',
      stage: 'queued',
      idempotent_reuse: false,
    });
    expect(queue.submit).toHaveBeenCalledTimes(1);
    expect(queue.submit.mock.calls[0][0].linkedMeetings).toHaveLength(1);
    expect(queue.submit.mock.calls[0][0].linkedMeetings[0]).toMatchObject({
      meetingId: 'meeting-linked',
      matchReason: 'Explicitly linked before recording',
    });

    await app.close();
  });

  it('reuses idempotent analyze requests', async () => {
    const { app, token, queue } = buildAuthorizedApp();

    await app.inject({
      method: 'POST',
      url: '/v1/meetings/analyze',
      headers: { authorization: `Bearer ${token}` },
      payload: analyzePayload,
    });

    const secondResponse = await app.inject({
      method: 'POST',
      url: '/v1/meetings/analyze',
      headers: { authorization: `Bearer ${token}` },
      payload: analyzePayload,
    });

    expect(secondResponse.statusCode).toBe(200);
    expect(secondResponse.json()).toMatchObject({
      idempotent_reuse: true,
    });
    expect(queue.submit).toHaveBeenCalledTimes(1);

    await app.close();
  });

  it('returns job status snapshots', async () => {
    const { app, token, queue } = buildAuthorizedApp();
    const job = jobFixture({ status: 'processing', stage: 'synthesizing', overallStatus: 'processing' });
    queue.jobs.set(job.jobId, job);

    const response = await app.inject({
      method: 'GET',
      url: `/v1/meetings/analyze/${job.jobId}`,
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      job_id: job.jobId,
      overall_status: 'processing',
      stage: 'synthesizing',
    });

    await app.close();
  });

  it('returns a full artifact bundle', async () => {
    const { app, token, queue } = buildAuthorizedApp();
    const artifact = artifactFixture();
    queue.artifacts.set(artifact.meetingId, artifact);

    const response = await app.inject({
      method: 'GET',
      url: `/v1/meetings/${artifact.meetingId}/artifacts`,
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.meeting_id).toBe(artifact.meetingId);
    expect(body.summary_short).toBe(artifact.summaryShort);
    expect(body.summary_full).toBe(artifact.summaryFull);
    expect(body.action_items[0].description).toBe('Finalize launch checklist');
    expect(body.related_meetings[0].meetingId).toBe('meeting-linked');
    expect(body.meta.extraction_model).toBe('gpt-4o-mini');
    expect(body.meta.synthesis_model).toBe('gpt-4o-mini');

    await app.close();
  });

  it('enforces capability flags for targeted regeneration', async () => {
    const { app, token, store, queue } = buildAuthorizedApp();
    queue.artifacts.set('meeting-123', artifactFixture());
    queue.jobsByMeeting.set('meeting-123', jobFixture());
    store.upsertJob(jobFixture());
    store.setFeatureFlags({ summaryEnabled: false });

    const response = await app.inject({
      method: 'POST',
      url: '/v1/meetings/meeting-123/regenerate',
      headers: { authorization: `Bearer ${token}` },
      payload: { target: 'summary' },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      error_code: 'feature_disabled',
      failed_target: 'summary',
    });

    await app.close();
  });

  it('returns a typed email draft error when draft artifacts are unavailable', async () => {
    const { app, token, queue } = buildAuthorizedApp();
    queue.generateEmailDraft.mockResolvedValueOnce(null);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/meetings/meeting-123/email-draft',
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      error_code: 'email_draft_not_available',
      failed_target: 'email_draft',
    });

    await app.close();
  });

  it('returns memory rebuild and related meeting payloads', async () => {
    const { app, token, queue } = buildAuthorizedApp();
    const artifact = artifactFixture({
      relatedMeetings: linkedMeetingsFixture(),
    });
    queue.artifacts.set(artifact.meetingId, artifact);

    const embedResponse = await app.inject({
      method: 'POST',
      url: `/v1/meetings/${artifact.meetingId}/embed`,
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });

    expect(embedResponse.statusCode).toBe(200);
    const embedBody = embedResponse.json();
    expect(embedBody.meeting_id).toBe(artifact.meetingId);
    expect(embedBody.memory_status).toBe('ready');
    expect(embedBody.related_meetings[0].meetingId).toBe('meeting-linked');

    const relatedResponse = await app.inject({
      method: 'GET',
      url: `/v1/meetings/${artifact.meetingId}/related`,
      headers: { authorization: `Bearer ${token}` },
    });

    expect(relatedResponse.statusCode).toBe(200);
    const relatedBody = relatedResponse.json();
    expect(relatedBody.meeting_id).toBe(artifact.meetingId);
    expect(relatedBody.related_meetings[0].meetingId).toBe('meeting-linked');

    await app.close();
  });
});
