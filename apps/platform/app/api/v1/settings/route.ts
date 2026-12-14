import { NextResponse } from 'next/server';
import { bearerUser } from '@/lib/auth';
import { apiError } from '@/lib/http';
import { getPreferences, getSettings } from '@/lib/settings';

/** The CLI's view of the user's provider/model choice and personal preferences (applied by `devforge sync`). */
export async function GET(req: Request) {
  const user = await bearerUser(req);
  if (!user) return apiError(401, 'unauthorized', 'Invalid or revoked token.');
  const [settings, preferences] = await Promise.all([getSettings(user.id), getPreferences(user.id)]);
  return NextResponse.json({ settings, preferences }, { headers: { 'Cache-Control': 'no-store' } });
}
