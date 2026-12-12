import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';

const SECURITY_HEADERS = [
  // No script-src here: Next.js injects inline bootstrap scripts; a nonce-based CSP is tracked in KNOWN_LIMITATIONS.
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // same-origin, not no-referrer: with no-referrer browsers send `Origin: null` on form posts,
  // which breaks the CSRF origin check. Referrers still never leave this site (e.g. /device?code=).
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  output: 'standalone',
  // Monorepo root, so standalone tracing includes the @devforge/core workspace package.
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  poweredByHeader: false,
  serverExternalPackages: ['pg'],
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }];
  },
};

export default config;
