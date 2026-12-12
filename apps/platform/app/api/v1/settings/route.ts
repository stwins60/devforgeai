import { NextResponse } from 'next/server';
import { bearerUser } from '@/lib/auth';
import { apiError } from '@/lib/http';
import { getSettings } from '@/lib/settings';

/** The CLI's view of the user's provider/model choice (applied by `devforge sync`). */
export async function GET(req: Request) {
  const user = await bearerUser(req);
  if (!user) return apiError(401, 'unauthorized', 'Invalid or revoked token.');
  return NextResponse.json({ settings: await getSettings(user.id) }, { headers: { 'Cache-Control': 'no-store' } });
}
