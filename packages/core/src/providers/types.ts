import type { ProviderId } from '../config/schema.js';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ModelRequest {
  model: string;
  system: string;
  messages: ChatMessage[];
  maxOutputTokens: number;
  /** Ask the model for JSON only (used by knowledge verification). Validated by the caller regardless. */
  jsonOutput?: boolean;
}

export type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'notice'; message: string }
  | { type: 'done'; usage: TokenUsage; stopReason: string };

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ProviderCapabilities {
  streaming: boolean;
  /** Runs entirely on this machine (no data leaves it). */
  local: boolean;
  /** Provider natively supports structured/JSON output constraints. */
  structuredOutput: boolean;
}

export interface AIProvider {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly capabilities: ProviderCapabilities;
  /** Where data goes, shown to the developer before transmission. */
  describeDestination(): string;
  stream(request: ModelRequest, signal?: AbortSignal): AsyncIterable<StreamEvent>;
  /** Models this key can use, if the provider exposes a list. */
  listModels?(signal?: AbortSignal): Promise<ModelInfo[]>;
}

export interface ModelInfo {
  id: string;
  displayName?: string;
  ownedBy?: string;
}

/** Collect a full response (for structured/JSON calls). */
export async function complete(
  provider: AIProvider,
  request: ModelRequest,
  signal?: AbortSignal,
): Promise<{ text: string; usage: TokenUsage; stopReason: string }> {
  let text = '';
  let usage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
  let stopReason = 'unknown';
  for await (const ev of provider.stream(request, signal)) {
    if (ev.type === 'text') text += ev.text;
    else if (ev.type === 'done') {
      usage = ev.usage;
      stopReason = ev.stopReason;
    }
  }
  return { text, usage, stopReason };
}
