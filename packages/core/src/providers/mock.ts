import type { AIProvider, ModelRequest, StreamEvent } from './types.js';

/**
 * Deterministic offline provider for tests, demos and CI. Clearly labelled; never chosen implicitly.
 * Its responses depend only on the request, so policy enforcement can be tested end-to-end.
 */
export class MockProvider implements AIProvider {
  readonly id = 'mock' as const;
  readonly displayName = 'Mock provider (offline, deterministic — not a real model)';
  readonly capabilities = { streaming: true, local: true, structuredOutput: true };

  describeDestination(): string {
    return 'nowhere (mock provider, offline)';
  }

  respond(req: ModelRequest): string {
    const last = req.messages[req.messages.length - 1]?.content ?? '';
    if (req.jsonOutput && /knowledge verification/i.test(req.system)) {
      if (/GRADE/.test(last)) {
        const answer = /<developer_answer>([\s\S]*?)<\/developer_answer>/.exec(last)?.[1] ?? '';
        const words = answer.trim().split(/\s+/).filter(Boolean).length;
        const score = Math.min(1, words / 40);
        return JSON.stringify({
          score: Number(score.toFixed(2)),
          covered_points: words > 10 ? ['addresses the question'] : [],
          missed_points: words > 25 ? [] : ['explain the reasoning in more depth'],
          feedback: words > 25 ? 'Clear explanation covering the main reasoning.' : 'The answer is brief; explain why, not just what.',
          misconceptions: [],
        });
      }
      return JSON.stringify({
        questions: [
          {
            question: 'Why was this approach chosen over the most obvious alternative, and what trade-off does it make?',
            type: 'short_answer',
            skill: 'architecture',
            rubric: ['names an alternative', 'states a trade-off', 'connects it to this project'],
            key_terms: ['trade-off', 'alternative'],
          },
          {
            question: 'What would fail first if this code received ten times the current load, and how would you detect it?',
            type: 'scenario',
            skill: 'debugging',
            rubric: ['identifies a bottleneck', 'proposes a signal/metric to detect it'],
            key_terms: ['latency', 'metric', 'bottleneck'],
          },
        ],
      });
    }
    const levelMatch = /Level (\d) —/.exec(req.system);
    const level = levelMatch ? Number(levelMatch[1]) : 6;
    const files = [...last.matchAll(/<file path="([^"]+)"/g)].map((m) => m[1]);
    const lines = [
      `Mock mentor response (level ${level}).`,
      '',
      files.length ? `I looked at: ${files.join(', ')}.` : 'No repository files were provided as context.',
      '',
      'Consider the problem in terms of inputs, outputs and failure modes.',
      '',
      '```ts',
      'export function example(): string {',
      "  return 'complete implementation';",
      '}',
      '```',
      '',
      '```pseudocode',
      'for each request: check limit, then handle',
      '```',
      '',
      'Validate the change with your test suite.',
    ];
    return lines.join('\n') + '\n';
  }

  async *stream(req: ModelRequest): AsyncIterable<StreamEvent> {
    const text = this.respond(req);
    // Emit in small, uneven chunks to exercise streaming filters.
    for (let i = 0; i < text.length; ) {
      const n = 3 + (i % 11);
      yield { type: 'text', text: text.slice(i, i + n) };
      i += n;
    }
    const inputChars = req.system.length + req.messages.reduce((a, m) => a + m.content.length, 0);
    yield { type: 'done', usage: { inputTokens: Math.ceil(inputChars / 4), outputTokens: Math.ceil(text.length / 4) }, stopReason: 'end_turn' };
  }
}
