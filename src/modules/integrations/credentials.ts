import 'server-only';
import { createHash, createHmac, randomBytes } from 'node:crypto';

export function makeApiKey() {
  const prefix = randomBytes(8).toString('hex');
  const token = 'so_live_' + prefix + '.' + randomBytes(32).toString('base64url');
  return { prefix, token, hash: hashToken(token) };
}
export function hashToken(token: string) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
export function parseToken(header: string | null) {
  const m = /^Bearer (so_live_([a-f0-9]{16})\.[A-Za-z0-9_-]{43})$/.exec(header ?? '');
  return m ? { prefix: m[2]!, hash: hashToken(m[1]!) } : null;
}
export function signingSecret(id: string, version: number) {
  const master = process.env.INTEGRATION_WEBHOOK_MASTER_KEY;
  if (!master || !/^[a-fA-F0-9]{64}$/.test(master)) throw new Error('webhooks_not_configured');
  return createHmac('sha256', Buffer.from(master, 'hex'))
    .update('serviceops-webhook:' + id + ':' + version)
    .digest('hex');
}
export function approvedDestination(tenant: string, destination: string) {
  try {
    const map: unknown = JSON.parse(process.env.INTEGRATION_WEBHOOK_ALLOWLIST ?? '{}');
    if (!map || typeof map !== 'object' || Array.isArray(map)) return false;
    const list = (map as Record<string, unknown>)[tenant];
    const url = new URL(destination);
    return (
      Array.isArray(list) &&
      list.includes(destination) &&
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      url.href === destination
    );
  } catch {
    return false;
  }
}
