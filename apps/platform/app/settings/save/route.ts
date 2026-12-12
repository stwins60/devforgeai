import { currentUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { forbidden, redirectTo, sameOrigin, str } from '@/lib/http';
import { providerSettingsSchema } from '@/lib/validation';

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  const user = await currentUser();
  if (!user) return redirectTo('/login?next=/settings');
  const form = await req.formData();
  const parsed = providerSettingsSchema.safeParse({
    provider: str(form, 'provider'),
    model: str(form, 'model'),
    baseUrl: str(form, 'baseUrl') || undefined,
  });
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? 'provider');
    return redirectTo(`/settings?error=${field === 'baseUrl' ? 'azure_endpoint' : field === 'modelProvider' ? 'model_provider' : field === 'model' ? 'model' : 'provider'}`);
  }
  const { provider, model, baseUrl } = parsed.data;
  await db().query(
    `INSERT INTO user_settings (user_id, provider, model, base_url) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id) DO UPDATE SET provider = EXCLUDED.provider, model = EXCLUDED.model, base_url = EXCLUDED.base_url, updated_at = now()`,
    [user.id, provider, model, baseUrl ?? null],
  );
  return redirectTo('/settings?saved=1');
}
