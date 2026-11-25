/**
 * Post-login redirect allow-list (AUTHENTICATION.md §2, threat T12).
 * Accepts only same-origin, absolute in-app paths under /app; everything else → fallback.
 */
const ALLOWED_PREFIXES = ['/app'];

export function safeNextPath(raw: unknown, fallback = '/app'): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return fallback;
  let value = raw;
  try {
    // Decode once so encoded tricks (%2F%2F, %5C) are checked in their effective form.
    value = decodeURIComponent(raw);
  } catch {
    return fallback;
  }
  for (const candidate of [raw, value]) {
    if (!candidate.startsWith('/')) return fallback; // relative or absolute URL with scheme
    if (candidate.startsWith('//')) return fallback; // protocol-relative
    if (candidate.includes('\\')) return fallback; // backslash tricks
    if (/[\u0000-\u001f\u007f]/.test(candidate)) return fallback; // control characters
    if (/^\/[^/]*:/.test(candidate)) return fallback; // scheme smuggling like /javascript:
  }
  const path = value.split(/[?#]/)[0]!;
  if (path.includes('/../') || path.endsWith('/..') || path.includes('/./')) return fallback;
  const allowed = ALLOWED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
  return allowed ? value : fallback;
}
