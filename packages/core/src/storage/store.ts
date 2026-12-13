import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Mode } from '../assistance/modes.js';
import { devforgeHome } from '../config/paths.js';
import { DevForgeError } from '../errors.js';
import { restrictDirToUser } from '../security/acl.js';

/* ------------------------------------------------------------------ types */

export type SessionKind = 'ask' | 'chat' | 'explain' | 'review' | 'verify' | 'agent' | 'adr' | 'incident' | 'postmortem';

export interface SessionMessage {
  role: 'user' | 'assistant';
  content: string;
  at: string;
}

export interface SessionEvent {
  type: string;
  at: string;
  data?: Record<string, unknown>;
}

export interface Session {
  id: string;
  projectId: string;
  kind: SessionKind;
  title: string;
  createdAt: string;
  updatedAt: string;
  provider: string;
  model: string;
  promptVersion: string;
  policy: { mode: Mode; level: number; maxLevel: number; reasons: string[] };
  messages: SessionMessage[];
  context: {
    included: { path: string; tokens: number; redactions: number }[];
    excluded: { path: string; reason: string }[];
  };
  events: SessionEvent[];
  usage: { inputTokens: number; outputTokens: number };
  skills: string[];
  /** How to re-attach repository material on continuation (content itself is not stored). */
  source?: SessionSource;
}

export type SessionSource =
  | { type: 'retrieval' }
  | { type: 'file'; path: string; lines?: { start: number; end: number } }
  | { type: 'diff'; target: { kind: 'working' } | { kind: 'staged' } | { kind: 'branch'; base: string } };

export type EvidenceSource = 'ai_assisted' | 'independent' | 'verification' | 'self_reported';

export interface Evidence {
  id: string;
  projectId: string;
  sessionId?: string;
  skill: string;
  source: EvidenceSource;
  /** 0..1, or null when the activity carries no quality signal (e.g. AI-assisted completion). */
  score: number | null;
  confidence: number;
  evaluator: 'model+rubric' | 'deterministic' | 'none';
  details?: Record<string, unknown>;
  timestamp: string;
}

export interface AuditRecord {
  at: string;
  projectId: string;
  tool: string;
  argv?: string[];
  risk?: string;
  decision: 'allow' | 'deny';
  reason: string;
  exitCode?: number | null;
  durationMs?: number;
}

export interface LocalState {
  modeByProject: Record<string, Mode>;
  lastSessionByProject: Record<string, string>;
  /** Knowledge-retention prompts: per-skill snoozes, opt-out, last nudge time. */
  retention?: { snoozedUntil: Record<string, string>; promptsOff?: boolean; lastPromptAt?: string };
  /** Active assessment per project (mode to restore when it ends). */
  assessments?: Record<string, { id: string; taskId: string; skill: string; startedAt: string; dir: string; previousMode?: Mode }>;
}

export interface ProjectRecord {
  id: string;
  root: string;
  name: string;
  createdAt: string;
}

/* ------------------------------------------------------------------ helpers */

export function newId(prefix: string): string {
  const d = new Date();
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `${prefix}_${ymd}_${randomBytes(4).toString('hex')}`;
}

const ID_RE = /^[a-z]{2,4}_[0-9]{8}_[0-9a-f]{8}$/;

function ensureDir(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function writeJsonAtomic(path: string, data: unknown): void {
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, path);
}

function readJson<T>(path: string): T | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    throw new DevForgeError('internal', `Local data file is corrupted: ${path}`, 'Move or delete the file and retry.');
  }
}

function appendJsonl(path: string, record: unknown): void {
  appendFileSync(path, JSON.stringify(record) + '\n', { mode: 0o600 });
}

function readJsonl<T>(path: string): T[] {
  if (!existsSync(path)) return [];
  const out: T[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch {
      // Skip a torn line (e.g. crash mid-append) rather than losing the whole history.
    }
  }
  return out;
}

/* ------------------------------------------------------------------ store */

/**
 * Local-first persistence (ADR-0003). Interface kept narrow so a SQLite implementation
 * can replace it without touching callers.
 */
export class LocalStore {
  readonly home: string;
  constructor(home: string = devforgeHome()) {
    this.home = home;
    ensureDir(home);
    try {
      chmodSync(home, 0o700);
    } catch {
      /* best effort on filesystems without POSIX modes */
    }
    restrictDirToUser(home);
  }

  private projectDir(projectId: string): string {
    if (!/^[0-9a-f]{16}$/.test(projectId)) throw new DevForgeError('internal', 'Invalid project id');
    const dir = join(this.home, 'projects', projectId);
    ensureDir(join(dir, 'sessions'));
    return dir;
  }

  registerProject(rec: Omit<ProjectRecord, 'createdAt'>): ProjectRecord {
    const p = join(this.projectDir(rec.id), 'project.json');
    const existing = readJson<ProjectRecord>(p);
    if (existing) return existing;
    const full = { ...rec, createdAt: new Date().toISOString() };
    writeJsonAtomic(p, full);
    return full;
  }

  listProjects(): ProjectRecord[] {
    const dir = join(this.home, 'projects');
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .map((id) => readJson<ProjectRecord>(join(dir, id, 'project.json')))
      .filter((p): p is ProjectRecord => Boolean(p));
  }

