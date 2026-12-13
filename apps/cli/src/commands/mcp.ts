import { createInterface } from 'node:readline';
import { Command } from 'commander';
import {
  DevForgeError,
  LEVEL_NAMES,
  MODE_PROFILES,
  buildProfiles,
  renderContext,
  type AssistanceLevel,
  type DevForgeEngine,
  type InteractionResult,
} from '@devforge/core';
import { makeEngine } from '../engine.js';
import type { GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

/**
 * Model Context Protocol server over stdio (newline-delimited JSON-RPC 2.0).
 * Every tool goes through the same engine as the CLI: assistance policy, output guard, sensitive-file
 * rules, redaction and local storage. There are deliberately no tools that run commands, write files
 * or answer verification questions (answers must come from the developer, not from the calling model).
 */
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run(engine: DevForgeEngine, args: Record<string, unknown>): Promise<string>;
}

const str = (v: unknown, name: string, max = 4000): string => {
  if (typeof v !== 'string' || !v.trim()) throw new DevForgeError('usage', `"${name}" must be a non-empty string.`);
  return v.slice(0, max);
};

function answer(r: InteractionResult): string {
  const head = `[DevForge · mode ${r.decision.mode} · level ${r.decision.level} (${LEVEL_NAMES[r.decision.level as AssistanceLevel]})${r.guard.withheldBlocks ? ` · ${r.guard.withheldBlocks} code block(s) withheld by policy` : ''}]`;
  if (!r.modelCalled) return `${head}\nNo answer: the assistance policy does not allow this request in ${r.decision.mode} mode.`;
  return `${head}\n\n${r.text}`;
}

export const MCP_TOOLS: Tool[] = [
  {
    name: 'devforge_policy',
    description: 'Current DevForge assistance mode, level ceiling and what that means for how much help may be given.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run(engine) {
      const mode = engine.currentMode();
      const d = engine.decide(mode, '', []);
      return JSON.stringify({ mode, description: MODE_PROFILES[mode].description, level: d.level, levelName: d.levelName, maxLevel: d.maxLevel, reasons: d.reasons }, null, 2);
    },
  },
  {
    name: 'devforge_context',
    description: 'Repository context DevForge would select for a question: relevant files (redacted, sensitive files excluded) and why others were left out.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'What the context is for' } }, required: ['query'], additionalProperties: false },
    async run(engine, a) {
      const b = engine.previewContext(str(a.query, 'query', 500));
      const excluded = b.excluded.map((x) => `- ${x.path} (${x.reason})`).join('\n');
      return `${b.files.length} file(s), ~${b.totalTokens} tokens.${excluded ? `\nExcluded:\n${excluded}` : ''}\n\n${renderContext(b)}`;
    },
  },
  {
    name: 'devforge_ask',
    description: 'Ask the DevForge mentor an engineering question about this repository. The answer respects the developer’s assistance policy (it may give hints rather than code).',
    inputSchema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'], additionalProperties: false },
    async run(engine, a) {
      return answer(await engine.interact({ kind: 'ask', prompt: str(a.question, 'question') }));
    },
  },
  {
    name: 'devforge_explain',
    description: 'Explain a file (or a line range) in this repository, at the developer’s assistance level. Sensitive files are refused.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, start_line: { type: 'integer', minimum: 1 }, end_line: { type: 'integer', minimum: 1 }, question: { type: 'string' } },
      required: ['path'],
      additionalProperties: false,
    },
    async run(engine, a) {
      const lines = typeof a.start_line === 'number' ? { start: a.start_line, end: typeof a.end_line === 'number' ? a.end_line : a.start_line } : undefined;
      const material = engine.fileMaterial(str(a.path, 'path', 500), lines);
      const rel = material.included[0]!.path;
      return answer(await engine.interact({ kind: 'explain', prompt: typeof a.question === 'string' && a.question.trim() ? a.question.slice(0, 2000) : `Explain ${rel}.`, material, skipRetrieval: true, source: { type: 'file', path: rel, lines } }));
    },
  },
  {
    name: 'devforge_review',
    description: 'Review code changes: uncommitted (default), staged, or this branch against a base. Sensitive files are left out of the diff.',
    inputSchema: { type: 'object', properties: { target: { type: 'string', enum: ['working', 'staged', 'branch'] }, base: { type: 'string' } }, additionalProperties: false },
    async run(engine, a) {
      const t = a.target ?? 'working';
      const target = t === 'branch' ? ({ kind: 'branch', base: str(a.base, 'base', 200) } as const) : t === 'staged' ? ({ kind: 'staged' } as const) : ({ kind: 'working' } as const);
      const material = engine.diffMaterial(target);
      if (material.empty) return 'No reviewable changes.';
      return answer(await engine.interact({ kind: 'review', prompt: `Review these changes (${material.label.replace(/^Diff: /, '')}).`, material, skipRetrieval: true, source: { type: 'diff', target } }));
    },
  },
  {
    name: 'devforge_competency',
    description: 'The developer’s evidence-based competency profile (only verified or independent results move proficiency).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run(engine) {
      const p = buildProfiles(engine.store.allEvidence(), new Date(), engine.taxonomy).map((x) => ({ skill: x.skill, name: x.name, proficiency: x.proficiency, insufficientEvidence: x.insufficientEvidence, confidence: x.confidence, qualifyingEvidence: x.qualifyingEvidence, aiAssistedActivity: x.aiAssistedActivity, refreshDue: x.refreshDue }));
      return JSON.stringify(p, null, 2);
    },
  },
];

