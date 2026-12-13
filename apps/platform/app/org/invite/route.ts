import { randomBytes } from 'node:crypto';
import { sha256 } from '@/lib/crypto';
import { db } from '@/lib/db';
import { redirectTo } from '@/lib/http';
import { orgAction } from '@/lib/org-actions';

/** Admins create an invite code (7 days, 25 uses). The code is shown once and stored only as a hash. */
export async function POST(req: Request) {
  return orgAction(req, 'admin', async ({ user, m }) => {
    const code = `dfi_${randomBytes(24).toString('base64url')}`;
    await db().query('INSERT INTO org_invites (code_hash, org_id, created_by, expires_at) VALUES ($1, $2, $3, now() + interval \'7 days\')', [sha256(code), m!.orgId, user.id]);
    return redirectTo(`/org?invite=${encodeURIComponent(code)}`);
  });
}
