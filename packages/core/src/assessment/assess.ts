import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { PROJECT_DIR } from '../config/paths.js';
import type { DevForgeEngine } from '../engine/engine.js';
import { DevForgeError } from '../errors.js';
import type { SkillTaxonomy } from '../competency/taxonomy.js';
import { newId } from '../storage/store.js';
import { runCommand, type Approver, type RunResult } from '../tools/executor.js';
import { BUILTIN_TASKS, type BuiltinTask } from './bank.js';

/**
 * Independent assessments (`devforge assess`) and the local debugging simulator (`devforge simulate`).
 * While one is active, the project is held in assessment mode (no solution-generating help).
 * Results come only from a deterministic validator (tests), and are recorded as `independent` evidence.
 */
export interface AssessmentTask {
  id: string;
  skill: string;
  kind: 'exercise' | 'debugging';
  title: string;
  instructions: string;
  validate: string;
  /** 'built-in' (runs in a private sandbox directory) or the repo file that defined it (runs in the repo). */
  source: string;
  builtin?: BuiltinTask;
}

export const REPO_ASSESSMENTS_DIR = 'assessments';

const RepoTaskSchema = z
  .object({
    version: z.literal(1).default(1),
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/),
    skill: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
    kind: z.enum(['exercise', 'debugging']).default('exercise'),
    title: z.string().min(1).max(120),
    instructions: z.string().min(1).max(8000),
    /** Validation command; runs in the repository through the normal permission system. */
    validate: z.string().min(1).max(300),
  })
  .strict();

/** Built-in tasks plus `.devforge/assessments/*.yaml` from the repository. */
export function listTasks(root: string, taxonomy?: SkillTaxonomy): { tasks: AssessmentTask[]; warnings: string[] } {
  const tasks: AssessmentTask[] = BUILTIN_TASKS.map((t) => ({ id: t.id, skill: t.skill, kind: t.kind, title: t.title, instructions: t.instructions, validate: t.validate, source: 'built-in', builtin: t }));
  const warnings: string[] = [];
  const dir = join(root, PROJECT_DIR, REPO_ASSESSMENTS_DIR);
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((x) => /\.ya?ml$/.test(x)).sort().slice(0, 100)) {
      const p = join(dir, f);
      try {
        if (statSync(p).size > 64_000) throw new Error('larger than 64 KB');
        const parsed = RepoTaskSchema.safeParse(parseYaml(readFileSync(p, 'utf8')) ?? {});
        if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
        const t = parsed.data;
        if (tasks.some((x) => x.id === t.id)) throw new Error(`duplicate task id "${t.id}"`);
        if (taxonomy && !taxonomy.byId(t.skill)) throw new Error(`unknown skill "${t.skill}"`);
        tasks.push({ id: t.id, skill: t.skill, kind: t.kind, title: t.title, instructions: t.instructions, validate: t.validate, source: `${PROJECT_DIR}/${REPO_ASSESSMENTS_DIR}/${f}` });
      } catch (e) {
        warnings.push(`${PROJECT_DIR}/${REPO_ASSESSMENTS_DIR}/${f} ignored: ${(e as Error).message}`);
      }
    }
  }
  return { tasks, warnings };
}

/** Pick by task id, else the first task for a skill (preferring ones not yet passed). */
export function findTask(tasks: readonly AssessmentTask[], idOrSkill: string, passed: ReadonlySet<string> = new Set(), kind?: AssessmentTask['kind']): AssessmentTask | undefined {
  const pool = kind ? tasks.filter((t) => t.kind === kind) : tasks;
  const byId = pool.find((t) => t.id === idOrSkill);
  if (byId) return byId;
  const forSkill = pool.filter((t) => t.skill === idOrSkill);
  return forSkill.find((t) => !passed.has(t.id)) ?? forSkill[0];
}

