import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { IGNORE_FILE, PROJECT_DIR } from '../config/paths.js';
import { DevForgeError } from '../errors.js';
import { SensitiveFileMatcher } from '../security/sensitive-files.js';
import { newId } from '../storage/store.js';

/**
 * Unified-diff patch proposals: parse, validate, apply strictly (exact context, no fuzz), with a
 * checkpoint of every touched file so `devforge undo` can restore it.
 */
export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[]; // each starts with ' ', '-' or '+'
}

export interface FilePatch {
  /** null when the file is created. */
  oldPath: string | null;
  /** null when the file is deleted. */
  newPath: string | null;
  hunks: Hunk[];
}

const stripPrefix = (p: string): string | null => {
  const t = p.trim().split('\t')[0]!;
  if (t === '/dev/null') return null;
  return t.replace(/^[ab]\//, '');
};

/** Parse every ```diff / ```patch fenced block (or a bare diff) into file patches. */
export function extractPatches(text: string): FilePatch[] {
  const blocks = [...text.matchAll(/```(?:diff|patch)[ \t]*\r?\n([\s\S]*?)```/g)].map((m) => m[1]!);
  const sources = blocks.length ? blocks : /^--- .+\n\+\+\+ .+/m.test(text) ? [text] : [];
  return sources.flatMap(parseUnifiedDiff);
}

export function parseUnifiedDiff(diff: string): FilePatch[] {
  const lines = diff.replace(/\r\n/g, '\n').split('\n');
  const out: FilePatch[] = [];
  let cur: FilePatch | undefined;
  let hunk: Hunk | undefined;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      cur = { oldPath: stripPrefix(l.slice(4)), newPath: stripPrefix(lines[i + 1]!.slice(4)), hunks: [] };
      out.push(cur);
      hunk = undefined;
      i++;
      continue;
    }
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h && cur) {
      hunk = { oldStart: Number(h[1]), oldLines: h[2] === undefined ? 1 : Number(h[2]), newStart: Number(h[3]), newLines: h[4] === undefined ? 1 : Number(h[4]), lines: [] };
      cur.hunks.push(hunk);
      continue;
    }
    if (hunk && (l.startsWith(' ') || l.startsWith('-') || l.startsWith('+'))) hunk.lines.push(l);
    else if (hunk && l === '') hunk.lines.push(' '); // some generators drop the space on empty context lines
    else if (l.startsWith('\\ No newline')) continue;
    else if (!l.startsWith('diff --git') && !l.startsWith('index ') && !/^(new|deleted) file mode/.test(l)) hunk = undefined;
  }
  // Drop a trailing blank context line added by the fence's final newline.
  for (const p of out) for (const hk of p.hunks) {
    const want = hk.oldLines + hk.newLines;
    const count = () => hk.lines.filter((x) => x[0] !== '+').length + hk.lines.filter((x) => x[0] !== '-').length;
    while (hk.lines.length && hk.lines[hk.lines.length - 1] === ' ' && count() > want) hk.lines.pop();
  }
  return out.filter((p) => p.oldPath !== null || p.newPath !== null);
}

/** Apply hunks to `content`. Strict: every context/removed line must match exactly. */
export function applyHunks(content: string, hunks: readonly Hunk[], path: string): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const trailingNewline = content === '' || content.endsWith('\n');
  const src = content === '' ? [] : content.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const out: string[] = [];
  let pos = 0; // index into src
  for (const h of hunks) {
    const expected = h.lines.filter((l) => l[0] !== '+').map((l) => l.slice(1));
    // Locate the hunk at its stated line, else search nearby (line numbers from models drift), never fuzzy content.
    const stated = Math.max(0, h.oldStart - 1);
    const fits = (at: number) => at >= pos && at + expected.length <= src.length && expected.every((e, k) => src[at + k] === e);
    let at = -1;
    for (let d = 0; d <= Math.max(stated, src.length); d++) {
      if (fits(stated - d)) { at = stated - d; break; }
      if (fits(stated + d)) { at = stated + d; break; }
    }
    if (expected.length === 0) at = Math.min(Math.max(pos, h.oldLines === 0 ? h.oldStart : stated), src.length);
    if (at < 0) throw new DevForgeError('usage', `Patch does not apply to ${path}: hunk @@ -${h.oldStart},${h.oldLines} does not match the current file.`, 'The file changed since the proposal, or the model produced an inexact diff. Ask again.');
    out.push(...src.slice(pos, at));
    for (const l of h.lines) if (l[0] !== '-') out.push(l.slice(1));
    pos = at + expected.length;
  }
  out.push(...src.slice(pos));
  if (out.length === 0) return '';
  return out.join(eol) + (trailingNewline ? eol : '');
}

