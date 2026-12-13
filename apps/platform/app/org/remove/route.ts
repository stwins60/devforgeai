import { db } from '@/lib/db';
import { redirectTo, str } from '@/lib/http';
import { orgAction } from '@/lib/org-actions';

/** Admins remove members (never the owner, never themselves: use Leave). */
export async function POST(req: Request) {
  return orgAction(req, 'admin', async ({ user, m, form }) => {
    const target = str(form, 'userId');
    if (!/^[0-9a-f-]{36}$/.test(target) || target === user.id) return redirectTo('/org?error=remove');
    await db().query(`DELETE FROM org_members WHERE org_id = $1 AND user_id = $2 AND role <> 'owner'`, [m!.orgId, target]);
    return redirectTo('/org?removed=1');
  });
}
