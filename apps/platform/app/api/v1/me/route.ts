import { NextResponse } from 'next/server';
import { bearerUser } from '@/lib/auth';
import { apiError } from '@/lib/http';

export async function GET(req: Request) {
  const user = await bearerUser(req);
  if (!user) return apiError(401, 'unauthorized', 'Invalid or revoked token.');
  return NextResponse.json({ email: user.email, name: user.name }, { headers: { 'Cache-Control': 'no-store' } });
}
