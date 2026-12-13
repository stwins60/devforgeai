import { db } from '@/lib/db';
import { redirectTo, str } from '@/lib/http';
import { orgAction } from '@/lib/org-actions';

export async function POST(req: Request) {
  return orgAction(req, 'none', async ({ user, m, form }) => {
    if (m) return redirectTo('/org?error=already_member');
    const name = str(form, 'name').trim();
    if (name.length < 1 || name.length > 100) return redirectTo('/org?error=name');
    const client = await db().connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ id: string }>('INSERT INTO organizations (name, created_by) VALUES ($1, $2) RETURNING id', [name, user.id]);
      await client.query('INSERT INTO org_members (org_id, user_id, role, share_insights) VALUES ($1, $2, $3, $4)', [rows[0]!.id, user.id, 'owner', str(form, 'share') === 'on']);
      await client.query('COMMIT');
    } catch {
      await client.query('ROLLBACK');
      return redirectTo('/org?error=already_member');
    } finally {
      client.release();
    }
    return redirectTo('/org?created=1');
  });
}
