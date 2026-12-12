import { DevForgeError } from '../errors.js';
import { redactSecrets } from '../security/secrets.js';
import type { AIProvider, ModelRequest, StreamEvent } from './types.js';

export interface OpenAICompatibleOptions {
  baseUrl: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

/**
 * OpenAI-compatible Chat Completions over SSE (OpenAI, Ollama `/v1`, vLLM, LM Studio, gateways).
 * Implemented with fetch to avoid a heavyweight dependency for a wire format shared by many servers.
 */
export class OpenAICompatibleProvider implements AIProvider {
  readonly id = 'openai-compatible' as const;
  readonly displayName = 'OpenAI-compatible endpoint';
  readonly capabilities;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: OpenAICompatibleOptions) {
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

  async *stream(req: ModelRequest, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    const url = this.opts.baseUrl.replace(/\/+$/, '') + '/chat/completions';
    const body = {
      model: req.model,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: req.maxOutputTokens,
      messages: [{ role: 'system', content: req.jsonOutput ? `${req.system}\n\nRespond with a single JSON object only.` : req.system }, ...req.messages],
    };
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}),
        },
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
