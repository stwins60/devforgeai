import type { Evidence } from '../storage/store.js';
import { SkillTaxonomy } from './taxonomy.js';

export type Proficiency = 'not_assessed' | 'foundational' | 'developing' | 'proficient' | 'advanced' | 'expert';

export interface SkillProfile {
  skill: string;
  name: string;
  proficiency: Proficiency;
  /** True when fewer than MIN_QUALIFYING items exist: the band is provisional. */
  insufficientEvidence: boolean;
  confidence: number;
  weightedScore: number | null;
  qualifyingEvidence: number;
  aiAssistedActivity: number;
  lastDemonstrated?: string;
  refreshDue?: string;
  derivation: string;
}

export const HALF_LIFE_DAYS = 90;
export const MIN_QUALIFYING = 2;
const REFRESH_INTERVALS_DAYS = [3, 7, 21, 60];

export function band(score: number): Exclude<Proficiency, 'not_assessed'> {
  if (score < 0.2) return 'foundational';
  if (score < 0.45) return 'developing';
  if (score < 0.7) return 'proficient';
  if (score < 0.85) return 'advanced';
  return 'expert';
}

/**
 * Derive per-skill profiles from evidence. Only `independent` and `verification` evidence with a score
 * moves proficiency. AI-assisted activity is reported but never raises or lowers the estimate.
 */
export function buildProfiles(evidence: readonly Evidence[], now: Date = new Date(), taxonomy: SkillTaxonomy = new SkillTaxonomy()): SkillProfile[] {
  const bySkill = new Map<string, Evidence[]>();
  for (const e of evidence) {
    const list = bySkill.get(e.skill) ?? [];
    list.push(e);
    bySkill.set(e.skill, list);
  }
  const out: SkillProfile[] = [];
  for (const [skill, items] of bySkill) {
    const qualifying = items.filter((e) => (e.source === 'independent' || e.source === 'verification') && typeof e.score === 'number');
    const assisted = items.filter((e) => e.source === 'ai_assisted').length;
    const name = taxonomy.byId(skill)?.name ?? skill;
    if (qualifying.length === 0) {
      out.push({
        skill,
        name,
        proficiency: 'not_assessed',
        insufficientEvidence: true,
        confidence: 0,
        weightedScore: null,
        qualifyingEvidence: 0,
        aiAssistedActivity: assisted,
        derivation: `No independent or verification evidence yet (${assisted} AI-assisted session(s) recorded as activity only).`,
      });
      continue;
    }
    let wSum = 0;
    let sSum = 0;
    let cSum = 0;
    for (const e of qualifying) {
      const ageDays = Math.max(0, (now.getTime() - Date.parse(e.timestamp)) / 86_400_000);
      const w = Math.pow(0.5, ageDays / HALF_LIFE_DAYS) * Math.max(0.05, e.confidence);
      wSum += w;
      sSum += w * (e.score as number);
      cSum += e.confidence;
    }
    const weighted = sSum / wSum;
    const meanConf = cSum / qualifying.length;
    const countFactor = Math.min(1, qualifying.length / 5);
    const latest = qualifying.map((e) => e.timestamp).sort().at(-1)!;
    const recency = Math.pow(0.5, (now.getTime() - Date.parse(latest)) / 86_400_000 / HALF_LIFE_DAYS);
    const confidence = Number((meanConf * (0.4 + 0.6 * countFactor) * (0.5 + 0.5 * recency)).toFixed(2));
    const intervalIdx = Math.min(qualifying.length - 1, REFRESH_INTERVALS_DAYS.length - 1);
    const refreshDue = new Date(Date.parse(latest) + REFRESH_INTERVALS_DAYS[intervalIdx]! * 86_400_000).toISOString();
    const insufficient = qualifying.length < MIN_QUALIFYING;
    out.push({
      skill,
      name,
      proficiency: band(weighted),
      insufficientEvidence: insufficient,
      confidence,
      weightedScore: Number(weighted.toFixed(3)),
      qualifyingEvidence: qualifying.length,
      aiAssistedActivity: assisted,
      lastDemonstrated: latest,
      refreshDue,
      derivation:
        `Recency-weighted mean (half-life ${HALF_LIFE_DAYS}d) of ${qualifying.length} verification/independent result(s) = ${weighted.toFixed(2)}; ` +
        `bands <0.2 foundational, <0.45 developing, <0.7 proficient, <0.85 advanced, else expert.` +
        (insufficient ? ` Provisional: fewer than ${MIN_QUALIFYING} qualifying results.` : '') +
        (assisted ? ` ${assisted} AI-assisted session(s) are activity only and do not change this estimate.` : ''),
    });
  }
  const order = new Map(taxonomy.skills.map((s, i) => [s.id, i]));
  return out.sort((a, b) => (b.qualifyingEvidence - a.qualifyingEvidence) || ((order.get(a.skill) ?? 99) - (order.get(b.skill) ?? 99)));
}
