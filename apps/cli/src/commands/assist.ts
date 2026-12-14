import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Command } from 'commander';
import {
  DevForgeError,
  MODE_PROFILES,
  CI_FORMATS,
  SEVERITIES,
  ciReview,
  failsThreshold,
  renderCiReport,
  type CiFormat,
  type CiReport,
  type DiffTarget,
  type Finding,
  type Severity,
  isMode,
  type DevForgeEngine,
  type InteractionResult,
  type Session,
} from '@devforge/core';
import { makeEngine } from '../engine.js';
import { retentionNudge } from './learn.js';
import { CLI_VERSION } from '../version.js';
import { eventHandler, footer, resultJson } from '../render.js';
import { c, info, isInteractive, parseLevel, parseLines, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

/** Run one interaction with Ctrl+C cancelling the in-flight request. */
async function run(
  o: GlobalOptions,
  engine: DevForgeEngine,
  fn: (h: ReturnType<typeof eventHandler>, signal: AbortSignal) => Promise<InteractionResult>,
): Promise<InteractionResult> {
  const ac = new AbortController();
  const onSig = () => ac.abort();
  process.once('SIGINT', onSig);
  const h = eventHandler(o);
  try {
    const r = await fn(h, ac.signal);
    h.finish();
    // Deterministic for automation: a request the assistance policy refused exits POLICY_BLOCKED (6).
    if (!r.modelCalled && !o.dryRun) process.exitCode = 6;
    if (o.json) printJson(resultJson(r));
    const verifyOn = engine.config.learning.enabled && engine.config.learning.verification !== 'off';
    footer(o, r, verifyOn && MODE_PROFILES[r.decision.mode].offerVerification && engine.config.learning.verification === 'adaptive');
    if (r.modelCalled && MODE_PROFILES[r.decision.mode].offerVerification) retentionNudge(o, engine);
    return r;
  } catch (e) {
    h.finish();
    throw e;
  } finally {
    process.removeListener('SIGINT', onSig);
  }
}

export function registerAssistCommands(program: Command, opts: Opts): void {
  program
    .command('ask <question>')
    .description('Ask an engineering question with relevant repository context')
    .option('-a, --assistance <level>', 'assistance level 0-6 for this request')
    .option('-f, --files <paths...>', 'files to include as context')
    .action(async (question: string, cmd: { assistance?: string; files?: string[] }) => {
      const o = opts();
      const engine = makeEngine(o);
      await run(o, engine, (h, signal) =>
        engine.interact({ kind: 'ask', prompt: question, files: cmd.files, requestedLevel: parseLevel(cmd.assistance), onEvent: h.onEvent, signal, dryRun: o.dryRun }),
      );
    });

  program
    .command('hint')
    .description('Ask for more help on your last question (raises the assistance level by one)')
    .option('-l, --level <level>', 'jump to a specific assistance level instead of +1')
    .option('-s, --session <id>', 'session to continue (default: last)')
    .action(async (cmd: { level?: string; session?: string }) => {
      const o = opts();
      const engine = makeEngine(o);
      await run(o, engine, (h, signal) => engine.hint({ to: parseLevel(cmd.level), sessionId: cmd.session, onEvent: h.onEvent, signal }));
    });

  program
    .command('explain <file>')
    .description('Explain a source file (or a line range) in the context of this project')
    .option('--lines <range>', 'line range, e.g. 20-80')
    .option('-a, --assistance <level>', 'assistance level 0-6')
    .option('-q, --question <text>', 'what you want to understand about it')
    .action(async (file: string, cmd: { lines?: string; assistance?: string; question?: string }) => {
      const o = opts();
      const engine = makeEngine(o);
      const material = engine.fileMaterial(file, parseLines(cmd.lines));
      const prompt = cmd.question ?? `Explain ${material.included[0]!.path}${cmd.lines ? ` lines ${cmd.lines}` : ''}.`;
      await run(o, engine, (h, signal) =>
        engine.interact({ kind: 'explain', prompt, material, skipRetrieval: true, source: { type: 'file', path: material.included[0]!.path, lines: parseLines(cmd.lines) }, requestedLevel: parseLevel(cmd.assistance), onEvent: h.onEvent, signal, dryRun: o.dryRun }),
      );
    });

  program
    .command('review')
    .description('Review code changes (default: uncommitted changes vs HEAD)')
    .option('--staged', 'review staged changes only')
    .option('--branch <base>', 'review this branch against <base> (merge-base diff)')
    .option('-a, --assistance <level>', 'assistance level 0-6 (lower = guidance, higher = proposed fixes)')
    .option('--ci', 'structured review for CI: findings only, printed in --format, exit 1 at --fail-on')
    .option('--format <format>', 'with --ci: sarif | json | markdown | junit | codequality (printed on stdout)', 'markdown')
    .option('--output <format=file>', 'with --ci: also write this format to a file; repeatable, one model call for all', (v: string, prev: string[]) => [...prev, v], [] as string[])
    .option('--fail-on <severity>', 'with --ci: critical | high | medium | low | info | none', 'high')
    .action(async (cmd: { staged?: boolean; branch?: string; assistance?: string; ci?: boolean; format: string; output: string[]; failOn: string }) => {
      const o = opts();
      if (cmd.staged && cmd.branch) throw new DevForgeError('usage', 'Use either --staged or --branch, not both.');
      const engine = makeEngine({ ...o, json: o.json || cmd.ci });
      const target = cmd.branch ? ({ kind: 'branch', base: cmd.branch } as const) : cmd.staged ? ({ kind: 'staged' } as const) : ({ kind: 'working' } as const);
      if (cmd.ci) return ciReviewCommand(o, engine, target, cmd.format, cmd.output, cmd.failOn);
      if (cmd.output.length) throw new DevForgeError('usage', '--output needs --ci.');
      const material = engine.diffMaterial(target);
      if (material.empty) {
        if (o.json) return printJson({ reviewed: false, reason: 'no reviewable changes', excluded: material.excluded });
        info('No reviewable changes found' + (material.excluded.length ? ` (${material.excluded.length} file(s) excluded: ${material.excluded.map((x) => `${x.path} [${x.reason}]`).join(', ')})` : '') + '.');
        return;
      }
      await run(o, engine, (h, signal) =>
        engine.interact({
          kind: 'review',
          prompt: `Review these changes (${material.label.replace(/^Diff: /, '')}).`,
          material,
          skipRetrieval: true,
          source: { type: 'diff', target },
          requestedLevel: parseLevel(cmd.assistance),
          onEvent: h.onEvent,
          signal,
          dryRun: o.dryRun,
        }),
      );
    });

  program
    .command('chat')
    .description('Interactive engineering conversation (/mode, /hint, /level, /new, /exit)')
    .option('-s, --session <id>', 'resume a chat session')
    .action(async (cmd: { session?: string }) => {
      const o = opts();
      if (!isInteractive(o)) throw new DevForgeError('usage', 'chat needs an interactive terminal. Use `devforge ask` in scripts.');
      await chatLoop(o, cmd.session);
    });
}

export async function chatLoop(o: GlobalOptions, resumeId?: string): Promise<void> {
  const engine = makeEngine(o);
  let session: Session | undefined = resumeId ? engine.store.getSession(engine.workspace.projectId, resumeId) : undefined;
  if (resumeId && !session) throw new DevForgeError('not_found', `Session ${resumeId} not found.`);
  let nextLevel: number | undefined;
  info(c.bold('DevForge chat') + c.dim(` · ${engine.workspace.root} · mode ${session?.policy.mode ?? engine.currentMode()} · ${engine.config.ai.provider}/${engine.config.ai.model}`));
  info(c.dim('Commands: /mode <name>  /hint  /level <0-6>  /new  /exit   (Ctrl+C cancels a response)'));

  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true, historySize: 200 });
  let busy: AbortController | undefined;
  rl.on('SIGINT', () => {
    if (busy) busy.abort();
    else rl.close();
  });
  const prompt = () => {
    rl.setPrompt(c.magenta('you › '));
    rl.prompt();
  };
  prompt();
  for await (const raw of rl) {
    const line = raw.trim();
    if (!line) {
      prompt();
      continue;
    }
    try {
      if (line.startsWith('/')) {
        const [cmdName, arg] = line.slice(1).split(/\s+/, 2);
        if (cmdName === 'exit' || cmdName === 'quit') break;
        if (cmdName === 'new') {
          session = undefined;
          info(c.dim('Started a new conversation.'));
        } else if (cmdName === 'mode') {
          if (!arg || !isMode(arg)) info(c.yellow(`Usage: /mode <${Object.keys(MODE_PROFILES).join('|')}>`));
          else {
            engine.setMode(arg);
            session = undefined; // a mode change starts a fresh policy context
            info(c.dim(`Mode set to ${arg}; new conversation started.`));
          }
        } else if (cmdName === 'level') {
          nextLevel = arg === undefined ? undefined : Number(arg);
          if (nextLevel !== undefined && !(Number.isInteger(nextLevel) && nextLevel >= 0 && nextLevel <= 6)) {
            info(c.yellow('Level must be 0-6.'));
            nextLevel = undefined;
          } else info(c.dim(`Next message will use level ${arg}.`));
        } else if (cmdName === 'hint') {
          if (!session) info(c.yellow('Nothing to give a hint on yet.'));
          else {
            busy = new AbortController();
            const h = eventHandler(o);
            const r = await engine.hint({ sessionId: session.id, to: arg ? Number(arg) : undefined, onEvent: h.onEvent, signal: busy.signal });
            h.finish();
            session = r.session;
            footer(o, r, false);
          }
        } else info(c.yellow(`Unknown command /${cmdName}`));
      } else {
        busy = new AbortController();
        const h = eventHandler(o);
        const r = await engine.interact({ kind: 'chat', prompt: line, session, requestedLevel: nextLevel, onEvent: h.onEvent, signal: busy.signal });
        h.finish();
        session = r.session;
        nextLevel = undefined;
        footer(o, r, false);
      }
    } catch (e) {
      const err = e as DevForgeError;
      info(c.red(`error: ${err.message}`) + (err.hint ? c.dim(`\n  ${err.hint}`) : ''));
    } finally {
      busy = undefined;
    }
    prompt();
  }
  rl.close();
  if (session) info(c.dim(`Saved session ${session.id}. Run \`devforge verify --session ${session.id}\` to check your understanding.`));
}

