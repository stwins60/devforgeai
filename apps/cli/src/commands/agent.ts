import { Command } from 'commander';
import {
  DevForgeError,
  applyPlan,
  extractPatches,
  listCheckpoints,
  planChanges,
  undoCheckpoint,
  type DevForgeEngine,
  type FilePatch,
  type PlannedChange,
} from '@devforge/core';
import { makeEngine } from '../engine.js';
import { eventHandler, footer } from '../render.js';
import { ask, c, info, isInteractive, parseLevel, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

function describe(plan: readonly PlannedChange[]): void {
  for (const p of plan) {
    const tag = p.action === 'create' ? c.green('create') : p.action === 'delete' ? c.red('delete') : c.yellow('modify');
    info(`  ${tag} ${p.path} ${c.dim(`(+${p.added} −${p.removed})`)}`);
  }
}

/**
 * Apply a proposal under permissions.file_write: deny → never; allow → apply; approval_required →
 * ask interactively (denied in non-interactive mode). Every apply creates a checkpoint for `devforge undo`.
 */
async function applyProposal(o: GlobalOptions, engine: DevForgeEngine, patches: FilePatch[], sessionId: string, explicit: boolean): Promise<Record<string, unknown>> {
  let plan: PlannedChange[];
  try {
    plan = planChanges(engine.workspace.root, patches, engine.config.context.exclude);
  } catch (e) {
    if (!(e instanceof DevForgeError)) throw e;
    if (explicit) throw e;
    if (!o.json) info(c.yellow(`The proposed change cannot be applied: ${e.message}`) + (e.hint ? c.dim(`\n  ${e.hint}`) : ''));
    return { applied: false, reason: e.message };
  }
  if (!o.json) {
    info(c.bold(`\nProposed change (${plan.length} file${plan.length === 1 ? '' : 's'}):`));
    describe(plan);
  }
  const policy = engine.config.permissions.fileWrite;
  if (o.dryRun) return { applied: false, reason: 'dry_run', files: plan.map((p) => ({ path: p.path, action: p.action })) };
  if (policy === 'deny') {
    if (!o.json) info(c.yellow('Not applied: permissions.file_write is "deny".'));
    return { applied: false, reason: 'file_write_denied' };
  }
  if (policy === 'approval_required') {
    if (!isInteractive(o)) {
      if (!o.json) info(c.dim(`Not applied (needs approval). Review it, then run \`devforge apply --session ${sessionId}\` in a terminal.`));
      if (explicit) throw new DevForgeError('permission_denied', 'Applying a patch needs interactive approval (permissions.file_write is approval_required).');
      return { applied: false, reason: 'non_interactive_unapproved' };
    }
    const a = await ask(`  Apply these changes? A checkpoint is saved for \`devforge undo\`. [y/N] `);
    if (!/^y(es)?$/i.test(a.trim())) {
      if (!o.json) info(c.dim(`Not applied. You can still run \`devforge apply --session ${sessionId}\`.`));
      return { applied: false, reason: 'user_declined' };
    }
  }
  const cp = applyPlan(engine.store.home, engine.workspace.projectId, engine.workspace.root, plan, sessionId);
  engine.store.audit({ at: new Date().toISOString(), projectId: engine.workspace.projectId, tool: 'file_write', argv: plan.map((p) => `${p.action}:${p.path}`), decision: 'allow', reason: policy === 'allow' ? 'policy_allow' : 'interactive_approval' });
  const s = engine.store.getSession(engine.workspace.projectId, sessionId);
  if (s) {
    s.events.push({ type: 'patch.applied', at: new Date().toISOString(), data: { checkpoint: cp.id, files: plan.map((p) => p.path) } });
    engine.store.saveSession(s);
  }
  if (!o.json) info(c.green(`Applied. Checkpoint ${cp.id}`) + c.dim(' · undo with `devforge undo`'));
  return { applied: true, checkpoint: cp.id, files: plan.map((p) => ({ path: p.path, action: p.action })) };
}

export function registerAgentCommands(program: Command, opts: Opts): void {
  program
    .command('agent <task>')
    .description('Agent: the model inspects the repo with read-only tools, answers, and may propose a patch you approve')
    .option('-a, --assistance <level>', 'assistance level 0-6 (patches survive only where code is allowed)')
    .option('--max-steps <n>', 'maximum tool calls (1-20)', '8')
    .option('--no-apply', 'never offer to apply a proposed patch')
    .action(async (task: string, cmd: { assistance?: string; maxSteps: string; apply: boolean }) => {
      const o = opts();
      const engine = makeEngine(o);
      const ac = new AbortController();
      const onSig = () => ac.abort();
      process.once('SIGINT', onSig);
      const h = eventHandler(o);
      try {
        const r = await engine.agent({ prompt: task, maxSteps: Number(cmd.maxSteps) || 8, requestedLevel: parseLevel(cmd.assistance), onEvent: h.onEvent, signal: ac.signal, dryRun: o.dryRun });
        h.finish();
        if (!r.modelCalled && !o.dryRun) process.exitCode = 6;
        footer(o, r, false);
        let apply: Record<string, unknown> | null = null;
        if (r.patches.length && cmd.apply) apply = await applyProposal(o, engine, r.patches, r.session.id, false);
        if (o.json) printJson({ sessionId: r.session.id, mode: r.decision.mode, level: r.decision.level, modelCalled: r.modelCalled, toolCalls: r.toolCalls, text: r.text, guard: r.guard, context: r.session.context, patches: r.patches.map((p) => p.newPath ?? p.oldPath), apply });
      } finally {
        process.removeListener('SIGINT', onSig);
      }
    });

  program
    .command('apply')
    .description('Apply the patch proposed in an agent session (default: the last one), with approval and a checkpoint')
    .option('-s, --session <id>', 'session whose proposal to apply')
    .action(async (cmd: { session?: string }) => {
      const o = opts();
      const engine = makeEngine(o);
      const s = cmd.session ? engine.store.getSession(engine.workspace.projectId, cmd.session) : engine.lastSession();
      if (!s) throw new DevForgeError('not_found', 'No session found.', 'Run `devforge agent "<task>"` first.');
      const answer = [...s.messages].reverse().find((m) => m.role === 'assistant')?.content ?? '';
      const patches = extractPatches(answer);
      if (!patches.length) throw new DevForgeError('not_found', `Session ${s.id} has no proposed patch.`);
      const r = await applyProposal(o, engine, patches, s.id, true);
      if (o.json) printJson(r);
    });

  program
    .command('undo [checkpoint]')
    .description('Restore files changed by the last applied patch (or a given checkpoint)')
    .option('--list', 'list checkpoints for this repository')
    .option('--force', 'restore even if the files changed after the patch (your later edits are lost)')
    .action((id: string | undefined, cmd: { list?: boolean; force?: boolean }) => {
      const o = opts();
      const engine = makeEngine(o);
      if (cmd.list) {
        const cps = listCheckpoints(engine.store.home, engine.workspace.projectId);
        if (o.json) return printJson(cps);
        if (!cps.length) return info('No checkpoints.');
        for (const cp of cps) info(`${c.cyan(cp.id)}  ${cp.createdAt.slice(0, 16).replace('T', ' ')}  ${cp.entries.map((e) => e.path).join(', ')}`);
        return;
      }
      const r = undoCheckpoint(engine.store.home, engine.workspace.projectId, engine.workspace.root, id, cmd.force);
      engine.store.audit({ at: new Date().toISOString(), projectId: engine.workspace.projectId, tool: 'file_write', argv: r.restored.map((p) => `restore:${p}`), decision: 'allow', reason: `undo:${r.checkpoint.id}` });
      if (o.json) return printJson({ undone: r.checkpoint.id, restored: r.restored });
      info(`Restored ${r.restored.join(', ')} from ${r.checkpoint.id}.`);
    });
}
