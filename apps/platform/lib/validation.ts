import { z } from 'zod';
import { MODEL_ID_PATTERN, WEB_SETTINGS_PROVIDERS, isAzureEndpoint, modelProviderMismatch } from '@devforge/core/presets';

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const passwordSchema = z.string().min(10, 'too_short').max(128, 'too_long');

export const signupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

const iso = z.string().max(40).refine((s) => !Number.isNaN(Date.parse(s)), 'invalid date');
const projectId = z.string().regex(/^[0-9a-f]{16}$/);
const localId = z.string().regex(/^[a-z]{2,4}_[0-9]{8}_[0-9a-f]{8}$/);

export const syncSchema = z.object({
  projects: z.array(z.object({ id: projectId, name: z.string().min(1).max(200) })).max(500),
  sessions: z
    .array(
      z.looseObject({
        id: localId,
        projectId,
        kind: z.string().max(20),
        title: z.string().max(500),
        createdAt: iso,
        policy: z.looseObject({ mode: z.string().max(20), level: z.number().int().min(0).max(6) }),
        messages: z.array(z.looseObject({ role: z.enum(['user', 'assistant']), content: z.string().max(200_000) })).max(500),
      }),
    )
    .max(200),
  evidence: z
    .array(
      z.looseObject({
        id: localId,
        projectId,
        skill: z.string().max(64),
        source: z.enum(['ai_assisted', 'independent', 'verification', 'self_reported']),
        score: z.number().min(0).max(1).nullable(),
        confidence: z.number().min(0).max(1),
        timestamp: iso,
      }),
    )
    .max(5000),
});
export type SyncPayload = z.infer<typeof syncSchema>;

export const MAX_SYNC_BYTES = 5 * 1024 * 1024;

/** Provider settings form (/settings). Keys are never part of it. */
export const providerSettingsSchema = z
  .object({
    provider: z.enum(WEB_SETTINGS_PROVIDERS),
    model: z.string().trim().regex(MODEL_ID_PATTERN, 'model'),
    baseUrl: z.string().trim().max(300).optional(),
  })
  .transform((v) => ({ ...v, baseUrl: v.provider === 'azure' ? v.baseUrl?.replace(/\/+$/, '') || undefined : undefined }))
  .refine((v) => v.provider !== 'azure' || (v.baseUrl !== undefined && isAzureEndpoint(v.baseUrl)), { message: 'azure_endpoint', path: ['baseUrl'] })
  .refine((v) => !modelProviderMismatch(v.provider, v.model), { message: 'model_provider', path: ['modelProvider'] });
