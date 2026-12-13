import { db } from '@/lib/db';
import { redirectTo } from '@/lib/http';
import { orgAction } from '@/lib/org-actions';

export async function POST(req: Request) {
  return orgAction(req, 'member', async ({ user, m }) => {
    if (m!.role === 'owner') return redirectTo('/org?error=owner_leave');
    await db().query('DELETE FROM org_members WHERE user_id = $1', [user.id]);
    return redirectTo('/org?left=1');
  });
}
