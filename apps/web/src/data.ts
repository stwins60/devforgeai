import { existsSync } from 'node:fs';
import { buildProfiles, resolveConfig, type AuditRecord, type LocalStore, type ProjectRecord, type Session } from '@devforge/core';

/** Read-model for the dashboard. Pure functions over the local store; nothing here writes. */

export const PROJECT_ID_RE = /^[0-9a-f]{16}$/;
export const SESSION_ID_RE = /^ses_[0-9]{8}_[0-9a-f]{8}$/;

export interface SessionSummary {
  id: string;
  projectId: string;
  kind: Session['kind'];
  mode: string;
  level: number;
  title: string;
  createdAt: string;
  turns: number;
  skills: string[];
  provider: string;
  model: string;
  withheldBlocks: number;
}

function withheld(s: Session): number {
  return s.events
    .filter((e) => e.type === 'guard.withheld')
    .reduce((a, e) => a + (typeof e.data?.withheldBlocks === 'number' ? (e.data.withheldBlocks as number) : 0), 0);
}

export function summarise(s: Session): SessionSummary {
  return {
    id: s.id,
    projectId: s.projectId,
    kind: s.kind,
    mode: s.policy.mode,
    level: s.policy.level,
    title: s.title,
    createdAt: s.createdAt,
    turns: s.messages.length,
    skills: s.skills,
    provider: s.provider,
    model: s.model,
    withheldBlocks: withheld(s),
  };
}

export function findProject(store: LocalStore, id: string): ProjectRecord | undefined {
  if (!PROJECT_ID_RE.test(id)) return undefined;
  return store.listProjects().find((p) => p.id === id);
}

/** Effective mode for a project: explicitly set via `devforge mode`, else the project's configured default. */
function projectMode(store: LocalStore, p: ProjectRecord): { mode: string | null; source: 'set' | 'config' | 'unknown' } {
  const set = store.getState().modeByProject[p.id];
  if (set) return { mode: set, source: 'set' };
  try {
    if (!existsSync(p.root)) return { mode: null, source: 'unknown' };
    const cfg = resolveConfig(p.root, {}, { ...process.env, DEVFORGE_HOME: store.home });
    return { mode: cfg.assistance.defaultMode, source: 'config' };
  } catch {
    return { mode: null, source: 'unknown' };
  }
}

export function overview(store: LocalStore) {
  const projects = store.listProjects();
  const evidence = store.allEvidence();
  const all: Session[] = [];
  const rows = projects.map((p) => {
    const sessions = store.listSessions(p.id);
    all.push(...sessions);
    const m = projectMode(store, p);
    return {
      id: p.id,
      name: p.name,
      root: p.root,
      rootExists: existsSync(p.root),
      createdAt: p.createdAt,
      mode: m.mode,
      modeSource: m.source,
      sessionCount: sessions.length,
      lastActivity: sessions[0]?.updatedAt ?? null,
    };
  });
  rows.sort((a, b) => (b.lastActivity ?? '').localeCompare(a.lastActivity ?? ''));
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const recent = all
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 10)
    .map((s) => ({ ...summarise(s), projectName: names.get(s.projectId) ?? s.projectId }));
  return {
    totals: {
      projects: projects.length,
      sessions: all.length,
      evidence: evidence.length,
      qualifyingEvidence: evidence.filter((e) => (e.source === 'verification' || e.source === 'independent') && typeof e.score === 'number').length,
      aiAssistedActivity: evidence.filter((e) => e.source === 'ai_assisted').length,
    },
    projects: rows,
    recentSessions: recent,
    dataDir: store.home,
  };
}

export function skills(store: LocalStore) {
  return { profiles: buildProfiles(store.allEvidence()) };
}

const inc = (m: Record<string, number>, k: string, by = 1) => {
  m[k] = (m[k] ?? 0) + by;
};

/**
 * AI usage patterns. Deliberately descriptive: counts and distributions, never a "dependency score".
 * Heavy use of complete-solution levels is normal for experienced engineers and is not evaluated here.
 */
export function insights(store: LocalStore) {
  const sessions = store.listProjects().flatMap((p) => store.listSessions(p.id));
  const evidence = store.allEvidence();
  const modes: Record<string, number> = {};
  const levels: Record<string, number> = { '0': 0, '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0 };
  const kinds: Record<string, number> = {};
  const models: Record<string, number> = {};
  let withheldBlocks = 0;
  let sessionsWithWithheld = 0;
  let hintEscalations = 0;
  let blockedByPolicy = 0;
  let commandsRun = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  for (const s of sessions) {
    if (s.kind === 'verify') {
      inc(kinds, s.kind);
      continue;
    }
    inc(modes, s.policy.mode);
    inc(levels, String(s.policy.level));
    inc(kinds, s.kind);
    inc(models, `${s.provider}/${s.model}`);
    const w = withheld(s);
    withheldBlocks += w;
    if (w > 0) sessionsWithWithheld++;
    hintEscalations += s.events.filter((e) => e.type === 'hint.escalated').length;
    blockedByPolicy += s.events.filter((e) => e.type === 'policy.blocked').length;
    commandsRun += s.events.filter((e) => e.type === 'command.run').length;
    inputTokens += s.usage.inputTokens;
    outputTokens += s.usage.outputTokens;
  }
  const verification = evidence.filter((e) => e.source === 'verification');
  const scored = verification.filter((e) => typeof e.score === 'number');
  const avg = scored.length ? scored.reduce((a, e) => a + (e.score as number), 0) / scored.length : null;
  return {
    sessions: sessions.filter((s) => s.kind !== 'verify').length,
    modeDistribution: modes,
    levelDistribution: levels,
    kinds,
    models,
    guard: { withheldBlocks, sessionsWithWithheld },
    hintEscalations,
    blockedByPolicy,
    commandsRun,
    tokens: { input: inputTokens, output: outputTokens },
    verification: {
      answered: scored.length,
      skipped: verification.length - scored.length,
      averageScore: avg === null ? null : Number(avg.toFixed(3)),
    },
  };
}

export function audit(store: LocalStore, limit: number): { records: AuditRecord[]; total: number } {
  const all = store.readAudit();
  return { records: all.slice(-limit).reverse(), total: all.length };
}
