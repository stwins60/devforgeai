import { z } from 'zod';
import { MODES } from '../assistance/modes.js';

const level = z.number().int().min(0).max(6);
const permission = z.enum(['deny', 'approval_required', 'allow']);

export const ProviderIdSchema = z.enum(['anthropic', 'openai', 'azure', 'groq', 'gemini', 'openai-compatible', 'mock']);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

/** Project / user configuration (.devforge/config.yaml, ~/.devforge/config.yaml). All sections optional. */
export const ConfigFileSchema = z
  .object({
    version: z.literal(1).default(1),
    project: z
      .object({
        name: z.string().min(1).max(200).optional(),
        languages: z.array(z.string().max(50)).max(50).optional(),
      })
      .strict()
      .optional(),
    ai: z
      .object({
        provider: ProviderIdSchema.optional(),
        model: z.string().min(1).max(200).optional(),
        base_url: z.string().url().optional(),
        /** Name of the environment variable holding the API key — never the key itself. */
        api_key_env: z
          .string()
          .regex(/^[A-Z_][A-Z0-9_]*$/, 'api_key_env must be an environment variable NAME, not a key')
          .optional(),
        max_output_tokens: z.number().int().min(256).max(128000).optional(),
        fallback_enabled: z.boolean().optional(),
      })
      .strict()
      .optional(),
    assistance: z
      .object({
        default_mode: z.enum(MODES).optional(),
        default_level: level.optional(),
        allow_user_override: z.boolean().optional(),
      })
      .strict()
      .optional(),
    learning: z
      .object({
        enabled: z.boolean().optional(),
        verification: z.enum(['off', 'on_request', 'adaptive']).optional(),
        knowledge_retention: z.boolean().optional(),
      })
      .strict()
      .optional(),
    context: z
      .object({
        respect_gitignore: z.boolean().optional(),
        max_files: z.number().int().min(1).max(500).optional(),
        max_file_bytes: z.number().int().min(1024).max(5_000_000).optional(),
        max_tokens: z.number().int().min(1000).max(900_000).optional(),
        exclude: z.array(z.string().max(500)).max(500).optional(),
      })
      .strict()
      .optional(),
    permissions: z
      .object({
        file_read: z.enum(['workspace', 'deny']).optional(),
        file_write: permission.optional(),
        shell_execution: permission.optional(),
        network_access: z.enum(['restricted', 'allow', 'deny']).optional(),
        /** Commands pre-approved for non-interactive use, e.g. "npm test". Matched on argv prefix. */
        allowed_commands: z.array(z.string().min(1).max(300)).max(100).optional(),
        command_timeout_seconds: z.number().int().min(1).max(3600).optional(),
      })
      .strict()
      .optional(),
    security: z
      .object({
        secret_detection: z.boolean().optional(),
        redact_sensitive_data: z.boolean().optional(),
        allow_production_changes: z.boolean().optional(),
      })
      .strict()
      .optional(),
    telemetry: z.object({ enabled: z.boolean().optional() }).strict().optional(),
    /** Local data retention. Honoured from user config only (a repository cannot delete your history). */
    data: z
      .object({
        session_retention_days: z.number().int().min(1).max(3650).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ConfigFile = z.infer<typeof ConfigFileSchema>;

/**
 * Organisation policy (~/.devforge/org-policy.yaml or $DEVFORGE_ORG_POLICY).
 * Ceilings that lower-precedence configuration cannot loosen.
 */
export const OrgPolicySchema = z
  .object({
    version: z.literal(1).default(1),
    max_assistance_level: level.optional(),
    forbidden_modes: z.array(z.enum(MODES)).optional(),
    allowed_providers: z.array(ProviderIdSchema).optional(),
    shell_execution: permission.optional(),
    file_write: permission.optional(),
    denied_commands: z.array(z.string().min(1)).optional(),
    additional_sensitive_patterns: z.array(z.string()).optional(),
    secret_detection_required: z.boolean().optional(),
    telemetry_allowed: z.boolean().optional(),
  })
  .strict();
export type OrgPolicy = z.infer<typeof OrgPolicySchema>;

/** Fully-resolved effective configuration used by the engine. */
export interface ResolvedConfig {
  project: { name: string; languages: string[] };
  ai: {
    provider: ProviderId;
    model: string;
    baseUrl?: string;
    apiKeyEnv: string;
    maxOutputTokens: number;
    fallbackEnabled: boolean;
  };
  assistance: { defaultMode: (typeof MODES)[number]; defaultLevel?: number; allowUserOverride: boolean };
  learning: { enabled: boolean; verification: 'off' | 'on_request' | 'adaptive'; knowledgeRetention: boolean };
  context: {
    respectGitignore: boolean;
    maxFiles: number;
    maxFileBytes: number;
    maxContextTokens: number;
    exclude: string[];
  };
  permissions: {
    fileRead: 'workspace' | 'deny';
    fileWrite: 'deny' | 'approval_required' | 'allow';
    shellExecution: 'deny' | 'approval_required' | 'allow';
    networkAccess: 'restricted' | 'allow' | 'deny';
    allowedCommands: string[];
    commandTimeoutSeconds: number;
  };
  security: { secretDetection: boolean; redactSensitiveData: boolean; allowProductionChanges: boolean };
  telemetry: { enabled: boolean };
  /** Sessions older than this many days are deleted automatically (undefined = keep). */
  data: { sessionRetentionDays?: number };
  orgPolicy: OrgPolicy;
  /** Which files contributed, in precedence order (lowest first). For `devforge config show`. */
  sources: string[];
  /** Non-fatal configuration problems to surface to the developer. */
  warnings: string[];
}