/** Deterministic scoring from test runner output: TAP / node:test counts, Python unittest, pytest, else exit code. */
export function parseTestOutput(output: string, exitCode: number | null): { passed: number; failed: number; score: number; method: string } {
  const tapPass = /^# pass (\d+)$/m.exec(output);
  const tapFail = /^# fail (\d+)$/m.exec(output);
  if (tapPass && tapFail) {
    const passed = Number(tapPass[1]);
    const failed = Number(tapFail[1]);
    const total = passed + failed;
    return { passed, failed, score: total ? passed / total : 0, method: 'tap' };
  }
  const ran = /^Ran (\d+) tests?/m.exec(output);
  if (ran) {
    const total = Number(ran[1]);
    const f = /FAILED \((?:failures=(\d+))?(?:, )?(?:errors=(\d+))?/.exec(output);
    const failed = f ? Number(f[1] ?? 0) + Number(f[2] ?? 0) : 0;
    return { passed: total - failed, failed, score: total ? (total - failed) / total : 0, method: 'unittest' };
  }
  const py = /(?:(\d+) failed)?(?:, )?(?:(\d+) passed)/.exec(output);
  if (py && /=+ .*(passed|failed).* =+/.test(output)) {
    const failed = Number(py[1] ?? 0);
    const passed = Number(py[2] ?? 0);
    return { passed, failed, score: passed + failed ? passed / (passed + failed) : 0, method: 'pytest' };
  }
  const ok = exitCode === 0;
  return { passed: ok ? 1 : 0, failed: ok ? 0 : 1, score: ok ? 1 : 0, method: 'exit_code' };
}

export interface ActiveAssessment {
  id: string;
  taskId: string;
  skill: string;
  startedAt: string;
  dir: string;
}

export function activeAssessment(engine: DevForgeEngine): ActiveAssessment | undefined {
  return engine.store.getState().assessments?.[engine.workspace.projectId];
}

/** Start a task: materialise built-in files into a private sandbox and hold the project in assessment mode. */
export function startAssessment(engine: DevForgeEngine, task: AssessmentTask): ActiveAssessment {
  const existing = activeAssessment(engine);
  if (existing) {
    throw new DevForgeError('usage', `An assessment is already in progress (${existing.taskId}).`, 'Finish it with `devforge assess --submit` or `devforge assess --abandon`.');
  }
  const id = newId('asm');
  let dir = engine.workspace.root;
  if (task.builtin) {
    dir = join(engine.store.home, 'assessments', id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const [name, content] of Object.entries({ ...task.builtin.files, ...task.builtin.tests })) writeFileSync(join(dir, name), content, { mode: 0o600 });
    writeFileSync(join(dir, 'TASK.md'), `# ${task.title}\n\nSkill: ${task.skill}\n\n${task.instructions}\n\nWhen you are done, run \`devforge assess --submit\` from your project.\nThe test file(s) are restored before validation, so change the code, not the tests.\n`, { mode: 0o600 });
  }
  const active: ActiveAssessment = { id, taskId: task.id, skill: task.skill, startedAt: new Date().toISOString(), dir };
  const st = engine.store.getState();
  engine.store.saveState({ ...st, assessments: { ...(st.assessments ?? {}), [engine.workspace.projectId]: active } });
  return active;
}

export function abandonAssessment(engine: DevForgeEngine): ActiveAssessment | undefined {
  const st = engine.store.getState();
  const active = st.assessments?.[engine.workspace.projectId];
  if (!active) return undefined;
  const rest = { ...(st.assessments ?? {}) };
  delete rest[engine.workspace.projectId];
  engine.store.saveState({ ...st, assessments: rest });
  return active;
}

export interface AssessmentResult {
  task: AssessmentTask;
  attempt: ActiveAssessment;
  run: RunResult;
  passed: number;
  failed: number;
  score: number;
  method: string;
  durationMs: number;
}

/**
 * Validate the active task and record the result as independent evidence.
 * Built-in validators are DevForge's own fixed commands and are pre-approved for that sandbox only;
 * repository-defined validators go through the normal permission system (approval or allow-list).
 */
export async function submitAssessment(
  engine: DevForgeEngine,
  opts: { approver?: Approver; onOutput?: (chunk: string, stream: 'stdout' | 'stderr') => void; signal?: AbortSignal } = {},
): Promise<AssessmentResult> {
  const attempt = activeAssessment(engine);
  if (!attempt) throw new DevForgeError('not_found', 'No assessment in progress.', 'Start one with `devforge assess <skill|task>`.');
  const { tasks } = listTasks(engine.workspace.root, engine.taxonomy);
  const task = tasks.find((t) => t.id === attempt.taskId);
  if (!task) throw new DevForgeError('not_found', `Task ${attempt.taskId} no longer exists.`, 'Run `devforge assess --abandon`.');
  let config = engine.config;
  if (task.builtin) {
    if (!existsSync(attempt.dir)) throw new DevForgeError('not_found', `The task folder ${attempt.dir} is missing.`, 'Run `devforge assess --abandon` and start again.');
    for (const [name, content] of Object.entries(task.builtin.tests)) writeFileSync(join(attempt.dir, name), content, { mode: 0o600 });
    config = { ...config, permissions: { ...config.permissions, allowedCommands: [task.builtin.validate] } };
  }
  const run = await runCommand({
    command: task.validate,
    root: attempt.dir,
    projectId: engine.workspace.projectId,
    config,
    store: engine.store,
    approver: opts.approver,
    onOutput: opts.onOutput,
    signal: opts.signal,
  });
  const parsed = parseTestOutput(`${run.stdout}\n${run.stderr}`, run.timedOut ? null : run.exitCode);
  const durationMs = Date.now() - Date.parse(attempt.startedAt);
  engine.store.addEvidence({
    id: newId('ev'),
    projectId: engine.workspace.projectId,
    skill: task.skill,
    source: 'independent',
    score: Number(parsed.score.toFixed(3)),
    confidence: parsed.method === 'exit_code' ? 0.6 : parsed.passed + parsed.failed >= 3 ? 0.85 : 0.7,
    evaluator: 'deterministic',
    details: { taskId: task.id, kind: task.kind, source: task.source, passed: parsed.passed, failed: parsed.failed, method: parsed.method, exitCode: run.exitCode, timedOut: run.timedOut, durationMs },
    timestamp: new Date().toISOString(),
  });
  abandonAssessment(engine);
  return { task, attempt, run, ...parsed, durationMs };
}

/** Task ids already passed (score 1) by this developer, from evidence. */
export function passedTaskIds(engine: DevForgeEngine): Set<string> {
  return new Set(
    engine.store
      .allEvidence()
      .filter((e) => e.source === 'independent' && e.score === 1 && typeof e.details?.taskId === 'string')
      .map((e) => e.details!.taskId as string),
  );
}
