import type { GatewayPolicy } from '../types.js';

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

export function getGatewayPolicy(): GatewayPolicy {
  const allowedChatModels = withFallbacks(
    splitEnvList('ALLOWED_CHAT_MODELS', ['gpt-4o-mini']),
    ['gpt-4o-mini', 'gpt-4o'],
  );
  const allowedEmbeddingModels = splitEnvList('ALLOWED_EMBEDDING_MODELS', ['text-embedding-3-small']);
  const embeddingModel = allowedEmbeddingModels[0] ?? 'text-embedding-3-small';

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
    ui_capabilities: {
      summary_regenerate: true,
      tasks_regenerate: true,
      draft_generate: true,
      memory_refresh: true,
      memory_rebuild: true,
    },
  };
}
