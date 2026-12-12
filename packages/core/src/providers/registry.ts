import type { ResolvedConfig } from '../config/schema.js';
import { DevForgeError } from '../errors.js';
import { AnthropicProvider } from './anthropic.js';
import { MockProvider } from './mock.js';
import { OpenAICompatibleProvider } from './openai-compatible.js';
import type { AIProvider } from './types.js';

/** Construct the configured provider. Never substitutes another provider silently. */
export function createProvider(config: ResolvedConfig, env: NodeJS.ProcessEnv = process.env): AIProvider {
  const { provider, model, baseUrl, apiKeyEnv, fallbackEnabled } = config.ai;
  if (!model) {
    throw new DevForgeError('config_invalid', `No model configured for provider "${provider}".`, 'Run `devforge provider set <provider> --model <model>` or pass --model.');
  }
  switch (provider) {
    case 'mock':
      return new MockProvider();
    case 'anthropic': {
      const key = env[apiKeyEnv];
      if (!key) {
        throw new DevForgeError('provider_unavailable', `Environment variable ${apiKeyEnv} is not set.`, `Export your Anthropic API key as ${apiKeyEnv}, or choose another provider with \`devforge provider set\`.`);
      }
      return new AnthropicProvider({ apiKey: key, fallbackEnabled });
    }
    case 'openai-compatible': {
      const url = baseUrl ?? 'https://api.openai.com/v1';
      return new OpenAICompatibleProvider({ baseUrl: url, apiKey: env[apiKeyEnv] });
    }
  }
}
