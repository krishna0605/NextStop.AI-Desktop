import { Store } from './store.js';
import type {
  CapabilityKey,
  CapabilityState,
  FeatureFlags,
  GatewayHealth,
  GatewayPolicy,
  RolloutMode,
} from '../types.js';

function splitEnvList(name: string, fallback: string[]): string[] {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }

  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function withFallbacks(values: string[], fallbacks: string[]): string[] {
  return [...values, ...fallbacks].filter(
    (value, index, list) => Boolean(value) && list.indexOf(value) === index,
  );
}

function capabilityState(enabled: boolean, reason?: string, userMessage?: string): CapabilityState {
  return {
    enabled,
    reason: reason ?? null,
    userMessage: userMessage ?? null,
  };
}

function resolveGatewayHealth(flags: FeatureFlags): GatewayHealth {
  if (!process.env.OPENAI_API_KEY?.trim()) {
    return 'blocked';
  }
  if (flags.rolloutMode === 'blocked') {
    return 'blocked';
  }
  if (flags.rolloutMode === 'degraded' || flags.rolloutMode === 'read_only_results') {
    return 'degraded';
  }
  return 'healthy';
}

function resolveCapabilities(flags: FeatureFlags, gatewayHealth: GatewayHealth) {
  const blockedByHealth = gatewayHealth === 'blocked';
  const readonly = flags.rolloutMode === 'read_only_results';
  const makeState = (
    enabled: boolean,
    disabledReason: string,
    userMessage: string,
  ) => capabilityState(enabled && !blockedByHealth, blockedByHealth ? 'gateway_blocked' : disabledReason, blockedByHealth ? 'The AI gateway is currently blocked. Existing results remain available.' : userMessage);

  return {
    analysis: makeState(flags.analysisEnabled && !readonly, flags.analysisEnabled ? 'read_only_results' : 'analysis_disabled', flags.analysisEnabled ? 'Fresh AI analysis is temporarily paused while existing results remain available.' : 'New AI analysis is temporarily disabled by rollout policy.'),
    summary: makeState(flags.summaryEnabled && !readonly, flags.summaryEnabled ? 'read_only_results' : 'summary_disabled', flags.summaryEnabled ? 'Summary regeneration is temporarily paused while existing results remain available.' : 'Summary regeneration is temporarily disabled by rollout policy.'),
    action_items: makeState(flags.tasksEnabled && !readonly, flags.tasksEnabled ? 'read_only_results' : 'tasks_disabled', flags.tasksEnabled ? 'Task regeneration is temporarily paused while existing results remain available.' : 'Task regeneration is temporarily disabled by rollout policy.'),
    email_draft: makeState(flags.draftEnabled && !readonly, flags.draftEnabled ? 'read_only_results' : 'draft_disabled', flags.draftEnabled ? 'AI draft generation is temporarily paused. You can still use the fallback draft path.' : 'AI draft generation is temporarily disabled by rollout policy.'),
    memory: makeState(flags.memoryEnabled && !readonly, flags.memoryEnabled ? 'read_only_results' : 'memory_disabled', flags.memoryEnabled ? 'Meeting memory refresh is temporarily paused while existing context remains visible.' : 'Meeting memory is temporarily disabled by rollout policy.'),
    premium_escalation: capabilityState(
      flags.premiumEscalationEnabled,
      flags.premiumEscalationEnabled ? undefined : 'premium_escalation_disabled',
      flags.premiumEscalationEnabled ? undefined : 'Premium synthesis escalation is disabled.',
    ),
  } satisfies Record<CapabilityKey, CapabilityState>;
}

export function getGatewayPolicy(store?: Store): GatewayPolicy {
  const allowedChatModels = withFallbacks(
    splitEnvList('ALLOWED_CHAT_MODELS', ['gpt-4o-mini']),
    ['gpt-4o-mini', 'gpt-4o'],
  );
  const allowedEmbeddingModels = splitEnvList('ALLOWED_EMBEDDING_MODELS', ['text-embedding-3-small']);
  const embeddingModel = allowedEmbeddingModels[0] ?? 'text-embedding-3-small';
  const flags = store?.getFeatureFlags() ?? {
    analysisEnabled: true,
    summaryEnabled: true,
    tasksEnabled: true,
    draftEnabled: true,
    memoryEnabled: true,
    premiumEscalationEnabled: true,
    rolloutMode: 'normal' as RolloutMode,
    updatedAt: new Date().toISOString(),
  };
  const gatewayHealth = store?.getGatewayHealth() ?? resolveGatewayHealth(flags);
  const capabilities = resolveCapabilities(flags, gatewayHealth);
  const diagnosticsSummary = store?.getDiagnosticsSummary() ?? {
    recentCriticalErrors: 0,
    recentWarnings: 0,
    queueHealth: 'normal' as const,
    lastPolicySync: new Date().toISOString(),
    featureFlagDenials: 0,
    rateLimitRejections: 0,
    quotaRejections: 0,
  };
  const rateLimitMax = Number(process.env.RATE_LIMIT_MAX_PER_MINUTE || '120');

  return {
    mode: 'server_managed',
    provider: 'openai',
    post_meeting_only: true,
    allowed_chat_models: allowedChatModels,
    allowed_embedding_models: allowedEmbeddingModels,
    features: [
      'meeting_summary',
      'summary_full',
      'executive_bullets',
      'action_items',
      'highlights',
      'decisions',
      'risks',
      'follow_ups',
      'email_draft',
      'semantic_memory',
      'diagnostics',
      'rollout_flags',
      'idempotency',
    ],
    cost_mode: process.env.COST_MODE?.trim() || 'standard',
    regenerate_enabled: true,
    gateway_status: process.env.OPENAI_API_KEY?.trim() ? 'ready' : 'missing_openai_key',
    memory_enabled: true,
    embedding_model: embeddingModel,
    memory_ui_surface: 'review',
    backfill_mode: 'progressive',
    allowed_regenerate_targets: ['all', 'summary', 'action_items', 'email_draft'],
    default_extraction_model: allowedChatModels[0] ?? 'gpt-4o-mini',
    default_synthesis_model: allowedChatModels[0] ?? 'gpt-4o-mini',
    escalation_model: allowedChatModels.find((model) => model !== (allowedChatModels[0] ?? 'gpt-4o-mini')) ?? 'gpt-4o',
    partial_output_behavior: 'preserve',
    gateway_health: gatewayHealth,
    rollout_mode: flags.rolloutMode,
    capabilities,
    diagnostics_summary: diagnosticsSummary,
    rate_limit_policy: {
      window_seconds: 60,
      max_requests: Number.isFinite(rateLimitMax) && rateLimitMax > 0 ? Math.floor(rateLimitMax) : 120,
      scope: 'device_or_ip_and_route',
    },
    idempotency_enabled: true,
    ui_capabilities: {
      summary_regenerate: true,
      tasks_regenerate: true,
      draft_generate: true,
      memory_refresh: true,
      memory_rebuild: true,
    },
  };
}
