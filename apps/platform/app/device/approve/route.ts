import { currentUser } from '@/lib/auth';
import { normalizeUserCode } from '@/lib/crypto';
import { db } from '@/lib/db';
import { forbidden, redirectTo, sameOrigin, str } from '@/lib/http';

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  const user = await currentUser();
  if (!user) return redirectTo('/login?next=/device');
  const form = await req.formData();
  const code = normalizeUserCode(str(form, 'code'));
  const decision = str(form, 'decision') === 'approve' ? 'approved' : 'denied';
  if (!code) return redirectTo('/device?error=invalid');
  const { rowCount } = await db().query(
    `UPDATE device_codes SET status = $1, user_id = $2 WHERE user_code = $3 AND status = 'pending' AND expires_at > now()`,
    [decision, user.id, code],
  );
  if (!rowCount) return redirectTo(`/device?error=invalid`);
  return redirectTo(`/device?result=${decision}`);
}
