import { createHmac } from 'node:crypto';

/**
 * Keyed fingerprint of a normalised email (review m3): rate-limit keys and audit records never hold the
 * address, and a dictionary of likely emails can't reverse it without the server-side pepper.
 * AUTH_HASH_PEPPER is required on Vercel deployments; local development uses a fixed dev pepper.
 */
function pepper(): string {
  const configured = process.env.AUTH_HASH_PEPPER;
  if (configured && configured.length >= 32) return configured;
  if (process.env.VERCEL_ENV === 'production' || process.env.VERCEL_ENV === 'preview') {
    throw new Error('AUTH_HASH_PEPPER (32+ characters) is required on deployed environments');
  }
  return 'serviceops-local-development-pepper-not-secret';
}

export function emailFingerprint(email: string): string {
  return createHmac('sha256', pepper()).update(email.trim().toLowerCase()).digest('hex');
}
