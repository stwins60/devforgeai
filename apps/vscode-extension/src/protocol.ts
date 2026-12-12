/** Messages between the extension host and the Mentor webview. Kept flat and JSON-serialisable. */
export type ToWebview =
  | { type: 'state'; mode: string; modeDescription: string; provider: string; model: string; root: string; modes: { id: string; description: string }[] }
  | { type: 'start'; id: string; title: string; kind: string }
  | { type: 'policy'; id: string; mode: string; level: number; levelName: string; clamped: boolean; reasons: string[] }
  | { type: 'context'; id: string; files: { path: string; tokens: number; redactions: number }[]; excluded: { path: string; reason: string }[]; destination: string; provider: string; model: string }
  | { type: 'text'; id: string; text: string }
  | { type: 'notice'; id: string; message: string }
  | { type: 'blocked'; id: string; message: string }
  | { type: 'done'; id: string; sessionId: string; level: number; maxLevel: number; withheld: number; truncated: number; inputTokens: number; outputTokens: number; offerVerify: boolean }
  | { type: 'error'; id?: string; message: string; hint?: string }
  | { type: 'verifyResult'; results: { question: string; skill: string; score: number | null; confidence: number; feedback: string; missed: string[] }[] }
  | { type: 'busy'; busy: boolean }
  | { type: 'cleared' };

export type FromWebview =
  | { type: 'ready' }
  | { type: 'ask'; text: string; level?: number }
  | { type: 'hint' }
  | { type: 'stop' }
  | { type: 'newChat' }
  | { type: 'setMode'; mode: string }
  | { type: 'verify' }
  | { type: 'applyCode'; code: string; lang: string }
  | { type: 'copied' };

export function isFromWebview(m: unknown): m is FromWebview {
  if (!m || typeof m !== 'object') return false;
  const t = (m as { type?: unknown }).type;
  return typeof t === 'string' && ['ready', 'ask', 'hint', 'stop', 'newChat', 'setMode', 'verify', 'applyCode', 'copied'].includes(t);
}
