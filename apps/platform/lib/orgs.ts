import type { Evidence } from '@devforge/core';
import { buildProfiles } from '@devforge/core/competency';
import { db } from './db';

export type Role = 'owner' | 'admin' | 'member';

export interface Membership {
  orgId: string;
  name: string;
  role: Role;
  shareInsights: boolean;
  policy: Record<string, unknown>;
  policyText: string;
  policyUpdatedAt: string | null;
}

/** Minimum number of contributing members before any aggregate is shown (k-anonymity). */
export const K_MIN = 3;

export async function membership(userId: string): Promise<Membership | null> {
  const { rows } = await db().query<{ org_id: string; name: string; role: Role; share_insights: boolean; policy: Record<string, unknown>; policy_text: string; policy_updated_at: Date | null }>(
    `SELECT m.org_id, o.name, m.role, m.share_insights, o.policy, o.policy_text, o.policy_updated_at
     FROM org_members m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $1`,
    [userId],
  );
  const r = rows[0];
  return r ? { orgId: r.org_id, name: r.name, role: r.role, shareInsights: r.share_insights, policy: r.policy, policyText: r.policy_text, policyUpdatedAt: r.policy_updated_at?.toISOString() ?? null } : null;
}

export const isAdmin = (m: Membership | null): boolean => m?.role === 'owner' || m?.role === 'admin';

export interface SkillAggregate {
  skill: string;
  name: string;
  contributors: number;
  bands: Record<string, number>;
}

/**
 * Aggregates over members who opted in. Each member contributes at most one band per skill (their own
 * evidence-based estimate); a skill is shown only when at least K_MIN members contribute to it, and no
 * per-person data leaves this function.
 */
export async function orgInsights(orgId: string): Promise<{ sharing: number; members: number; skills: SkillAggregate[]; hiddenSkills: number; modes: { mode: string; share: number }[] | null }> {
  const q = db();
  const [members, ev, modes] = await Promise.all([
    q.query<{ user_id: string; share_insights: boolean }>('SELECT user_id, share_insights FROM org_members WHERE org_id = $1', [orgId]),
    q.query<{ user_id: string; data: Evidence }>(
      `SELECT e.user_id, e.data FROM evidence e JOIN org_members m ON m.user_id = e.user_id
       WHERE m.org_id = $1 AND m.share_insights`,
      [orgId],
    ),
    q.query<{ mode: string; n: number }>(
      `SELECT s.mode, count(*)::int AS n FROM sessions s JOIN org_members m ON m.user_id = s.user_id
       WHERE m.org_id = $1 AND m.share_insights GROUP BY s.mode`,
      [orgId],
    ),
  ]);
  const sharing = members.rows.filter((m) => m.share_insights).length;
  const byUser = new Map<string, Evidence[]>();
  for (const r of ev.rows) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r.data]);
  const agg = new Map<string, SkillAggregate>();
  for (const evidence of byUser.values()) {
    for (const p of buildProfiles(evidence)) {
      if (p.proficiency === 'not_assessed') continue;
      const a = agg.get(p.skill) ?? { skill: p.skill, name: p.name, contributors: 0, bands: {} };
      a.contributors += 1;
      const band = p.insufficientEvidence ? 'insufficient evidence' : p.proficiency;
      a.bands[band] = (a.bands[band] ?? 0) + 1;
      agg.set(p.skill, a);
    }
  }
  const all = [...agg.values()];
  const shown = all.filter((a) => a.contributors >= K_MIN).sort((a, b) => b.contributors - a.contributors);
  const total = modes.rows.reduce((s, m) => s + m.n, 0);
  return {
    sharing,
    members: members.rows.length,
    skills: shown,
    hiddenSkills: all.length - shown.length,
    modes: sharing >= K_MIN && total > 0 ? modes.rows.map((m) => ({ mode: m.mode, share: m.n / total })).sort((a, b) => b.share - a.share) : null,
  };
}
