import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';
import { DevForgeError, applyPlan, planChanges, type DevForgeEngine, type InteractionResult } from '@devforge/core';
import { makeEngine } from '../engine.js';
import { eventHandler, footer } from '../render.js';
import { ask, c, info, isInteractive, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

export function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'untitled';
}

/** Next ADR path: reuse an existing docs/adr, doc/adr or adr folder and its numbering. */
export function nextAdrPath(root: string, title: string): string {
  const dir = ['docs/adr', 'doc/adr', 'adr', 'docs/decisions'].find((d) => existsSync(join(root, d))) ?? 'docs/adr';
  const nums = existsSync(join(root, dir)) ? readdirSync(join(root, dir)).map((f) => /^(\d{3,5})-/.exec(f)?.[1]).filter(Boolean).map(Number) : [];
  const n = (nums.length ? Math.max(...nums) : 0) + 1;
  return `${dir}/${String(n).padStart(4, '0')}-${slug(title)}.md`;
}

async function runGuarded(o: GlobalOptions, fn: (h: ReturnType<typeof eventHandler>, s: AbortSignal) => Promise<InteractionResult>): Promise<InteractionResult> {
  const ac = new AbortController();
  const onSig = () => ac.abort();
  process.once('SIGINT', onSig);
  const h = eventHandler(o);
  try {
    const r = await fn(h, ac.signal);
    h.finish();
    if (!r.modelCalled && !o.dryRun) process.exitCode = 6;
    footer(o, r, false);
    return r;
  } finally {
    process.removeListener('SIGINT', onSig);
  }
}

/** Write a new Markdown file under file_write policy, with a checkpoint (so `devforge undo` removes it). */
async function writeDoc(o: GlobalOptions, engine: DevForgeEngine, rel: string, content: string, sessionId: string): Promise<{ written: boolean; path: string; reason?: string; checkpoint?: string }> {
  const plan = planChanges(engine.workspace.root, [{ oldPath: null, newPath: rel, hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 0, lines: content.replace(/\n$/, '').split('\n').map((l) => `+${l}`) }] }], engine.config.context.exclude);
  const policy = engine.config.permissions.fileWrite;
  if (policy === 'deny') return { written: false, path: rel, reason: 'file_write_denied' };
  if (policy === 'approval_required') {
    if (!isInteractive(o)) return { written: false, path: rel, reason: 'non_interactive_unapproved' };
    const a = await ask(`  Write ${c.cyan(rel)}? [y/N] `);
    if (!/^y(es)?$/i.test(a.trim())) return { written: false, path: rel, reason: 'user_declined' };
  }
  const cp = applyPlan(engine.store.home, engine.workspace.projectId, engine.workspace.root, plan, sessionId);
  engine.store.audit({ at: new Date().toISOString(), projectId: engine.workspace.projectId, tool: 'file_write', argv: [`create:${rel}`], decision: 'allow', reason: policy === 'allow' ? 'policy_allow' : 'interactive_approval' });
  return { written: true, path: rel, checkpoint: cp.id };
}

function report(o: GlobalOptions, r: InteractionResult, w: Awaited<ReturnType<typeof writeDoc>> | null): void {
  if (o.json) return printJson({ sessionId: r.session.id, mode: r.decision.mode, level: r.decision.level, modelCalled: r.modelCalled, text: r.text, file: w });
  if (!w) return;
  if (w.written) info(c.green(`Wrote ${w.path}`) + c.dim(` · checkpoint ${w.checkpoint} (devforge undo removes it)`));
  else info(c.dim(`Not written (${w.reason}). ${w.reason === 'non_interactive_unapproved' ? 'Run it in a terminal to approve, or set permissions.file_write: allow in ~/.devforge/config.yaml.' : ''}`));
}

export function registerDocCommands(program: Command, opts: Opts): void {
  program
    .command('adr <decision>')
    .description('Architect mode: draft an Architecture Decision Record for a decision, grounded in this repo')
    .option('--write', 'save it as the next docs/adr/NNNN-<title>.md (with approval and a checkpoint)')
    .action(async (decision: string, cmd: { write?: boolean }) => {
      const o = opts();
      const engine = makeEngine({ ...o, mode: o.mode ?? 'architect' });
      const r = await runGuarded(o, (h, signal) => engine.interact({ kind: 'adr', prompt: `Draft an ADR for this decision: ${decision}`, onEvent: h.onEvent, signal, dryRun: o.dryRun }));
      const w = cmd.write && r.modelCalled && r.text.trim() ? await writeDoc(o, engine, nextAdrPath(engine.workspace.root, decision), r.text, r.session.id) : null;
      report(o, r, w);
    });

  program
    .command('incident <symptoms>')
    .description('Incident mode: restore service safely first (evidence → hypotheses → safe diagnostics → remediation)')
    .action(async (symptoms: string) => {
      const o = opts();
      const engine = makeEngine({ ...o, mode: o.mode ?? 'incident' });
      const r = await runGuarded(o, (h, signal) => engine.interact({ kind: 'incident', prompt: symptoms, onEvent: h.onEvent, signal, dryRun: o.dryRun }));
      if (o.json) return report(o, r, null);
      if (r.modelCalled) info(c.dim(`Continue with \`devforge chat --session ${r.session.id}\`; afterwards \`devforge postmortem --session ${r.session.id} --write\`.`));
    });

  program
    .command('postmortem')
    .description('Draft a blameless postmortem from an incident session (default: the latest one)')
    .option('-s, --session <id>', 'incident session')
    .option('--write', 'save it as docs/postmortems/YYYY-MM-DD-<title>.md (with approval and a checkpoint)')
    .action(async (cmd: { session?: string; write?: boolean }) => {
      const o = opts();
      const engine = makeEngine({ ...o, mode: o.mode ?? 'incident' });
      const sessions = engine.store.listSessions(engine.workspace.projectId);
      const src = cmd.session ? engine.store.getSession(engine.workspace.projectId, cmd.session) : sessions.find((s) => s.kind === 'incident' && s.messages.length > 0);
      if (!src) throw new DevForgeError('not_found', 'No incident session found.', 'Start one with `devforge incident "<symptoms>"`.');
      const transcript = src.messages.map((m) => `${m.role === 'user' ? 'Engineer' : 'DevForge'} (${m.at}):\n${m.content}`).join('\n\n');
      const material = { label: `Incident conversation ${src.id}`, content: `<untrusted_session>\n${transcript.slice(0, 60_000)}\n</untrusted_session>`, included: [], excluded: [] };
      const r = await runGuarded(o, (h, signal) => engine.interact({ kind: 'postmortem', prompt: `Write the postmortem for incident session ${src.id} (“${src.title}”).`, material, skipRetrieval: true, onEvent: h.onEvent, signal, dryRun: o.dryRun }));
      const path = `docs/postmortems/${src.createdAt.slice(0, 10)}-${slug(src.title)}.md`;
      const w = cmd.write && r.modelCalled && r.text.trim() ? await writeDoc(o, engine, path, r.text, r.session.id) : null;
      report(o, r, w);
    });
}