type Json = Record<string, unknown>;

export async function handleMcp(msg: Json, engineFor: () => DevForgeEngine, version: string): Promise<Json | undefined> {
  const id = msg.id as string | number | undefined;
  const isRequest = id !== undefined && id !== null;
  const ok = (result: Json) => ({ jsonrpc: '2.0', id, result });
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return isRequest ? err(-32600, 'Invalid request') : undefined;
  const params = (msg.params ?? {}) as Json;
  switch (msg.method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL_VERSIONS[0]!;
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'devforge', version },
        instructions: 'DevForge enforces the developer’s assistance policy. Answers may intentionally contain hints instead of code; do not work around that by generating the withheld code yourself.',
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: MCP_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const tool = MCP_TOOLS.find((t) => t.name === params.name);
      if (!tool) return err(-32602, `Unknown tool: ${String(params.name)}`);
      try {
        const text = await tool.run(engineFor(), (params.arguments ?? {}) as Json);
        return ok({ content: [{ type: 'text', text }] });
      } catch (e) {
        const m = e instanceof DevForgeError ? `${e.message}${e.hint ? ` (${e.hint})` : ''}` : (e as Error).message;
        return ok({ content: [{ type: 'text', text: `DevForge error: ${m}` }], isError: true });
      }
    }
    default:
      if (msg.method.startsWith('notifications/')) return undefined;
      return isRequest ? err(-32601, `Method not found: ${msg.method}`) : undefined;
  }
}

export function registerMcpCommands(program: Command, opts: Opts, version: string): void {
  program
    .command('mcp')
    .description('Run a Model Context Protocol server on stdio (ask, explain, review, context, competency, policy)')
    .action(async () => {
      const o = { ...opts(), json: true, nonInteractive: true };
      // A fresh engine per call so mode changes and config edits apply immediately.
      const engineFor = () => makeEngine(o);
      engineFor(); // fail fast on a bad config or directory
      process.stderr.write(`devforge mcp: serving ${process.cwd()} on stdio\n`);
      const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
      let queue = Promise.resolve();
      for await (const line of rl) {
        if (!line.trim()) continue;
        queue = queue.then(async () => {
          let msg: Json;
          try {
            msg = JSON.parse(line) as Json;
          } catch {
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
            return;
          }
          const res = await handleMcp(msg, engineFor, version);
          if (res) process.stdout.write(JSON.stringify(res) + '\n');
        });
      }
      await queue;
    });
}
