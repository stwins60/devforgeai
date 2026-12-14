import { MODES } from '../assistance/modes.js';

export { LEVEL_NAMES } from '../assistance/modes.js';

/**
 * Personal preferences chosen on the web platform's Settings page and applied by `devforge sync` to the
 * user config. Only these keys, only these values: the server can't set anything else (no permissions,
 * endpoints or security switches), and an organisation policy still caps the mode and level.
 */
/** Assessment mode is started per assessment, never as a default. */
export const WEB_PREFERENCE_MODES = MODES.filter((m) => m !== 'assessment');
export const WEB_VERIFICATION = ['off', 'on_request', 'adaptive'] as const;

export interface WebPreferences {
  defaultMode: string | null;
  defaultLevel: number | null;
  verification: string | null;
  sessionRetentionDays: number | null;
}

const PREFERENCE_KEYS: Record<keyof WebPreferences, string> = {
  defaultMode: 'assistance.default_mode',
  defaultLevel: 'assistance.default_level',
  verification: 'learning.verification',
  sessionRetentionDays: 'data.session_retention_days',
};

/** Validate preferences received from (or submitted to) the platform. Unset values are null. */
export function validateWebPreferences(x: unknown): { ok: true; value: WebPreferences } | { ok: false; error: string; field: keyof WebPreferences } {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const v: WebPreferences = { defaultMode: null, defaultLevel: null, verification: null, sessionRetentionDays: null };
  const m = o.defaultMode;
  if (m !== null && m !== undefined) {
    if (typeof m !== 'string' || !(WEB_PREFERENCE_MODES as readonly string[]).includes(m)) return { ok: false, error: 'unknown mode', field: 'defaultMode' };
    v.defaultMode = m;
  }
  const l = o.defaultLevel;
  if (l !== null && l !== undefined) {
    if (typeof l !== 'number' || !Number.isInteger(l) || l < 0 || l > 6) return { ok: false, error: 'level must be 0-6', field: 'defaultLevel' };
    v.defaultLevel = l;
  }
  const ver = o.verification;
  if (ver !== null && ver !== undefined) {
    if (typeof ver !== 'string' || !(WEB_VERIFICATION as readonly string[]).includes(ver)) return { ok: false, error: 'unknown verification setting', field: 'verification' };
    v.verification = ver;
  }
  const d = o.sessionRetentionDays;
  if (d !== null && d !== undefined) {
    if (typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 3650) return { ok: false, error: 'retention must be 1-3650 days', field: 'sessionRetentionDays' };
    v.sessionRetentionDays = d;
  }
  return { ok: true, value: v };
}

/** The user-config keys to write for the preferences that are set (null = leave the local value alone). */
export function preferenceEntries(p: WebPreferences): [key: string, value: string | number][] {
  return (Object.keys(PREFERENCE_KEYS) as (keyof WebPreferences)[]).filter((k) => p[k] !== null).map((k) => [PREFERENCE_KEYS[k], p[k] as string | number]);
}
