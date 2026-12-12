import { NextResponse } from 'next/server';
import { bearerUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { apiError } from '@/lib/http';

/** `devforge logout`: revoke the calling token. */
export async function POST(req: Request) {
  const user = await bearerUser(req);
  if (!user) return apiError(401, 'unauthorized', 'Invalid or revoked token.');
  await db().query('UPDATE api_tokens SET revoked_at = now() WHERE id = $1', [user.tokenId]);
  return NextResponse.json({ revoked: true });
}
