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
export type RegenerateTarget = 'all' | 'summary' | 'action_items' | 'email_draft';
export type AiOverallStatus =
  | 'not_started'
  | 'queued'
  | 'processing'
  | 'completed'
  | 'partial_failure'
  | 'failed'
  | 'cached_complete';
export type AiArtifactState = 'ready' | 'cached' | 'regenerated' | 'failed' | 'not_generated';
export type AiTargetStatus = 'idle' | 'queued' | 'processing' | 'ready' | 'failed' | 'not_generated';
export type JobStage =
  | 'queued'
  | 'policy_check'
  | 'validating'
  | 'normalizing'
  | 'extracting'
  | 'synthesizing'
  | 'drafting'
  | 'embedding'
  | 'persisting'
  | 'complete'
  | 'failed';

export type GatewayHealth = 'healthy' | 'degraded' | 'blocked';
export type RolloutMode = 'normal' | 'degraded' | 'read_only_results' | 'blocked';
export type CapabilityKey =
  | 'analysis'
  | 'summary'
  | 'action_items'
  | 'email_draft'
  | 'memory'
  | 'premium_escalation';
export type GatewayErrorCode =
  | 'auth_invalid'
  | 'auth_expired'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'feature_disabled'
  | 'idempotency_conflict'
  | 'replay_rejected'
  | 'provider_timeout'
  | 'provider_unavailable'
  | 'model_not_allowed'
  | 'invalid_model_output'
  | 'memory_unavailable'
  | 'email_draft_not_available'
  | 'artifact_not_found'
  | 'transcript_missing'
  | 'target_not_supported'
  | 'gateway_degraded'
  | 'gateway_unavailable'
  | 'invalid_request'
  | 'missing_authorization'
  | 'invalid_access_token'
  | 'invalid_refresh_token'
  | 'refresh_token_expired'
  | 'missing_meeting_id'
  | 'missing_job_id'
  | 'job_not_found'
  | 'artifacts_not_found';

export type HighlightLabel =
  | 'important'
  | 'risk'
  | 'blocker'
  | 'follow_up'
  | 'decision';

export type SectionSummary = {
  index: number;
  heading: string;
  summary: string;
};

export type HighlightItem = {
  text: string;
  label: HighlightLabel;
};

export type DecisionItem = {
  text: string;
  confidence: number;
};

export type ActionItem = {
  description: string;
  assignee: string | null;
  dueDate: string | null;
  confidence: number;
};

export type RiskItem = {
  text: string;
  confidence: number;
};

export type FollowUpItem = {
  text: string;
  confidence: number;
};

export type EmailDraft = {
  subject: string;
  body: string;
};

export type MeetingMemoryStatus = 'missing' | 'building' | 'ready' | 'failed';

export type RelatedMeeting = {
  meetingId: string;
  title: string;
  startTime?: string | null;
  similarityScore: number;
  matchReason: string;
  snippetSummary: string;
  snippetDecisions: string[];
  snippetRisks: string[];
  snippetFollowUps: string[];
};

