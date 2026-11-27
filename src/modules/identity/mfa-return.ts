import { safeNextPath } from '@/lib/http/safe-redirect';

/**
 * Accept a post-enrollment return URL only when it belongs to the currently authenticated
 * tenant. Platform paths, other tenants, profile loops and external redirects are rejected.
 * Never use an untrusted query parameter directly as an href.
 */
export function safeMfaReturnPath(raw: unknown, tenant: string): string | null {
  if (!/^[a-z0-9-]{2,63}$/.test(tenant)) return null;
  const checked = safeNextPath(raw, '');
  if (!checked) return null;
  const path = checked.split(/[?#]/)[0] ?? '';
  const root = `/app/${tenant}`;
  if (path !== root && !path.startsWith(`${root}/`)) return null;
  if (path === `${root}/profile`) return null;
  return checked;
}
