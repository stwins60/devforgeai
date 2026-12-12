import type { ProviderId } from '../config/schema.js';

/**
 * Built-in provider presets. Everything except `anthropic` and `mock` speaks the OpenAI Chat Completions
 * wire format, so they share one adapter and differ only in endpoint, key variable and request details.
 *
 * Defaults are only set where they are stable. For hosted OpenAI-style providers the model must be chosen
 * explicitly — use `devforge provider models <id>` to list what your key can access — because model ids
 * churn faster than releases of this tool.
 */
export interface ProviderPreset {
  label: string;
  /** Default endpoint. Undefined when it is per-account (Azure) or must be supplied (openai-compatible). */
  baseUrl?: string;
  /** `ai.base_url` must be set (e.g. Azure resource URL). */
  requiresBaseUrl?: boolean;
  baseUrlExample?: string;
  keyEnv: string;
  /** An API key is required (false for local OpenAI-compatible servers such as Ollama). */
  requiresKey: boolean;
  defaultModel?: string;
  modelExample: string;
  /** How the key is sent: `Authorization: Bearer` or Azure's `api-key` header. */
  auth: 'bearer' | 'api-key';
  /** Newer OpenAI-family APIs reject `max_tokens` for reasoning models and expect `max_completion_tokens`. */
  maxTokensParam: 'max_tokens' | 'max_completion_tokens';
  /** Where the user gets a key / finds model ids. */
  docs: string;
}

export const PROVIDER_PRESETS: Record<ProviderId, ProviderPreset> = {
  anthropic: {
    label: 'Anthropic (Claude API)',
    keyEnv: 'ANTHROPIC_API_KEY',
    requiresKey: true,
    defaultModel: 'claude-opus-5-5',
    modelExample: 'claude-opus-5-5',
    auth: 'bearer',
    maxTokensParam: 'max_tokens',
    docs: 'https://console.anthropic.com/',
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyEnv: 'OPENAI_API_KEY',
    requiresKey: true,
    modelExample: 'gpt-5',
    auth: 'bearer',
    maxTokensParam: 'max_completion_tokens',
    docs: 'https://platform.openai.com/api-keys',
  },
  azure: {
    label: 'Azure AI Foundry / Azure OpenAI',
    requiresBaseUrl: true,
    baseUrlExample: 'https://<resource>.openai.azure.com/openai/v1',
    keyEnv: 'AZURE_OPENAI_API_KEY',
    requiresKey: true,
    modelExample: '<your deployment name>',
    auth: 'api-key',
    maxTokensParam: 'max_completion_tokens',
    docs: 'https://ai.azure.com/', // Deployments → endpoint, key and deployment name
  },
  groq: {
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyEnv: 'GROQ_API_KEY',
    requiresKey: true,
    modelExample: 'llama-3.3-70b-versatile',
    auth: 'bearer',
    maxTokensParam: 'max_completion_tokens',
    docs: 'https://console.groq.com/keys',
  },
  gemini: {
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyEnv: 'GEMINI_API_KEY',
    requiresKey: true,
    modelExample: 'gemini-2.5-pro',
    auth: 'bearer',
    maxTokensParam: 'max_tokens',
    docs: 'https://aistudio.google.com/apikey',
  },
  'openai-compatible': {
    label: 'Other OpenAI-compatible endpoint (Ollama, vLLM, LM Studio, gateways)',
    // Kept for configs written before the named presets existed; set ai.base_url for anything else.
    baseUrl: 'https://api.openai.com/v1',
    baseUrlExample: 'http://localhost:11434/v1',
    keyEnv: 'OPENAI_API_KEY',
    requiresKey: false,
    modelExample: 'llama3.1',
    auth: 'bearer',
    maxTokensParam: 'max_tokens',
    docs: 'your server’s documentation',
  },
  mock: {
    label: 'Mock (offline demo, not a real model)',
    keyEnv: 'DEVFORGE_MOCK_KEY',
    requiresKey: false,
    defaultModel: 'mock-mentor-1',
    modelExample: 'mock-mentor-1',
    auth: 'bearer',
    maxTokensParam: 'max_tokens',
    docs: '',
  },
};

/** Providers a user can choose in the web platform's Settings (hosted, fixed or Azure-only endpoints). */
export const WEB_SETTINGS_PROVIDERS = ['anthropic', 'openai', 'azure', 'groq', 'gemini'] as const satisfies readonly ProviderId[];
export type WebSettingsProvider = (typeof WEB_SETTINGS_PROVIDERS)[number];

const AZURE_HOST_SUFFIXES = ['.openai.azure.com', '.services.ai.azure.com', '.cognitiveservices.azure.com'];

/**
 * An Azure OpenAI / AI Foundry endpoint: https, an Azure-owned hostname, no credentials in the URL.
 * Settings synced from the web platform may only point Azure at these hosts, so a compromised or
 * malicious server cannot redirect your code and API key somewhere else.
 */
export function isAzureEndpoint(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const host = u.hostname.toLowerCase();
  return AZURE_HOST_SUFFIXES.some((s) => host.endsWith(s) && host.length > s.length);
}

/** Model ids / Azure deployment names: conservative charset, no whitespace or URL syntax. */
export const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,199}$/;

/**
 * Model families that only one hosted provider serves, by id prefix. Used to catch an obvious mix-up such as
 * OpenAI + `claude-opus-5-5`, which would otherwise fail later with a confusing "model not found".
 * Azure is never flagged: deployment names are user-chosen and Foundry hosts several families.
 */
const MODEL_FAMILIES: { pattern: RegExp; owner: WebSettingsProvider; label: string }[] = [
  { pattern: /^claude-/i, owner: 'anthropic', label: 'Anthropic' },
  { pattern: /^(models\/)?gemini-/i, owner: 'gemini', label: 'Google Gemini' },
  { pattern: /^(gpt-|chatgpt-|o[134](-|$))/i, owner: 'openai', label: 'OpenAI' },
];

/** The provider a model id clearly belongs to, when that isn't the chosen provider; otherwise null. */
export function modelProviderMismatch(provider: string, model: string): { owner: WebSettingsProvider; label: string } | null {
  if (provider === 'azure') return null;
  const family = MODEL_FAMILIES.find((f) => f.pattern.test(model.trim()));
  return family && family.owner !== provider ? { owner: family.owner, label: family.label } : null;
}
