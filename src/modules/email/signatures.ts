import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Constant-time string comparison. Both sides are hashed first so the comparison takes the same time
 * whatever the lengths (timingSafeEqual itself requires equal lengths).
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}

/** Vercel Cron sends `Authorization: Bearer ${CRON_SECRET}`. No secret configured = always refused. */
export function isAuthorizedCronRequest(authorization: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 32 || !authorization) return false;
  return constantTimeEqual(authorization, `Bearer ${secret}`);
}

export type SvixVerification =
  | { ok: true }
  | { ok: false; reason: 'missing_headers' | 'invalid_signature' | 'stale_timestamp' | 'not_configured' };

export const SVIX_TOLERANCE_SECONDS = 5 * 60;

/**
 * Verifies a Svix-signed webhook (Resend): HMAC-SHA256 over `${id}.${timestamp}.${rawBody}` with the
 * base64 key after the `whsec_` prefix; the header holds space-separated `v1,<base64>` signatures (key
 * rotation). Timestamps more than 5 minutes from now, in either direction, are refused (replay).
 */
export function verifySvixSignature(input: {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  body: string;
  secret: string | undefined;
  nowSeconds?: number;
}): SvixVerification {
  const { id, timestamp, signature, body, secret } = input;
  if (!secret || !secret.startsWith('whsec_') || secret.length <= 'whsec_'.length) {
    return { ok: false, reason: 'not_configured' };
  }
  if (!id || !timestamp || !signature) return { ok: false, reason: 'missing_headers' };
  if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: 'invalid_signature' };

  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > SVIX_TOLERANCE_SECONDS)
    return { ok: false, reason: 'stale_timestamp' };

  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  if (key.length === 0) return { ok: false, reason: 'not_configured' };
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`, 'utf8').digest('base64');

  let match = false;
  for (const part of signature.split(' ')) {
    const [version, value] = part.split(',', 2);
    // Evaluate every candidate (no early exit) so timing does not reveal which one matched.
    if (version === 'v1' && value && constantTimeEqual(value, expected)) match = true;
  }
  return match ? { ok: true } : { ok: false, reason: 'invalid_signature' };
}
