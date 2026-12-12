/** Deterministic exit codes shared by every interface (see docs/architecture/CLI_SPEC.md). */
export const ExitCode = {
  OK: 0,
  ERROR: 1,
  USAGE: 2,
  CONFIG: 3,
  PROVIDER: 4,
  PERMISSION_DENIED: 5,
  POLICY_BLOCKED: 6,
  INTERRUPTED: 130,
} as const;
export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

export type ErrorCode =
  | 'usage'
  | 'config_invalid'
  | 'config_secret_detected'
  | 'not_initialized'
  | 'not_a_repository'
  | 'provider_unavailable'
  | 'provider_error'
  | 'permission_denied'
  | 'policy_blocked'
  | 'path_outside_workspace'
  | 'sensitive_file'
  | 'not_found'
  | 'not_authenticated'
  | 'platform_error'
  | 'interrupted'
  | 'internal';

const EXIT_FOR: Record<ErrorCode, ExitCodeValue> = {
  usage: ExitCode.USAGE,
  config_invalid: ExitCode.CONFIG,
  config_secret_detected: ExitCode.CONFIG,
  not_initialized: ExitCode.CONFIG,
  not_a_repository: ExitCode.USAGE,
  provider_unavailable: ExitCode.PROVIDER,
  provider_error: ExitCode.PROVIDER,
  permission_denied: ExitCode.PERMISSION_DENIED,
  policy_blocked: ExitCode.POLICY_BLOCKED,
  path_outside_workspace: ExitCode.PERMISSION_DENIED,
  sensitive_file: ExitCode.PERMISSION_DENIED,
  not_found: ExitCode.ERROR,
  not_authenticated: ExitCode.CONFIG,
  platform_error: ExitCode.ERROR,
  interrupted: ExitCode.INTERRUPTED,
  internal: ExitCode.ERROR,
};

export class DevForgeError extends Error {
  readonly code: ErrorCode;
  readonly exitCode: ExitCodeValue;
  readonly hint?: string;
  constructor(code: ErrorCode, message: string, hint?: string) {
    super(message);
    this.name = 'DevForgeError';
    this.code = code;
    this.exitCode = EXIT_FOR[code];
    this.hint = hint;
  }
  toJSON(): { error: { code: ErrorCode; message: string; hint?: string; exitCode: number } } {
    return { error: { code: this.code, message: this.message, hint: this.hint, exitCode: this.exitCode } };
  }
}
