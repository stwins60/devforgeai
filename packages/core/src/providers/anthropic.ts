import Anthropic from '@anthropic-ai/sdk';
import { DevForgeError } from '../errors.js';
import { redactSecrets } from '../security/secrets.js';
import type { AIProvider, ModelInfo, ModelRequest, StreamEvent } from './types.js';

export interface AnthropicProviderOptions {
  apiKey: string;
  /** Opt-in server-side refusal fallback (same provider; config ai.fallback_enabled). */
  fallbackEnabled?: boolean;
}

export class AnthropicProvider implements AIProvider {
  readonly id = 'anthropic' as const;
  readonly displayName = 'Anthropic (Claude API)';
  readonly capabilities = { streaming: true, local: false, structuredOutput: true };
  private readonly client: Anthropic;

  constructor(private readonly opts: AnthropicProviderOptions) {
    this.client = new Anthropic({ apiKey: opts.apiKey, maxRetries: 2 });
  }

  /** Report the endpoint the SDK will actually call (ANTHROPIC_BASE_URL can redirect it). */
  describeDestination(): string {
    const url = this.client.baseURL;
    let host = url;
    try {
      host = new URL(url).host;
    } catch {
      /* keep raw */
    }
    return host === 'api.anthropic.com' ? 'api.anthropic.com (Anthropic Claude API)' : `${url} (Anthropic-compatible endpoint via ANTHROPIC_BASE_URL)`;
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const out: ModelInfo[] = [];
    try {
      for await (const m of this.client.models.list({ limit: 100 }, { signal })) out.push({ id: m.id, displayName: m.display_name });
    } catch (err) {
      throw mapAnthropicError(err);
    }
    return out;
  }

  async *stream(req: ModelRequest, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    const system = req.jsonOutput
      ? `${req.system}\n\nRespond with a single JSON object only — no prose, no code fences.`
      : req.system;
    const params = {
      model: req.model,
      max_tokens: req.maxOutputTokens,
      system,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
    };
    try {
      const stream = this.opts.fallbackEnabled
        ? this.client.beta.messages.stream(
            { ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } as never,
            { signal },
          )
        : this.client.messages.stream(params, { signal });
      for await (const event of stream as AsyncIterable<{ type: string; delta?: { type: string; text?: string } }>) {
        if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && event.delta.text) {
          yield { type: 'text', text: event.delta.text };
        }
      }
      const final = (await (stream as { finalMessage(): Promise<Anthropic.Message> }).finalMessage()) as Anthropic.Message;
      if (final.stop_reason === 'refusal') {
        yield { type: 'notice', message: 'The model declined this request (stop_reason: refusal).' };
      } else if (final.stop_reason === 'max_tokens') {
        yield { type: 'notice', message: 'Response hit the output token limit and may be incomplete (ai.max_output_tokens).' };
      }
      yield {
        type: 'done',
        usage: { inputTokens: final.usage.input_tokens, outputTokens: final.usage.output_tokens },
        stopReason: final.stop_reason ?? 'unknown',
      };
    } catch (err) {
      throw mapAnthropicError(err);
    }
  }
}

function mapAnthropicError(err: unknown): Error {
  if (err instanceof Anthropic.APIUserAbortError) return new DevForgeError('interrupted', 'Request cancelled.');
  if (err instanceof Anthropic.AuthenticationError)
    return new DevForgeError('provider_error', 'Anthropic rejected the API key (401).', 'Check the key in your configured environment variable.');
  if (err instanceof Anthropic.NotFoundError)
    return new DevForgeError('provider_error', 'Model not found (404).', 'Check ai.model or pass --model.');
  if (err instanceof Anthropic.RateLimitError)
    return new DevForgeError('provider_error', 'Rate limited by Anthropic (429) after retries.', 'Wait and retry.');
  if (err instanceof Anthropic.APIConnectionError)
    return new DevForgeError('provider_unavailable', 'Could not reach the Anthropic API.', 'Check network access or use a local provider.');
  if (err instanceof Anthropic.APIError)
    return new DevForgeError('provider_error', `Anthropic API error ${err.status ?? ''}: ${redactSecrets(err.message).text}`);
  return err instanceof Error ? err : new Error(String(err));
}
