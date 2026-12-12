import type { OrgPolicy } from '../config/schema.js';
import { DevForgeError } from '../errors.js';
import { LEVEL_NAMES, MODE_PROFILES, type AssistanceLevel, type Mode } from './modes.js';

export interface PolicyInput {
  mode: Mode;
  /** Level explicitly requested for this interaction (flag or `hint --level`). */
  requestedLevel?: number;
  /** Current level of the session being continued (after hint escalations). */
  sessionLevel?: number;
  /** Project/user configured default level. */
  configuredDefaultLevel?: number;
  allowUserOverride: boolean;
  orgPolicy: OrgPolicy;
  /** Demonstrated proficiency for the detected skill, if any (adaptive adjustment). */
  demonstratedProficiency?: 'not_assessed' | 'foundational' | 'developing' | 'proficient' | 'advanced' | 'expert';
}

export interface PolicyDecision {
  mode: Mode;
  level: AssistanceLevel;
  levelName: string;
  maxLevel: AssistanceLevel;
  /** True when the engine may call a model that could produce solutions. */
  allowModelCall: boolean;
  /** Human-readable reasons for how the level was chosen; shown with --verbose and stored in the session. */
  reasons: string[];
  clamped: boolean;
}

function clamp(n: number, lo: number, hi: number): AssistanceLevel {
  return Math.max(lo, Math.min(hi, Math.round(n))) as AssistanceLevel;
}

/**
 * Decide the assistance level for one interaction. Pure function: every enforcement point
 * (prompt construction, output guard, tool permissions) consumes this decision rather than
 * re-deriving it, so policy is applied consistently across CLI, editor and MCP interfaces.
 */
export function decideAssistance(input: PolicyInput): PolicyDecision {
  const profile = MODE_PROFILES[input.mode];
  const reasons: string[] = [];

  if (input.orgPolicy.forbidden_modes?.includes(input.mode)) {
    throw new DevForgeError('policy_blocked', `Mode "${input.mode}" is disabled by organisation policy.`);
  }

  let maxLevel = profile.maxLevel;
  if (input.orgPolicy.max_assistance_level !== undefined && input.orgPolicy.max_assistance_level < maxLevel) {
    maxLevel = input.orgPolicy.max_assistance_level as AssistanceLevel;
    reasons.push(`organisation policy caps assistance at level ${maxLevel}`);
  }

  let level: number;
  if (input.requestedLevel !== undefined) {
    if (!input.allowUserOverride && input.requestedLevel !== (input.configuredDefaultLevel ?? profile.defaultLevel)) {
      throw new DevForgeError('policy_blocked', 'Assistance level overrides are disabled by project configuration.');
    }
    level = input.requestedLevel;
    reasons.push(`level ${level} requested explicitly`);
  } else if (input.sessionLevel !== undefined) {
    level = input.sessionLevel;
    reasons.push(`continuing session at level ${level}`);
  } else if (input.configuredDefaultLevel !== undefined && input.mode !== 'independent' && input.mode !== 'assessment') {
    level = input.configuredDefaultLevel;
    reasons.push(`project default level ${level}`);
  } else {
    level = profile.defaultLevel;
    reasons.push(`${input.mode} mode default level ${level}`);
    // Adaptive adjustment: demonstrated competence earns less friction in teaching modes.
    // Heavy AI use is never treated as evidence of low competence, so there is no downward adjustment.
    if ((input.mode === 'learning' || input.mode === 'guided') && input.demonstratedProficiency) {
      if (['proficient', 'advanced', 'expert'].includes(input.demonstratedProficiency)) {
        level += 1;
        reasons.push(`+1 for demonstrated ${input.demonstratedProficiency} proficiency in this area`);
      }
    }
  }

  const finalLevel = clamp(level, 0, maxLevel);
  const clamped = finalLevel !== level;
  if (clamped) reasons.push(`clamped from ${level} to ${finalLevel} (mode/organisation maximum ${maxLevel})`);

  return {
    mode: input.mode,
    level: finalLevel,
    levelName: LEVEL_NAMES[finalLevel],
    maxLevel,
    allowModelCall: profile.allowSolutionModelCalls && finalLevel > 0,
    reasons,
    clamped,
  };
}

/** Next level for `devforge hint` (progressive escalation by one step, capped). */
export function escalate(current: AssistanceLevel, maxLevel: AssistanceLevel, to?: number): AssistanceLevel {
  const target = to ?? current + 1;
  return clamp(target, 0, maxLevel);
}
