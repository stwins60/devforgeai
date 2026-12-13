import { db } from '@/lib/db';
import { redirectTo, str } from '@/lib/http';
import { orgAction } from '@/lib/org-actions';

export async function POST(req: Request) {
  return orgAction(req, 'member', async ({ user, form }) => {
    await db().query('UPDATE org_members SET share_insights = $2 WHERE user_id = $1', [user.id, str(form, 'share') === 'on']);
    return redirectTo('/org?share_saved=1');
  });
}
