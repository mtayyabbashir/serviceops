import { createHash } from 'node:crypto';

/** SHA-256 of a normalised email, so rate-limit keys and audit records never hold the address. */
export function emailFingerprint(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}
