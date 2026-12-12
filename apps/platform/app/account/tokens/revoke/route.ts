import { currentUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { forbidden, redirectTo, sameOrigin, str } from '@/lib/http';

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  const user = await currentUser();
  if (!user) return redirectTo('/login?next=/dashboard');
  const id = str(await req.formData(), 'id');
  if (/^[0-9a-f-]{36}$/.test(id)) {
    await db().query('UPDATE api_tokens SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL', [id, user.id]);
  }
  return redirectTo('/dashboard#devices');
}
