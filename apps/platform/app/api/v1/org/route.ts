import { NextResponse } from 'next/server';
import { bearerUser } from '@/lib/auth';
import { apiError } from '@/lib/http';
import { membership } from '@/lib/orgs';

/** The CLI's view of the user's organisation policy (applied by `devforge sync`; it can only tighten). */
export async function GET(req: Request) {
  const user = await bearerUser(req);
  if (!user) return apiError(401, 'unauthorized', 'Invalid or revoked token.');
  const m = await membership(user.id);
  return NextResponse.json(
    m ? { org: { id: m.orgId, name: m.name, role: m.role }, policy: m.policy, policyUpdatedAt: m.policyUpdatedAt } : { org: null, policy: null, policyUpdatedAt: null },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
