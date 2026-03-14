export type DeviceRecord = {
  deviceId: string;
  platform: string;
  appVersion: string;
  refreshTokenHash: string;
  refreshTokenExpiresAt: string;
  refreshTokenIssuedAt: string;
  lastSeenAt: string;
};

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed';
export type JobStage = 'queued' | 'validating' | 'awaiting_analysis' | 'complete' | 'failed';

export type JobRecord = {
  jobId: string;
  meetingId: string;
  transcriptHash: string;
  status: JobStatus;
  stage: JobStage;
  acceptedAt: string;
  updatedAt: string;
  cacheHit: boolean;
  errorCode?: string;
  transcriptText?: string;
  title: string;
  tags: string[];
  participants: string[];
  startTime?: string | null;
  endTime?: string | null;
  chunkCount: number;
  speakerCount: number;
};

export type StoreData = {
  devices: Record<string, DeviceRecord>;
  jobs: Record<string, JobRecord>;
  meetingJobs: Record<string, string>;
};

export type GatewayPolicy = {
  mode: 'server_managed';
  provider: 'openai';
  post_meeting_only: true;
  allowed_chat_models: string[];
  allowed_embedding_models: string[];
  features: string[];
  cost_mode: string;
  regenerate_enabled: true;
  gateway_status: 'ready' | 'missing_openai_key';
};
