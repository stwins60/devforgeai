import { NextResponse } from 'next/server';
import { bearerUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { apiError } from '@/lib/http';
import { MAX_SYNC_BYTES, syncSchema } from '@/lib/validation';

/** `devforge sync`: idempotent upsert of the caller's projects, sessions and evidence. */
export async function POST(req: Request) {
  const user = await bearerUser(req);
  if (!user) return apiError(401, 'unauthorized', 'Invalid or revoked token. Run `devforge login`.');
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > MAX_SYNC_BYTES) return apiError(413, 'too_large', 'Sync batch too large.');
  const text = await req.text();
  if (Buffer.byteLength(text) > MAX_SYNC_BYTES) return apiError(413, 'too_large', 'Sync batch too large.');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return apiError(400, 'invalid_request', 'Body must be JSON.');
  }
  const parsed = syncSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return apiError(400, 'invalid_request', `Invalid sync payload at ${issue?.path.join('.') ?? '?'}: ${issue?.message ?? ''}`);
  }
  const { projects, sessions, evidence } = parsed.data;

  const client = await db().connect();
  try {
    await client.query('BEGIN');
    for (const p of projects) {
      await client.query(
        `INSERT INTO projects (user_id, id, name) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, id) DO UPDATE SET name = EXCLUDED.name, synced_at = now()`,
        [user.id, p.id, p.name],
      );
    }
    for (const s of sessions) {
      await client.query(
        `INSERT INTO sessions (user_id, id, project_id, kind, title, mode, level, created_at, data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (user_id, id) DO UPDATE SET project_id = EXCLUDED.project_id, kind = EXCLUDED.kind, title = EXCLUDED.title,
           mode = EXCLUDED.mode, level = EXCLUDED.level, created_at = EXCLUDED.created_at, data = EXCLUDED.data, synced_at = now()`,
        [user.id, s.id, s.projectId, s.kind, s.title, s.policy.mode, s.policy.level, s.createdAt, JSON.stringify(s)],
      );
    }
    for (const e of evidence) {
      await client.query(
        `INSERT INTO evidence (user_id, id, data) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, id) DO UPDATE SET data = EXCLUDED.data, synced_at = now()`,
        [user.id, e.id, JSON.stringify(e)],
      );
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return NextResponse.json({ projects: projects.length, sessions: sessions.length, evidence: evidence.length });
}
