import { createHash } from 'node:crypto';

/**
 * Invitation tokens (FEAT-006, ADR-0004 option B). The database generates 32 random bytes encoded as
 * base64url (43 characters) and stores only SHA-256(token). The server hashes the token from the URL the
 * same way and looks the invitation up by hash; the raw token is never logged or sent to the database.
 */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isTokenShape(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

/** Lower-case hex SHA-256 of the token's UTF-8 bytes (matches `sha256(convert_to(token, 'UTF8'))`). */
export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** j•••@example.com: shows which address an invitation is for without revealing it in full. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '•••';
  return `${email.slice(0, 1)}•••@${email.slice(at + 1)}`;
}

/** Case-insensitive, whitespace-insensitive email comparison (addresses are stored lower case). */
export function sameEmail(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
