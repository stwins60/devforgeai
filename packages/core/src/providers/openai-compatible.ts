import { DevForgeError } from '../errors.js';
import { redactSecrets } from '../security/secrets.js';
import type { ProviderId } from '../config/schema.js';
import type { AIProvider, ModelInfo, ModelRequest, StreamEvent } from './types.js';

export interface OpenAICompatibleOptions {
  baseUrl: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  /** Which preset this instance serves (openai, azure, groq, gemini or openai-compatible). */
  id?: ProviderId;
  displayName?: string;
  /** `bearer` → Authorization: Bearer; `api-key` → Azure's api-key header. */
  auth?: 'bearer' | 'api-key';
  maxTokensParam?: 'max_tokens' | 'max_completion_tokens';
}

/**
 * OpenAI-compatible Chat Completions over SSE (OpenAI, Ollama `/v1`, vLLM, LM Studio, gateways).
 * Implemented with fetch to avoid a heavyweight dependency for a wire format shared by many servers.
 */
export class OpenAICompatibleProvider implements AIProvider {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly capabilities;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: OpenAICompatibleOptions) {
    this.id = opts.id ?? 'openai-compatible';
    this.displayName = opts.displayName ?? 'OpenAI-compatible endpoint';
    this.fetchImpl = opts.fetchImpl ?? fetch;
    const host = safeHost(opts.baseUrl);
    this.capabilities = {
      streaming: true,
      local: host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]',
      structuredOutput: false,
    };
  }

  describeDestination(): string {
    return `${this.opts.baseUrl}${this.capabilities.local ? ' (local)' : ''}`;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'content-type': 'application/json' };
    if (this.opts.apiKey) {
      if (this.opts.auth === 'api-key') h['api-key'] = this.opts.apiKey;
      else h.authorization = `Bearer ${this.opts.apiKey}`;
    }
    return h;
  }

  private endpoint(path: string): string {
    return this.opts.baseUrl.replace(/\/+$/, '') + path;
  }

  /** GET {baseUrl}/models — supported by OpenAI, Azure (v1 API), Groq, Gemini, Ollama, vLLM, LM Studio. */
  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.endpoint('/models'), { headers: this.headers(), signal });
    } catch (e) {
      throw new DevForgeError('provider_unavailable', `Could not reach ${this.describeDestination()}: ${(e as Error).message}`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new DevForgeError('provider_error', `Listing models returned HTTP ${res.status}: ${redactSecrets(text.slice(0, 300)).text}`);
    }
    const json = (await res.json().catch(() => ({}))) as { data?: { id?: unknown; owned_by?: unknown }[] };
    return (json.data ?? [])
      .filter((m): m is { id: string; owned_by?: unknown } => typeof m.id === 'string')
      // Gemini returns "models/gemini-…"; the chat endpoint accepts the bare id.
      .map((m) => ({ id: m.id.replace(/^models\//, ''), ...(typeof m.owned_by === 'string' ? { ownedBy: m.owned_by } : {}) }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async *stream(req: ModelRequest, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    const url = this.endpoint('/chat/completions');
    const body = {
      model: req.model,
      stream: true,
      stream_options: { include_usage: true },
      [this.opts.maxTokensParam ?? 'max_tokens']: req.maxOutputTokens,
      messages: [{ role: 'system', content: req.jsonOutput ? `${req.system}\n\nRespond with a single JSON object only.` : req.system }, ...req.messages],
    };
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new DevForgeError('interrupted', 'Request cancelled.');
      throw new DevForgeError('provider_unavailable', `Could not reach ${this.describeDestination()}: ${(e as Error).message}`);
    }
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '');
      throw new DevForgeError('provider_error', `Endpoint returned HTTP ${res.status}: ${redactSecrets(text.slice(0, 300)).text}`);
    }
    const decoder = new TextDecoder();
    let buf = '';
    let inputTokens = 0;
    let outputTokens = 0;
    let stopReason = 'unknown';
    const reader = res.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        let json: {
          choices?: { delta?: { content?: string }; finish_reason?: string | null }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        try {
          json = JSON.parse(data);
        } catch {
          continue;
        }
        const choice = json.choices?.[0];
        if (choice?.delta?.content) yield { type: 'text', text: choice.delta.content };
        if (choice?.finish_reason) stopReason = choice.finish_reason;
        if (json.usage) {
          inputTokens = json.usage.prompt_tokens ?? inputTokens;
          outputTokens = json.usage.completion_tokens ?? outputTokens;
        }
      }
    }
    if (stopReason === 'length') yield { type: 'notice', message: 'Response hit the output token limit and may be incomplete.' };
    yield { type: 'done', usage: { inputTokens, outputTokens }, stopReason };
  }
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
