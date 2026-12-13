import type { LocalState } from '../storage/store.js';
import type { SkillProfile } from './profile.js';

/**
 * Knowledge retention scheduling. A skill with qualifying evidence gets a refresh date from an
 * expanding interval (see profile.ts). Refresh prompts are suggestions only: they can be snoozed per
 * skill or switched off, and they are shown at most once a day.
 */
export interface RetentionState {
  snoozedUntil: Record<string, string>;
  promptsOff?: boolean;
  lastPromptAt?: string;
}

export function retentionState(st: LocalState): RetentionState {
  return st.retention ?? { snoozedUntil: {} };
}

export interface DueRefresh {
  skill: string;
  name: string;
  refreshDue: string;
  overdueDays: number;
}

/** Skills whose refresh date has passed and that are not snoozed. Most overdue first. */
export function dueRefreshes(profiles: readonly SkillProfile[], st: RetentionState, now: Date = new Date()): DueRefresh[] {
  return profiles
    .filter((p) => p.refreshDue && Date.parse(p.refreshDue) <= now.getTime())
    .filter((p) => !(st.snoozedUntil[p.skill] && Date.parse(st.snoozedUntil[p.skill]!) > now.getTime()))
    .map((p) => ({ skill: p.skill, name: p.name, refreshDue: p.refreshDue!, overdueDays: Math.floor((now.getTime() - Date.parse(p.refreshDue!)) / 86_400_000) }))
    .sort((a, b) => b.overdueDays - a.overdueDays);
}

/** Whether to show the end-of-session refresh nudge now (on, something due, not already shown today). */
export function shouldNudge(st: RetentionState, due: readonly DueRefresh[], now: Date = new Date()): boolean {
  if (st.promptsOff || due.length === 0) return false;
  return !st.lastPromptAt || now.getTime() - Date.parse(st.lastPromptAt) >= 20 * 3_600_000;
}
