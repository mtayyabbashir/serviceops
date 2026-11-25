import type { EmailAddress } from './types';

/**
 * Recipient allow-list for providers that deliver to real inboxes (EMAIL_ARCHITECTURE §7, D7-5).
 * `EMAIL_ALLOWED_RECIPIENTS` is a comma-separated list of exact addresses (`qa@example.com`), domain
 * wildcards (`*@resend.dev`). Allowing everyone needs the separate switch EMAIL_ALLOW_ALL_RECIPIENTS=true
 * (production only; a bare `*` is never honoured, review MN-3).
 * Fail closed: an empty list allows nobody, so a staging deployment without configuration cannot email
 * real people. (Staging deploys as a Vercel "production" deployment, so VERCEL_ENV cannot tell them apart.)
 */
export interface RecipientPolicy {
  allowAll: boolean;
  addresses: ReadonlySet<string>;
  domains: ReadonlySet<string>;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Plain address check used before any provider call; rejects whitespace and control characters. */
export function isValidEmailAddress(email: string): boolean {
  return (
    email.length <= 254 &&
    /^[^@\s\u0000-\u001f\u007f]+@[^@\s\u0000-\u001f\u007f]+\.[^@\s\u0000-\u001f\u007f]+$/.test(email)
  );
}

export function parseAllowList(raw: string | undefined, allowAll = false): RecipientPolicy {
  const entries = (raw ?? '')
    .split(',')
    .map((e) => normalizeEmail(e))
    .filter(Boolean);
  const addresses = new Set<string>();
  const domains = new Set<string>();
  for (const entry of entries) {
    if (entry.startsWith('*@') && entry.length > 2 && !entry.slice(2).includes('@'))
      domains.add(entry.slice(2));
    else if (isValidEmailAddress(entry)) addresses.add(entry);
    // Anything else (`*`, "*.example.com" or a typo) is ignored: it never widens the list.
  }
  return { allowAll, addresses, domains };
}

/** True when the policy can't allow anyone: delivery through an external provider is misconfigured. */
export function isEmptyPolicy(policy: RecipientPolicy): boolean {
  return !policy.allowAll && policy.addresses.size === 0 && policy.domains.size === 0;
}

export function isRecipientAllowed(email: string, policy: RecipientPolicy): boolean {
  if (policy.allowAll) return true;
  const normalized = normalizeEmail(email);
  if (policy.addresses.has(normalized)) return true;
  const domain = normalized.slice(normalized.lastIndexOf('@') + 1);
  return policy.domains.has(domain);
}

/** Parses `Name <address>` or a bare address. Refuses CR/LF and anything that is not one address. */
export function parseMailbox(value: string): EmailAddress | null {
  if (/[\r\n\u0000-\u001f\u007f]/.test(value)) return null;
  const match = /^\s*(?:"?([^"<>]*?)"?\s*)?<([^<>\s]+)>\s*$/.exec(value);
  const email = normalizeEmail(match ? match[2]! : value);
  if (!isValidEmailAddress(email)) return null;
  const name = match?.[1]?.trim();
  return name ? { email, name } : { email };
}

/** Masks an address for logs: `q***@example.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email[0]}***${email.slice(at)}`;
}
