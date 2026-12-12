import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OpenAICompatibleProvider } from '../src/providers/openai-compatible.js';
import { complete } from '../src/providers/types.js';
import { createProvider } from '../src/providers/registry.js';
import { DevForgeError } from '../src/errors.js';
import { config, makeRepo, testEnv } from './helpers.js';

function sseResponse(lines: string[], status = 200): Response {
  const body = new ReadableStream({
    start(ctrl) {
      const enc = new TextEncoder();
      // Split across chunk boundaries deliberately.
      const text = lines.join('\n') + '\n';
      for (let i = 0; i < text.length; i += 7) ctrl.enqueue(enc.encode(text.slice(i, i + 7)));
      ctrl.close();
    },
  });
  return new Response(body, { status });
}

test('openai-compatible: parses SSE deltas and usage', async () => {
  let captured: { url: string; init: RequestInit } | undefined;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    captured = { url, init };
    return sseResponse([
      'data: {"choices":[{"delta":{"content":"Hel"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}',
      'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":2}}',
      'data: [DONE]',
    ]);
  }) as unknown as typeof fetch;
  const p = new OpenAICompatibleProvider({ baseUrl: 'http://localhost:11434/v1/', apiKey: 'k', fetchImpl });
  const r = await complete(p, { model: 'llama', system: 'sys', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 100 });
  assert.equal(r.text, 'Hello');
  assert.deepEqual(r.usage, { inputTokens: 11, outputTokens: 2 });
  assert.equal(captured!.url, 'http://localhost:11434/v1/chat/completions');
  assert.equal(p.capabilities.local, true);
  const body = JSON.parse(String(captured!.init.body));
  assert.equal(body.messages[0].role, 'system');
});

test('openai-compatible: HTTP errors become provider errors', async () => {
  const fetchImpl = (async () => new Response('nope', { status: 401 })) as unknown as typeof fetch;
  const p = new OpenAICompatibleProvider({ baseUrl: 'https://api.example.com/v1', fetchImpl });
  await assert.rejects(complete(p, { model: 'm', system: '', messages: [], maxOutputTokens: 10 }), (e: DevForgeError) => e.code === 'provider_error');
});

test('registry: anthropic requires its key env var and never falls back silently', () => {
  const root = makeRepo({});
  const cfg = config(root, testEnv());
  assert.throws(() => createProvider(cfg, {}), (e: DevForgeError) => e.code === 'provider_unavailable');
  assert.equal(createProvider(cfg, { ANTHROPIC_API_KEY: 'x' }).id, 'anthropic');
});

test('registry: openai-compatible requires an explicit model', () => {
  const root = makeRepo({});
  const cfg = config(root, testEnv({ DEVFORGE_PROVIDER: 'openai-compatible' }));
  assert.throws(() => createProvider(cfg, {}), (e: DevForgeError) => e.code === 'config_invalid');
});
