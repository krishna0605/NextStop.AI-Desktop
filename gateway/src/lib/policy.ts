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

export function getGatewayPolicy(): GatewayPolicy {
  return {
    mode: 'server_managed',
    provider: 'openai',
    post_meeting_only: true,
    allowed_chat_models: splitEnvList('ALLOWED_CHAT_MODELS', ['gpt-4.1-mini', 'gpt-4.1']),
    allowed_embedding_models: splitEnvList('ALLOWED_EMBEDDING_MODELS', ['text-embedding-3-small']),
    features: [
      'meeting_summary',
      'action_items',
      'highlights',
      'decisions',
      'email_draft',
      'semantic_memory',
    ],
    cost_mode: process.env.COST_MODE?.trim() || 'standard',
    regenerate_enabled: true,
    gateway_status: process.env.OPENAI_API_KEY?.trim() ? 'ready' : 'missing_openai_key',
  };
}
