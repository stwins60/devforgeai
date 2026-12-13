import { sha256 } from '@/lib/crypto';
import { db } from '@/lib/db';
import { redirectTo, str } from '@/lib/http';
import { orgAction } from '@/lib/org-actions';
import { rateLimit } from '@/lib/rate-limit';

export async function POST(req: Request) {
  return orgAction(req, 'none', async ({ user, m, form }) => {
    if (m) return redirectTo('/org?error=already_member');
    if (!rateLimit(`org-join:${user.id}`, 10, 15 * 60_000)) return redirectTo('/org?error=rate_limited');
    const code = str(form, 'code').trim();
    if (!/^dfi_[A-Za-z0-9_-]{32}$/.test(code)) return redirectTo('/org?error=invite');
    const client = await db().connect();
    try {
      await client.query('BEGIN');
      // Lock the invite row so concurrent joins cannot exceed max_uses.
      const { rows } = await client.query<{ org_id: string }>(
        `UPDATE org_invites SET uses = uses + 1
         WHERE code_hash = $1 AND revoked_at IS NULL AND expires_at > now() AND uses < max_uses
         RETURNING org_id`,
        [sha256(code)],
      );
      if (!rows[0]) {
        await client.query('ROLLBACK');
        return redirectTo('/org?error=invite');
      }
      await client.query('INSERT INTO org_members (org_id, user_id, role, share_insights) VALUES ($1, $2, $3, $4)', [rows[0].org_id, user.id, 'member', str(form, 'share') === 'on']);
      await client.query('COMMIT');
    } catch {
      await client.query('ROLLBACK');
      return redirectTo('/org?error=already_member');
    } finally {
      client.release();
    }
    return redirectTo('/org?joined=1');
  });
}
