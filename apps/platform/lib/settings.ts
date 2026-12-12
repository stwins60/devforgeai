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