export type MeetingMemoryRecord = {
  meetingId: string;
  artifactHash: string;
  embeddingModel: string;
  embeddingVersion: string;
  vector: number[];
  memoryDocument: string;
  memorySummary: string;
  title: string;
  startTime?: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type TargetState = {
  target: Exclude<RegenerateTarget, 'all'> | 'memory';
  status: AiTargetStatus;
  artifactState: AiArtifactState;
  updatedAt: string;
  errorCode?: string | null;
  errorMessage?: string | null;
  lastRegeneratedAt?: string | null;
};

export type CapabilityState = {
  enabled: boolean;
  reason?: string | null;
  userMessage?: string | null;
};

export type DiagnosticsSummary = {
  recentCriticalErrors: number;
  recentWarnings: number;
  queueHealth: 'normal' | 'busy' | 'degraded';
  lastPolicySync: string;
  featureFlagDenials: number;
  rateLimitRejections: number;
  quotaRejections: number;
};

export type RateLimitPolicy = {
  window_seconds: number;
  max_requests: number;
  scope: 'device_or_ip_and_route';
};

export type AcceptedPolicyState = {
  gatewayHealth: GatewayHealth;
  rolloutMode: RolloutMode;
  requestedTarget: RegenerateTarget | 'memory';
  capabilities: Record<CapabilityKey, CapabilityState>;
  partialOutputBehavior: 'preserve';
};

export type FailureState = {
  failedStage?: JobStage | null;
  failedTarget?: RegenerateTarget | 'memory' | null;
  errorCode?: GatewayErrorCode | string | null;
  errorMessage?: string | null;
  partialOutputAvailable: boolean;
  retryable?: boolean;
  userMessage?: string | null;
  correlationId?: string | null;
};

export type CostSnapshot = {
  approximateTotalCost: number;
  cacheHit: boolean;
  extractionModel?: string | null;
  synthesisModel?: string | null;
  embeddingModel?: string | null;
};

export type LastRunState = {
  requestedTarget: RegenerateTarget;
  startedAt: string;
  completedAt?: string | null;
  updatedAt: string;
};

export type ArtifactDiagnostics = {
  correlationId?: string | null;
  retryable?: boolean;
  userMessage?: string | null;
  lastSuccessfulRunAt?: string | null;
};

export type ArtifactBundle = {
  meetingId: string;
  transcriptHash: string;
  artifactHash?: string;
  summaryShort: string;
  summaryFull: string;
  executiveBullets: string[];
  sectionSummaries: SectionSummary[];
  highlights: HighlightItem[];
  decisions: DecisionItem[];
  actionItems: ActionItem[];
  risks: RiskItem[];
  followUps: FollowUpItem[];
  emailDraft: EmailDraft | null;
  extractionModel: string;
  synthesisModel: string;
  promptVersion: string;
  cacheHit: boolean;
  createdAt: string;
  tokenEstimate: number;
  extractionTokenEstimate: number;
  synthesisTokenEstimate: number;
  costEstimate: number;
  memoryStatus?: MeetingMemoryStatus;
  embeddingModel?: string | null;
  embeddingVersion?: string | null;
  memoryLastUpdatedAt?: string | null;
  relatedMeetings?: RelatedMeeting[];
  memoryContextUsedCount?: number;
  overallStatus?: AiOverallStatus;
  requestedTarget?: RegenerateTarget;
  targetStates?: Record<string, TargetState>;
  failure?: FailureState;
  costSnapshot?: CostSnapshot;
  lastRun?: LastRunState;
  gatewayHealth?: GatewayHealth;
  rolloutMode?: RolloutMode;
  capabilities?: Record<CapabilityKey, CapabilityState>;
  diagnosticsSummary?: DiagnosticsSummary;
  rateLimitPolicy?: RateLimitPolicy;
  idempotencyEnabled?: boolean;
  acceptedPolicyState?: AcceptedPolicyState | null;
  diagnostics?: ArtifactDiagnostics | null;
};

export type JobRecord = {
  jobId: string;
  meetingId: string;
  transcriptHash: string;
  status: JobStatus;
  stage: JobStage;
  acceptedAt: string;
  updatedAt: string;
  cacheHit: boolean;
  errorCode?: GatewayErrorCode | string;
  errorMessage?: string;
  transcriptText?: string;
  title: string;
  tags: string[];
  participants: string[];
  linkedMeetings?: RelatedMeeting[];
  startTime?: string | null;
  endTime?: string | null;
  chunkCount: number;
  speakerCount: number;
  extractionModel?: string;
  synthesisModel?: string;
  promptVersion?: string;
  tokenEstimate?: number;
  extractionTokenEstimate?: number;
  synthesisTokenEstimate?: number;
  costEstimate?: number;
  requestedTarget?: RegenerateTarget;
  overallStatus?: AiOverallStatus;
  summaryStatus?: AiTargetStatus;
  tasksStatus?: AiTargetStatus;
  draftStatus?: AiTargetStatus;
  memoryStatus?: AiTargetStatus;
  failedStage?: JobStage | null;
  failedTarget?: RegenerateTarget | 'memory' | null;
  partialOutputAvailable?: boolean;
  correlationId?: string | null;
  retryable?: boolean;
  userMessage?: string | null;
  gatewayHealth?: GatewayHealth;
  rolloutMode?: RolloutMode;
  idempotentReuse?: boolean;
  acceptedPolicyState?: AcceptedPolicyState | null;
};

export type IdempotencyRecord = {
  key: string;
  meetingId: string;
  jobId: string;
  transcriptHash: string;
  requestedTarget: RegenerateTarget;
  promptVersion: string;
  modelRoute: string;
  correlationId: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
};

export type ReplayGuardRecord = {
  key: string;
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  expiresAt: string;
};

export type RateLimitCounter = {
  key: string;
  count: number;
  resetAt: string;
};

export type MetricsState = {
  counters: Record<string, number>;
  modelUsage: Record<string, { count: number; estimatedCost: number }>;
  updatedAt: string;
};

export type FeatureFlags = {
  analysisEnabled: boolean;
  summaryEnabled: boolean;
  tasksEnabled: boolean;
  draftEnabled: boolean;
  memoryEnabled: boolean;
  premiumEscalationEnabled: boolean;
  rolloutMode: RolloutMode;
  updatedAt: string;
};

export type DiagnosticsSnapshot = {
  gatewayHealth: GatewayHealth;
  message?: string | null;
  updatedAt: string;
};

export type AuditEvent = {
  id: string;
  type: string;
  message: string;
  createdAt: string;
  metadata?: Record<string, unknown> | null;
};

export type StoreData = {
  devices: Record<string, DeviceRecord>;
  jobs: Record<string, JobRecord>;
  meetingJobs: Record<string, string>;
  artifacts: Record<string, ArtifactBundle>;
  memories: Record<string, MeetingMemoryRecord>;
  idempotency: Record<string, IdempotencyRecord>;
  replayGuards: Record<string, ReplayGuardRecord>;
  rateLimits: Record<string, RateLimitCounter>;
  metrics: MetricsState;
  featureFlags: FeatureFlags;
  diagnostics: DiagnosticsSnapshot;
  audits: AuditEvent[];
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
  memory_enabled: true;
  embedding_model: string;
  memory_ui_surface: 'review';
  backfill_mode: 'progressive';
  allowed_regenerate_targets: RegenerateTarget[];
  default_extraction_model: string;
  default_synthesis_model: string;
  escalation_model: string;
  partial_output_behavior: 'preserve';
  gateway_health: GatewayHealth;
  rollout_mode: RolloutMode;
  capabilities: Record<CapabilityKey, CapabilityState>;
  diagnostics_summary: DiagnosticsSummary;
  rate_limit_policy: RateLimitPolicy;
  idempotency_enabled: boolean;
  ui_capabilities: {
    summary_regenerate: true;
    tasks_regenerate: true;
    draft_generate: true;
    memory_refresh: true;
    memory_rebuild: true;
  };
};
