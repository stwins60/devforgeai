/**
 * Secret detection and redaction. Runs locally before any content can leave the process.
 * Patterns are deliberately conservative (prefer false positives: a redacted non-secret
 * costs a little context; a leaked secret costs an incident).
 */
export interface SecretPattern {
  id: string;
  description: string;
  regex: RegExp;
}

export const SECRET_PATTERNS: readonly SecretPattern[] = [
  { id: 'private_key', description: 'PEM private key block', regex: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z ]+ )?PRIVATE KEY-----/g },
  { id: 'aws_access_key_id', description: 'AWS access key id', regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'aws_secret_access_key', description: 'AWS secret access key assignment', regex: /(aws_secret_access_key\s*[=:]\s*["']?)[A-Za-z0-9/+=]{40}/gi },
  { id: 'github_token', description: 'GitHub token', regex: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/g },
  { id: 'anthropic_key', description: 'Anthropic API key', regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { id: 'openai_key', description: 'OpenAI-style API key', regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/g },
  { id: 'slack_token', description: 'Slack token', regex: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g },
  { id: 'google_api_key', description: 'Google API key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: 'stripe_key', description: 'Stripe secret key', regex: /\b(?:sk|rk)_live_[0-9a-zA-Z]{20,}\b/g },
  { id: 'jwt', description: 'JSON Web Token', regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { id: 'connection_string', description: 'Credentials in a connection URL', regex: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]{3,}(@)/gi },
  {
    id: 'generic_assignment',
    description: 'Password/secret/token assignment',
    regex: /((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["'])(?!\[REDACTED)([^"'\s]{8,})(["'])/gi,
  },
];

export interface SecretFinding {
  patternId: string;
  line: number;
}

export interface RedactionResult {
  text: string;
  findings: SecretFinding[];
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** Replace detected secrets with `[REDACTED:<pattern>]`, preserving assignment prefixes for readability. */
export function redactSecrets(input: string): RedactionResult {
  const findings: SecretFinding[] = [];
  let text = input;
  for (const p of SECRET_PATTERNS) {
    const re = new RegExp(p.regex.source, p.regex.flags);
    text = text.replace(re, (match: string, ...args: unknown[]) => {
      const offset = args.find((a) => typeof a === 'number') as number;
      findings.push({ patternId: p.id, line: lineOf(text, offset) });
      const groups = args.filter((a) => typeof a === 'string' || a === undefined) as (string | undefined)[];
      if (p.id === 'generic_assignment') return `${groups[0] ?? ''}[REDACTED:${p.id}]${groups[2] ?? ''}`;
      if (p.id === 'connection_string') return `${groups[0] ?? ''}[REDACTED:${p.id}]${groups[1] ?? ''}`;
      if (p.id === 'aws_secret_access_key') return `${groups[0] ?? ''}[REDACTED:${p.id}]`;
      void match;
      return `[REDACTED:${p.id}]`;
    });
  }
  return { text, findings };
}

export function containsSecret(input: string): boolean {
  return SECRET_PATTERNS.some((p) => new RegExp(p.regex.source, p.regex.flags).test(input));
}
