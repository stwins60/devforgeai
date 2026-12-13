import { Command } from 'commander';
import {
  DevForgeError,
  abandonAssessment,
  activeAssessment,
  findTask,
  listTasks,
  passedTaskIds,
  startAssessment,
  submitAssessment,
  type AssessmentTask,
  type DevForgeEngine,
} from '@devforge/core';
import { makeEngine } from '../engine.js';
import { c, cliApprover, info, isInteractive, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;
type Kind = AssessmentTask['kind'] | undefined;

const pct = (n: number) => `${Math.round(n * 100)}%`;

function list(o: GlobalOptions, engine: DevForgeEngine, kind: Kind): void {
  const { tasks, warnings } = listTasks(engine.workspace.root, engine.taxonomy);
  const shown = kind ? tasks.filter((t) => t.kind === kind) : tasks;
  const passed = passedTaskIds(engine);
  const active = activeAssessment(engine);
  if (o.json) return printJson({ active: active ?? null, tasks: shown.map(({ builtin: _b, ...t }) => ({ ...t, passed: passed.has(t.id) })), warnings });
  for (const w of warnings) info(c.yellow(`warning: ${w}`));
  if (active) info(c.cyan(`In progress: ${active.taskId} in ${active.dir} · submit with \`devforge assess --submit\``));
  info(c.bold(kind === 'debugging' ? 'Debugging scenarios' : 'Assessment tasks') + c.dim('  (no AI help while a task is active; scored only by tests)'));
  for (const t of shown) {
    info(`  ${t.id.padEnd(22)} ${t.skill.padEnd(12)} ${t.title}${passed.has(t.id) ? c.green(' ✓ passed') : ''}${t.source !== 'built-in' ? c.dim(` · ${t.source}`) : ''}`);
  }
  info(c.dim(`\nStart one: devforge ${kind === 'debugging' ? 'simulate' : 'assess'} <id${kind === 'debugging' ? '' : '|skill'}>`));
}

function start(o: GlobalOptions, engine: DevForgeEngine, target: string, kind: Kind): void {
  const { tasks } = listTasks(engine.workspace.root, engine.taxonomy);
  const task = findTask(tasks, target, passedTaskIds(engine), kind);
  if (!task) throw new DevForgeError('not_found', `No ${kind === 'debugging' ? 'debugging scenario' : 'assessment task'} matches "${target}".`, `List them with \`devforge ${kind === 'debugging' ? 'simulate' : 'assess'}\`.`);
  const a = startAssessment(engine, task);
  if (o.json) return printJson({ started: a, task: { id: task.id, skill: task.skill, kind: task.kind, title: task.title, instructions: task.instructions, validate: task.validate, source: task.source } });
  info(c.bold(`${task.kind === 'debugging' ? 'Debugging scenario' : 'Assessment'}: ${task.title}`) + c.dim(`  [${task.skill}]`));
  info('');
  process.stdout.write(task.instructions.trimEnd() + '\n');
  info('');
  info(task.builtin ? `Your files: ${c.cyan(a.dir)} ${c.dim('(see TASK.md there)')}` : `Work in this repository. Validation: ${c.cyan(task.validate)}`);
  info(c.dim('DevForge is in assessment mode for this project until you submit or abandon: ask/hint/chat give no solutions.'));
  info(c.dim('Submit: devforge assess --submit   ·   Give up without a result: devforge assess --abandon'));
}

async function submit(o: GlobalOptions, engine: DevForgeEngine): Promise<void> {
  const r = await submitAssessment(engine, {
    approver: isInteractive(o) ? cliApprover() : undefined,
    onOutput: o.json || !o.verbose ? undefined : (s, stream) => (stream === 'stdout' ? process.stdout : process.stderr).write(s),
  });
  if (o.json) {
    return printJson({ taskId: r.task.id, skill: r.task.skill, score: r.score, passed: r.passed, failed: r.failed, method: r.method, durationMs: r.durationMs, exitCode: r.run.exitCode, output: `${r.run.stdout}\n${r.run.stderr}`.slice(-8000) });
  }
  const colour = r.score === 1 ? c.green : r.score >= 0.5 ? c.yellow : c.red;
  info(`${colour(`score ${pct(r.score)}`)} ${c.dim(`(${r.passed} passed, ${r.failed} failed · ${r.method} · ${(r.durationMs / 60000).toFixed(1)} min)`)}`);
  if (r.score < 1 && !o.verbose) {
    const failing = `${r.run.stdout}\n${r.run.stderr}`.split('\n').filter((l) => /^not ok|AssertionError|Error:/.test(l)).slice(0, 8);
    for (const l of failing) info(c.dim(`  ${l.trim()}`));
    info(c.dim('  (run with --verbose to see the full test output)'));
  }
  info(c.dim(`Recorded as independent evidence for ${r.task.skill}. Assessment mode is off again. See \`devforge skills\`.`));
}

function register(program: Command, opts: Opts, name: 'assess' | 'simulate'): void {
  const kind: Kind = name === 'simulate' ? 'debugging' : undefined;
  program
    .command(`${name} [target]`)
    .description(
      name === 'assess'
        ? 'Independent assessment: solve a task without AI help; scored only by tests (list, start <skill|id>, --submit, --abandon)'
        : 'Debugging simulator: fix a simulated incident locally without AI help; scored by regression tests',
    )
    .option('--submit', 'validate the task in progress and record the result')
    .option('--abandon', 'stop the task in progress without recording a result')
    .action(async (target: string | undefined, cmd: { submit?: boolean; abandon?: boolean }) => {
      const o = opts();
      const engine = makeEngine(o);
      if (cmd.submit && cmd.abandon) throw new DevForgeError('usage', 'Use either --submit or --abandon.');
      if (cmd.submit) return submit(o, engine);
      if (cmd.abandon) {
        const a = abandonAssessment(engine);
        if (!a) throw new DevForgeError('not_found', 'No assessment in progress.');
        if (o.json) return printJson({ abandoned: a.taskId });
        return info(`Abandoned ${a.taskId}. Nothing was recorded.${a.dir !== engine.workspace.root ? c.dim(` Files kept in ${a.dir}.`) : ''}`);
      }
      if (!target) return list(o, engine, kind);
      start(o, engine, target, kind);
    });
}

export function registerAssessCommands(program: Command, opts: Opts): void {
  register(program, opts, 'assess');
  register(program, opts, 'simulate');
}
