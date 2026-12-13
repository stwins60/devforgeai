import { parseOrgPolicyText } from '@devforge/core/policy';
import { db } from '@/lib/db';
import { redirectTo, str } from '@/lib/http';
import { orgAction } from '@/lib/org-actions';

export async function POST(req: Request) {
  return orgAction(req, 'admin', async ({ m, form }) => {
    const text = str(form, 'policy');
    const parsed = parseOrgPolicyText(text);
    if (!parsed.ok) return redirectTo(`/org?error=policy&detail=${encodeURIComponent(parsed.error.slice(0, 300))}`);
    await db().query('UPDATE organizations SET policy = $2, policy_text = $3, policy_updated_at = now() WHERE id = $1', [m!.orgId, JSON.stringify(parsed.policy), text.slice(0, 20_000)]);
    return redirectTo('/org?policy_saved=1');
  });
}
