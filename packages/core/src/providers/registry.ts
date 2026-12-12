import type { ResolvedConfig } from '../config/schema.js';
import { DevForgeError } from '../errors.js';
import { AnthropicProvider } from './anthropic.js';
import { MockProvider } from './mock.js';
import { OpenAICompatibleProvider } from './openai-compatible.js';
import { PROVIDER_PRESETS } from './presets.js';
import type { AIProvider } from './types.js';

/** Construct the configured provider. Never substitutes another provider silently. */
export function createProvider(config: ResolvedConfig, env: NodeJS.ProcessEnv = process.env): AIProvider {
  const { provider, model, baseUrl, apiKeyEnv, fallbackEnabled } = config.ai;
  const preset = PROVIDER_PRESETS[provider];
  if (!model) {
    throw new DevForgeError(
      'config_invalid',
      `No model configured for provider "${provider}".`,
      `Run \`devforge provider models ${provider}\` to list models, then \`devforge provider set ${provider} --model <model>\` (e.g. ${preset.modelExample}).`,
    );
  }
  if (provider === 'mock') return new MockProvider();
  const key = env[apiKeyEnv];
  if (preset.requiresKey && !key) {
    throw new DevForgeError(
      'provider_unavailable',
      `Environment variable ${apiKeyEnv} is not set.`,
      `Export your ${preset.label} API key as ${apiKeyEnv}${preset.docs ? ` (get one at ${preset.docs})` : ''}, or choose another provider with \`devforge provider set\`.`,
    );
  }
  if (provider === 'anthropic') return new AnthropicProvider({ apiKey: key!, fallbackEnabled });

  const url = baseUrl ?? preset.baseUrl;
  if (!url) {
    throw new DevForgeError(
      'config_invalid',
      `Provider "${provider}" needs an endpoint URL.`,
      `Run \`devforge provider set ${provider} --base-url ${preset.baseUrlExample} --model ${preset.modelExample}\`.`,
    );
  }
  return new OpenAICompatibleProvider({
    id: provider,
    displayName: preset.label,
    baseUrl: url,
    apiKey: key,
    auth: preset.auth,
    maxTokensParam: preset.maxTokensParam,
  });
}
