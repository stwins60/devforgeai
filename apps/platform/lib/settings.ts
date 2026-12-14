import { db } from './db';

export interface ProviderSettings {
  provider: string;
  model: string;
  baseUrl: string | null;
  updatedAt: string;
}

export async function getSettings(userId: string): Promise<ProviderSettings | null> {
  const { rows } = await db().query<{ provider: string; model: string; base_url: string | null; updated_at: Date }>(
    'SELECT provider, model, base_url, updated_at FROM user_settings WHERE user_id = $1',
    [userId],
  );
  const r = rows[0];
  return r ? { provider: r.provider, model: r.model, baseUrl: r.base_url, updatedAt: r.updated_at.toISOString() } : null;
}

export interface Preferences {
  defaultMode: string | null;
  defaultLevel: number | null;
  verification: string | null;
  sessionRetentionDays: number | null;
  updatedAt: string;
}

export async function getPreferences(userId: string): Promise<Preferences | null> {
  const { rows } = await db().query<{ default_mode: string | null; default_level: number | null; verification: string | null; session_retention_days: number | null; updated_at: Date }>(
    'SELECT default_mode, default_level, verification, session_retention_days, updated_at FROM user_preferences WHERE user_id = $1',
    [userId],
  );
  const r = rows[0];
  return r
    ? { defaultMode: r.default_mode, defaultLevel: r.default_level, verification: r.verification, sessionRetentionDays: r.session_retention_days, updatedAt: r.updated_at.toISOString() }
    : null;
}
