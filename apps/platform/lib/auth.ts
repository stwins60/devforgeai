import { cookies } from 'next/headers';
import { db } from './db';
import { randomToken, sha256 } from './crypto';
import { publicUrl, SESSION_COOKIE, SESSION_TTL_DAYS } from './config';

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface CookieSpec {
  name: string;
  value: string;
  options: { httpOnly: true; secure: boolean; sameSite: 'lax'; path: '/'; expires: Date };
}

function cookieSpec(value: string, expires: Date): CookieSpec {
  return {
    name: SESSION_COOKIE,
    value,
    options: { httpOnly: true, secure: publicUrl().protocol === 'https:', sameSite: 'lax', path: '/', expires },
  };
}

/** Creates a server-side session; only sha256(token) is stored. Returns the cookie to set. */
export async function createSession(userId: string): Promise<CookieSpec> {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000);
  await db().query('INSERT INTO auth_sessions (id, user_id, expires_at) VALUES ($1, $2, $3)', [sha256(token), userId, expires]);
  // Opportunistic cleanup of expired sessions.
  await db().query('DELETE FROM auth_sessions WHERE expires_at < now()');
  return cookieSpec(token, expires);
}

export function clearedCookie(): CookieSpec {
  return cookieSpec('', new Date(0));
}

export async function destroySession(token: string | undefined): Promise<void> {
  if (token) await db().query('DELETE FROM auth_sessions WHERE id = $1', [sha256(token)]);
}

/** The signed-in user for this request, or null. */
export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const { rows } = await db().query<User>(
    `SELECT u.id, u.email, u.name FROM auth_sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.expires_at > now()`,
    [sha256(token)],
  );
  return rows[0] ?? null;
}

/** CLI bearer token → user (tokens are issued only through device login). */
export async function bearerUser(req: Request): Promise<(User & { tokenId: string }) | null> {
  const header = req.headers.get('authorization') ?? '';
  const m = /^Bearer (dfp_[A-Za-z0-9_-]{43})$/.exec(header);
  if (!m) return null;
  const { rows } = await db().query<User & { tokenId: string }>(
    `UPDATE api_tokens t SET last_used_at = now() FROM users u
     WHERE t.token_hash = $1 AND t.revoked_at IS NULL AND u.id = t.user_id
     RETURNING u.id, u.email, u.name, t.id AS "tokenId"`,
    [sha256(m[1]!)],
  );
  return rows[0] ?? null;
}