/* ------------------------------------------------------------------ validation */

export interface PlannedChange {
  path: string;
  action: 'create' | 'modify' | 'delete';
  before: string | null;
  after: string | null;
  added: number;
  removed: number;
}

function insideRoot(root: string, rel: string): string {
  if (!rel || isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.includes('\0') || rel.split(/[\\/]/).includes('..')) {
    throw new DevForgeError('path_outside_workspace', `Patch path is not a safe repository path: ${rel}`);
  }
  const realRoot = realpathSync.native(root);
  const abs = resolve(realRoot, rel);
  // Follow existing symlinks on the way (target file or nearest existing parent).
  let probe = abs;
  while (!existsSync(probe)) probe = dirname(probe);
  const real = realpathSync.native(probe);
  const r = relative(realRoot, real);
  if (r.startsWith('..') || isAbsolute(r)) throw new DevForgeError('path_outside_workspace', `Patch path escapes the workspace: ${rel}`);
  if (existsSync(abs) && lstatSync(abs).isSymbolicLink()) throw new DevForgeError('path_outside_workspace', `Patch would write through a symlink: ${rel}`);
  return abs;
}

/**
 * Turn patches into concrete before/after contents, refusing anything DevForge must not write:
 * paths outside the workspace or through symlinks, .git/, DevForge's own config (.devforge/,
 * .devforgeignore — a patch must not loosen its own permissions) and sensitive files.
 */
export function planChanges(root: string, patches: readonly FilePatch[], extraSensitive: readonly string[] = []): PlannedChange[] {
  const sensitive = new SensitiveFileMatcher(extraSensitive);
  const seen = new Set<string>();
  const plan: PlannedChange[] = [];
  for (const p of patches) {
    const rel = (p.newPath ?? p.oldPath)!.replace(/\\/g, '/');
    if (p.oldPath && p.newPath && p.oldPath !== p.newPath) throw new DevForgeError('usage', `Renames are not supported in patches (${p.oldPath} → ${p.newPath}).`);
    const lower = rel.toLowerCase();
    if (lower === '.git' || lower.startsWith('.git/') || lower.startsWith(`${PROJECT_DIR}/`) || lower === IGNORE_FILE) {
      throw new DevForgeError('permission_denied', `Patches may not modify ${rel} (repository metadata or DevForge configuration).`);
    }
    if (sensitive.isSensitive(rel)) throw new DevForgeError('sensitive_file', `Patches may not modify ${rel} (sensitive file).`);
    if (seen.has(rel)) throw new DevForgeError('usage', `Patch touches ${rel} twice; ask for a single diff per file.`);
    seen.add(rel);
    const abs = insideRoot(root, rel);
    const exists = existsSync(abs);
    const before = exists ? readFileSync(abs, 'utf8') : null;
    let action: PlannedChange['action'];
    let after: string | null;
    if (p.newPath === null) {
      if (!exists) throw new DevForgeError('not_found', `Patch deletes ${rel}, which does not exist.`);
      action = 'delete';
      after = null;
    } else if (p.oldPath === null) {
      if (exists) throw new DevForgeError('usage', `Patch creates ${rel}, which already exists.`);
      action = 'create';
      after = applyHunks('', p.hunks, rel);
    } else {
      if (!exists) throw new DevForgeError('not_found', `Patch modifies ${rel}, which does not exist.`);
      action = 'modify';
      after = applyHunks(before!, p.hunks, rel);
    }
    const added = p.hunks.reduce((a, h) => a + h.lines.filter((l) => l[0] === '+').length, 0);
    const removed = p.hunks.reduce((a, h) => a + h.lines.filter((l) => l[0] === '-').length, 0);
    plan.push({ path: rel, action, before, after, added, removed });
  }
  return plan;
}

