/**
 * Post-login redirect allow-list (AUTHENTICATION.md §2, threat T12; review m1).
 * Accepts only same-origin paths under /app or /platform (plus the recovery reset page, the onboarding
 * password page and invitation links). The value is decoded once;
 * anything still percent-encoded after that (double encoding) is rejected, and the final path must
 * equal its URL-normalised form, so dot-segments can't escape the allow-list.
 */
const ALLOWED_PREFIXES = ['/app', '/platform'];
const ALLOWED_EXACT = ['/support-desk', '/reset-password', '/onboarding/password'];
/** Invitation acceptance page (FEAT-006): sign in first, then come back to accept. Exact token shape only. */
const ALLOWED_PATTERNS = [
  /^\/portal\/[a-z0-9-]{2,63}$/,
  /^\/billing(?:\/[a-z0-9-]{2,63})?$/,
  /^\/helpdesk\/[a-z0-9-]{2,63}$/,
  /^\/invite\/[A-Za-z0-9_-]{43}$/,
];

export function safeNextPath(raw: unknown, fallback = '/app'): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return fallback;
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return fallback;
  }
  if (value.includes('%')) return fallback; // double-encoded
  for (const candidate of [raw, value]) {
    if (!candidate.startsWith('/') || candidate.startsWith('//')) return fallback;
    if (candidate.includes('\\')) return fallback;
    if (/[\u0000-\u001f\u007f]/.test(candidate)) return fallback;
    if (/^\/[^/]*:/.test(candidate)) return fallback;
  }
  const path = value.split(/[?#]/)[0]!;
  let normalised: string;
  try {
    normalised = new URL(path, 'http://internal.invalid').pathname;
  } catch {
    return fallback;
  }
  if (normalised !== path) return fallback; // dot-segments or other normalisation
  if (path.includes('//')) return fallback; // empty segments (Next.js would rewrite them)
  const allowed =
    ALLOWED_EXACT.includes(path) ||
    ALLOWED_PATTERNS.some((re) => re.test(path)) ||
    ALLOWED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
  return allowed ? value : fallback;
}