/** Parse `--output sarif=devforge.sarif` (also `sarif:path`). */
export function parseCiOutputs(specs: readonly string[]): { format: CiFormat; path: string }[] {
  const seen = new Set<string>();
  return specs.map((spec) => {
    const m = /^([a-z]+)[=:](.+)$/.exec(spec.trim());
    if (!m || !(CI_FORMATS as readonly string[]).includes(m[1]!)) {
      throw new DevForgeError('usage', `--output must be <format>=<file> with format ${CI_FORMATS.join(', ')} (got "${spec}").`);
    }
    const path = resolve(m[2]!);
    if (seen.has(path)) throw new DevForgeError('usage', `--output writes ${m[2]} twice.`);
    seen.add(path);
    return { format: m[1] as CiFormat, path };
  });
}

async function ciReviewCommand(o: GlobalOptions, engine: DevForgeEngine, target: DiffTarget, format: string, outputSpecs: readonly string[], failOn: string): Promise<void> {
  if (!(CI_FORMATS as readonly string[]).includes(format)) throw new DevForgeError('usage', `--format must be one of ${CI_FORMATS.join(', ')}.`);
  if (failOn !== 'none' && !(SEVERITIES as readonly string[]).includes(failOn)) throw new DevForgeError('usage', `--fail-on must be one of ${SEVERITIES.join(', ')} or none.`);
  const outputs = parseCiOutputs(outputSpecs);
  if (engine.currentMode() === 'assessment') throw new DevForgeError('policy_blocked', 'Assessment mode is active: no AI review until the assessment ends.');
  const material = engine.diffMaterial(target);
  const meta = { version: CLI_VERSION, provider: engine.config.ai.provider, model: engine.config.ai.model };
  const result = material.empty
    ? { summary: 'No reviewable changes.', findings: [] as Finding[], dropped: 0 }
    : await ciReview(engine.provider, engine.config.ai.model, `${material.label}\n${material.content}`, material.included.map((f) => f.path));
  const report: CiReport = { ...result, reviewed: material.included.map((f) => f.path), excluded: material.excluded, meta };
  const threshold = failOn as Severity | 'none';
  for (const out of outputs) {
    mkdirSync(dirname(out.path), { recursive: true });
    writeFileSync(out.path, renderCiReport(out.format, report, threshold));
  }
  process.stdout.write(renderCiReport(format as CiFormat, report, threshold));
  if (!o.json) {
    info(c.dim(`${result.findings.length} finding(s)${result.dropped ? `, ${result.dropped} about files outside the diff dropped` : ''} · fail-on ${failOn}`));
    for (const out of outputs) info(c.dim(`  wrote ${out.format} → ${out.path}`));
  }
  if (failsThreshold(result.findings, threshold)) process.exitCode = 1;
}
