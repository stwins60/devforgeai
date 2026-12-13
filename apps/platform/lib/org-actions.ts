import { currentUser, type User } from './auth';
import { forbidden, redirectTo, sameOrigin } from './http';
import { membership, isAdmin, type Membership } from './orgs';

/** Common guard for /org form posts: same-origin, signed in, and (optionally) an org role. */
export async function orgAction(
  req: Request,
  need: 'none' | 'member' | 'admin' | 'owner',
  fn: (ctx: { user: User; m: Membership | null; form: FormData }) => Promise<Response>,
): Promise<Response> {
  if (!sameOrigin(req)) return forbidden();
  const user = await currentUser();
  if (!user) return redirectTo('/login?next=/org');
  const m = await membership(user.id);
  if (need === 'member' && !m) return redirectTo('/org?error=not_member');
  if (need === 'admin' && !isAdmin(m)) return redirectTo('/org?error=not_admin');
  if (need === 'owner' && m?.role !== 'owner') return redirectTo('/org?error=not_owner');
  return fn({ user, m, form: await req.formData() });
}