/* ------------------------------------------------------------------ checkpoints */

export interface CheckpointEntry {
  path: string;
  existed: boolean;
  /** sha256 of the content written by the patch (null when deleted); undo refuses if the file changed since. */
  afterSha: string | null;
}

export interface Checkpoint {
  id: string;
  createdAt: string;
  root: string;
  sessionId?: string;
  entries: CheckpointEntry[];
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

function checkpointsDir(home: string, projectId: string): string {
  if (!/^[0-9a-f]{16}$/.test(projectId)) throw new DevForgeError('internal', 'Invalid project id');
  return join(home, 'projects', projectId, 'checkpoints');
}

function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString('hex')}.devforge-tmp`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

/** Save originals, then write every change. If a write fails midway, the files already written are restored. */
export function applyPlan(home: string, projectId: string, root: string, plan: readonly PlannedChange[], sessionId?: string): Checkpoint {
  const cp: Checkpoint = { id: newId('cp'), createdAt: new Date().toISOString(), root, sessionId, entries: [] };
  const dir = join(checkpointsDir(home, projectId), cp.id);
  mkdirSync(join(dir, 'files'), { recursive: true, mode: 0o700 });
  plan.forEach((c, i) => {
    if (c.before !== null) writeFileSync(join(dir, 'files', String(i)), c.before, { mode: 0o600 });
    cp.entries.push({ path: c.path, existed: c.before !== null, afterSha: c.after === null ? null : sha(c.after) });
  });
  writeFileSync(join(dir, 'checkpoint.json'), JSON.stringify(cp, null, 2), { mode: 0o600 });
  const done: number[] = [];
  try {
    plan.forEach((c, i) => {
      const abs = join(root, c.path);
      if (c.after === null) rmSync(abs);
      else atomicWrite(abs, c.after);
      done.push(i);
    });
  } catch (e) {
    for (const i of done.reverse()) restoreEntry(dir, root, cp.entries[i]!, i);
    rmSync(dir, { recursive: true, force: true });
    throw new DevForgeError('internal', `Applying the patch failed and was rolled back: ${(e as Error).message}`);
  }
  return cp;
}

function restoreEntry(dir: string, root: string, e: CheckpointEntry, i: number): void {
  const abs = join(root, e.path);
  if (e.existed) atomicWrite(abs, readFileSync(join(dir, 'files', String(i)), 'utf8'));
  else rmSync(abs, { force: true });
}

export function listCheckpoints(home: string, projectId: string): Checkpoint[] {
  const base = checkpointsDir(home, projectId);
  if (!existsSync(base)) return [];
  return readdirSync(base)
    .map((id) => {
      try {
        return JSON.parse(readFileSync(join(base, id, 'checkpoint.json'), 'utf8')) as Checkpoint;
      } catch {
        return undefined;
      }
    })
    .filter((c): c is Checkpoint => Boolean(c))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Restore a checkpoint (default: the latest). Refuses when a file was changed after the patch was
 * applied, unless `force` (then your later edits to those files are lost).
 */
export function undoCheckpoint(home: string, projectId: string, root: string, id?: string, force = false): { checkpoint: Checkpoint; restored: string[] } {
  const all = listCheckpoints(home, projectId);
  const cp = id ? all.find((c) => c.id === id) : all[0];
  if (!cp) throw new DevForgeError('not_found', id ? `Checkpoint ${id} not found.` : 'Nothing to undo.');
  const dir = join(checkpointsDir(home, projectId), cp.id);
  const changed = cp.entries.filter((e) => {
    const abs = join(root, e.path);
    const now = existsSync(abs) ? sha(readFileSync(abs, 'utf8')) : null;
    return now !== e.afterSha;
  });
  if (changed.length && !force) {
    throw new DevForgeError('usage', `These files changed after the patch was applied: ${changed.map((e) => e.path).join(', ')}.`, 'Undo anyway (losing those later edits) with --force.');
  }
  cp.entries.forEach((e, i) => {
    insideRoot(root, e.path);
    restoreEntry(dir, root, e, i);
  });
  rmSync(dir, { recursive: true, force: true });
  return { checkpoint: cp, restored: cp.entries.map((e) => e.path) };
}


