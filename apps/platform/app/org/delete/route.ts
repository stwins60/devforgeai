import { db } from '@/lib/db';
import { redirectTo, str } from '@/lib/http';
import { orgAction } from '@/lib/org-actions';

export async function POST(req: Request) {
  return orgAction(req, 'owner', async ({ m, form }) => {
    if (str(form, 'confirm').trim() !== m!.name) return redirectTo('/org?error=confirm');
    await db().query('DELETE FROM organizations WHERE id = $1', [m!.orgId]);
    return redirectTo('/org?deleted=1');
  });
}
