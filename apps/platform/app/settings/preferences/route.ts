import { validateWebPreferences } from '@devforge/core/preferences';
import { currentUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { forbidden, redirectTo, sameOrigin, str } from '@/lib/http';

/** Optional integer field: empty = not set. Anything else that isn't a plain integer is rejected. */
function intOrNull(v: string): number | null | 'invalid' {
  if (v === '') return null;
  return /^\d{1,5}$/.test(v) ? Number(v) : 'invalid';
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  const user = await currentUser();
  if (!user) return redirectTo('/login?next=/settings');
  const form = await req.formData();
  const level = intOrNull(str(form, 'defaultLevel'));
  const days = intOrNull(str(form, 'sessionRetentionDays'));
  if (level === 'invalid') return redirectTo('/settings?error=pref_defaultLevel');
  if (days === 'invalid') return redirectTo('/settings?error=pref_sessionRetentionDays');
  const v = validateWebPreferences({
    defaultMode: str(form, 'defaultMode') || null,
    defaultLevel: level,
    verification: str(form, 'verification') || null,
    sessionRetentionDays: days,
  });
  if (!v.ok) return redirectTo(`/settings?error=pref_${v.field}`);
  const p = v.value;
  await db().query(
    `INSERT INTO user_preferences (user_id, default_mode, default_level, verification, session_retention_days) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id) DO UPDATE SET default_mode = EXCLUDED.default_mode, default_level = EXCLUDED.default_level,
       verification = EXCLUDED.verification, session_retention_days = EXCLUDED.session_retention_days, updated_at = now()`,
    [user.id, p.defaultMode, p.defaultLevel, p.verification, p.sessionRetentionDays],
  );
  return redirectTo('/settings?saved=preferences');
}
