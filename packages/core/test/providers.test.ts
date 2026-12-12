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

test('presets: groq, gemini, openai and azure map to the right endpoint, auth header and token parameter', () => {
  const root = makeRepo({ 'a.ts': '1' });
  const cases = [
    { id: 'groq', key: 'GROQ_API_KEY', dest: 'https://api.groq.com/openai/v1' },
    { id: 'gemini', key: 'GEMINI_API_KEY', dest: 'https://generativelanguage.googleapis.com/v1beta/openai' },
    { id: 'openai', key: 'OPENAI_API_KEY', dest: 'https://api.openai.com/v1' },
  ];
  for (const c of cases) {
    const env = testEnv({ DEVFORGE_PROVIDER: c.id, DEVFORGE_MODEL: 'some-model', [c.key]: 'k' });
    const p = createProvider(config(root, env), env);
    assert.equal(p.id, c.id);
    assert.equal(p.describeDestination(), c.dest);
  }
  // Missing key → clear error naming the right variable, never a silent fallback.
  const noKey = testEnv({ DEVFORGE_PROVIDER: 'gemini', DEVFORGE_MODEL: 'm' });
  assert.throws(() => createProvider(config(root, noKey), noKey), (e: DevForgeError) => e.code === 'provider_unavailable' && /GEMINI_API_KEY/.test(e.message));
  // Azure has no default endpoint: the resource URL must be configured.
  const az = testEnv({ DEVFORGE_PROVIDER: 'azure', DEVFORGE_MODEL: 'my-deployment', AZURE_OPENAI_API_KEY: 'k' });
  assert.throws(() => createProvider(config(root, az), az), (e: DevForgeError) => e.code === 'config_invalid' && /base-url/.test(e.hint ?? ''));
  // Hosted presets have no guessed default model.
  const gq = testEnv({ DEVFORGE_PROVIDER: 'groq', GROQ_API_KEY: 'k' });
  assert.throws(() => createProvider(config(root, gq), gq), (e: DevForgeError) => e.code === 'config_invalid' && /provider models groq/.test(e.hint ?? ''));
});

test('openai-style adapter: azure uses the api-key header; max_completion_tokens where required', async () => {
  const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return sseResponse(['data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}', 'data: [DONE]']);
  }) as unknown as typeof fetch;
  const req = { model: 'dep', system: 's', messages: [{ role: 'user' as const, content: 'hi' }], maxOutputTokens: 500 };
  await complete(new OpenAICompatibleProvider({ id: 'azure', baseUrl: 'https://r.openai.azure.com/openai/v1', apiKey: 'AZ', auth: 'api-key', maxTokensParam: 'max_completion_tokens', fetchImpl }), req);
  await complete(new OpenAICompatibleProvider({ id: 'gemini', baseUrl: 'https://g.example/v1beta/openai', apiKey: 'GM', fetchImpl }), req);
  assert.equal(seen[0]!.url, 'https://r.openai.azure.com/openai/v1/chat/completions');
  assert.equal(seen[0]!.headers['api-key'], 'AZ');
  assert.equal(seen[0]!.headers.authorization, undefined);
  assert.equal(seen[0]!.body.max_completion_tokens, 500);
  assert.equal(seen[0]!.body.max_tokens, undefined);
  assert.equal(seen[1]!.headers.authorization, 'Bearer GM');
  assert.equal(seen[1]!.body.max_tokens, 500);
});

test('openai-style adapter: listModels sorts ids and strips the Gemini "models/" prefix', async () => {
  let url = '';
  const fetchImpl = (async (u: string) => {
    url = u;
    return new Response(JSON.stringify({ data: [{ id: 'models/gemini-b' }, { id: 'models/gemini-a', owned_by: 'google' }, { nope: 1 }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const p = new OpenAICompatibleProvider({ id: 'gemini', baseUrl: 'https://g.example/v1beta/openai/', apiKey: 'k', fetchImpl });
  assert.deepEqual(await p.listModels(), [{ id: 'gemini-a', ownedBy: 'google' }, { id: 'gemini-b' }]);
  assert.equal(url, 'https://g.example/v1beta/openai/models');
  const denied = new OpenAICompatibleProvider({ baseUrl: 'https://x.example/v1', fetchImpl: (async () => new Response('bad key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', { status: 401 })) as unknown as typeof fetch });
  await assert.rejects(denied.listModels(), (e: DevForgeError) => e.code === 'provider_error' && !/sk-ant-api03/.test(e.message));
});

test('isAzureEndpoint: only https Azure hostnames, no credentials, no lookalikes', async () => {
  const { isAzureEndpoint, MODEL_ID_PATTERN } = await import('../src/providers/presets.js');
  for (const ok of ['https://r.openai.azure.com/openai/v1', 'https://my-proj.services.ai.azure.com/openai/v1', 'https://x.cognitiveservices.azure.com/openai/v1']) assert.ok(isAzureEndpoint(ok), ok);
  for (const bad of ['http://r.openai.azure.com/openai/v1', 'https://openai.azure.com/', 'https://r.openai.azure.com.evil.example/v1', 'https://evil.example/r.openai.azure.com', 'https://u:p@r.openai.azure.com/v1', 'https://r.openai.azure.com:8443/v1', 'not a url'])
    assert.ok(!isAzureEndpoint(bad), bad);
  assert.ok(MODEL_ID_PATTERN.test('gemini-2.5-pro') && MODEL_ID_PATTERN.test('meta-llama/llama-4-scout'));
  assert.ok(!MODEL_ID_PATTERN.test('has space'));
});

test("modelProviderMismatch: flags another provider's model family, never Azure deployments", async () => {
  const { modelProviderMismatch } = await import('../src/providers/presets.js');
  assert.deepEqual(modelProviderMismatch('openai', 'claude-opus-5-5'), { owner: 'anthropic', label: 'Anthropic' });
  assert.equal(modelProviderMismatch('anthropic', 'gpt-5')?.owner, 'openai');
  assert.equal(modelProviderMismatch('anthropic', 'o3-mini')?.owner, 'openai');
  assert.equal(modelProviderMismatch('groq', 'models/gemini-2.5-pro')?.owner, 'gemini');
  for (const [p, m] of <[string, string][]>[['anthropic', 'claude-opus-5-5'], ['openai', 'gpt-5'], ['openai', 'o4-mini'], ['gemini', 'gemini-2.5-pro'], ['groq', 'llama-3.3-70b-versatile'], ['groq', 'openai/gpt-oss-120b'], ['azure', 'claude-opus-5-5'], ['azure', 'my-deployment'], ['openai', 'omni-moderation-latest']]) {
    assert.equal(modelProviderMismatch(p, m), null, `${p} + ${m}`);
  }
});