  /* sessions */
  saveSession(s: Session): void {
    s.updatedAt = new Date().toISOString();
    writeJsonAtomic(join(this.projectDir(s.projectId), 'sessions', `${s.id}.json`), s);
  }

  getSession(projectId: string, id: string): Session | undefined {
    if (!ID_RE.test(id)) return undefined;
    return readJson<Session>(join(this.projectDir(projectId), 'sessions', `${id}.json`));
  }

  listSessions(projectId: string): Session[] {
    const dir = join(this.projectDir(projectId), 'sessions');
    return readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => readJson<Session>(join(dir, f)))
      .filter((s): s is Session => Boolean(s))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  deleteSession(projectId: string, id: string): boolean {
    if (!ID_RE.test(id)) return false;
    const p = join(this.projectDir(projectId), 'sessions', `${id}.json`);
    if (!existsSync(p)) return false;
    rmSync(p);
    const st = this.getState();
    if (st.lastSessionByProject[projectId] === id) {
      delete st.lastSessionByProject[projectId];
      this.saveState(st);
    }
    return true;
  }

  /** Creation date encoded in a session id (ses_YYYYMMDD_…), so retention needs no file reads. */
  static sessionDate(id: string): Date | undefined {
    const m = /^[a-z]{2,4}_(\d{4})(\d{2})(\d{2})_/.exec(id);
    return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : undefined;
  }

  /** Delete sessions created before `before` (all projects, or one). Returns the number deleted. */
  pruneSessions(before: Date, projectId?: string): number {
    const dir = join(this.home, 'projects');
    if (!existsSync(dir)) return 0;
    let n = 0;
    for (const pid of projectId ? [projectId] : readdirSync(dir)) {
      if (!/^[0-9a-f]{16}$/.test(pid)) continue;
      const sdir = join(dir, pid, 'sessions');
      if (!existsSync(sdir)) continue;
      for (const f of readdirSync(sdir)) {
        const id = f.replace(/\.json$/, '');
        const d = LocalStore.sessionDate(id);
        // Ids carry the UTC day only: delete when the whole day is older than the cutoff (never early).
        if (f.endsWith('.json') && d && d.getTime() + 86_400_000 <= before.getTime()) {
          this.deleteSession(pid, id);
          n++;
        }
      }
    }
    return n;
  }

  /** Remove a project's sessions and evidence (the project record stays until `purgeAll`). */
  purgeProject(projectId: string): void {
    const dir = this.projectDir(projectId);
    rmSync(join(dir, 'sessions'), { recursive: true, force: true });
    rmSync(join(dir, 'evidence.jsonl'), { force: true });
    const st = this.getState();
    delete st.lastSessionByProject[projectId];
    this.saveState(st);
  }

  /** Remove all local history: projects, sessions, evidence, audit log and state. Config and login are kept. */
  purgeAll(): void {
    for (const name of ['projects', 'audit.jsonl', 'state.json', 'checkpoints', 'assessments']) rmSync(join(this.home, name), { recursive: true, force: true });
  }

  /** Everything DevForge stores about you locally, as one JSON document (no credentials, no config). */
  exportAll(): { exportedAt: string; home: string; projects: (ProjectRecord & { sessions: Session[]; evidence: Evidence[] })[]; audit: AuditRecord[]; state: LocalState } {
    return {
      exportedAt: new Date().toISOString(),
      home: this.home,
      projects: this.listProjects().map((p) => ({
        ...p,
        sessions: this.listSessions(p.id),
        evidence: readJsonl<Evidence>(join(this.projectDir(p.id), 'evidence.jsonl')),
      })),
      audit: this.readAudit(),
      state: this.getState(),
    };
  }

  /* evidence */
  addEvidence(e: Evidence): void {
    appendJsonl(join(this.projectDir(e.projectId), 'evidence.jsonl'), e);
  }

  /** Evidence across all local projects (competency is a property of the developer, not the repo). */
  allEvidence(): Evidence[] {
    const dir = join(this.home, 'projects');
    if (!existsSync(dir)) return [];
    return readdirSync(dir).flatMap((id) => readJsonl<Evidence>(join(dir, id, 'evidence.jsonl')));
  }

  /* audit */
  audit(rec: AuditRecord): void {
    appendJsonl(join(this.home, 'audit.jsonl'), rec);
  }

  readAudit(): AuditRecord[] {
    return readJsonl<AuditRecord>(join(this.home, 'audit.jsonl'));
  }

  /* state */
  getState(): LocalState {
    return readJson<LocalState>(join(this.home, 'state.json')) ?? { modeByProject: {}, lastSessionByProject: {} };
  }

  saveState(st: LocalState): void {
    writeJsonAtomic(join(this.home, 'state.json'), st);
  }

  setMode(projectId: string, mode: Mode): void {
    const st = this.getState();
    st.modeByProject[projectId] = mode;
    this.saveState(st);
  }

  setLastSession(projectId: string, sessionId: string): void {
    const st = this.getState();
    st.lastSessionByProject[projectId] = sessionId;
    this.saveState(st);
  }
}
