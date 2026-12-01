import 'server-only';
import { Resolver } from 'node:dns/promises';
import { request } from 'node:https';
import { isIPv4 } from 'node:net';
import { createHmac } from 'node:crypto';
import { approvedDestination, signingSecret } from './credentials';

export function isPublicIPv4(ip: string) {
  if (!isIPv4(ip)) return false;
  const [a, b, c] = ip.split('.').map(Number) as [number, number, number, number];
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || b === 2 || (b === 88 && c === 99))) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

export async function deliverWebhook(
  input: {
    tenant_id: string;
    id: string;
    hook_id: string;
    signing_version: number;
    destination: string;
    payload: Record<string, unknown>;
  },
  preflight: () => Promise<boolean>,
) {
  if (!approvedDestination(input.tenant_id, input.destination)) throw new Error('destination_not_approved');
  const url = new URL(input.destination);
  const resolver = new Resolver({ timeout: 1500, tries: 1 });
  const addresses = await resolver.resolve4(url.hostname);
  if (!addresses.length || addresses.some((ip) => !isPublicIPv4(ip)))
    throw new Error('destination_not_public');
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ ...input.payload, delivery_id: input.id });
  if (Buffer.byteLength(body) > 16384) throw new Error('payload_too_large');
  const secret = signingSecret(input.hook_id, input.signing_version);
  const signature = createHmac('sha256', secret)
    .update(input.id + '.' + timestamp + '.' + body)
    .digest('hex');
  if (!(await preflight())) throw new Error('access_revoked');
  // Connect to the resolved public address, but validate TLS against the approved hostname.
  // No redirects, DNS re-resolution, custom headers or credential forwarding.
  return new Promise<number>((resolve, reject) => {
    const req = request(
      {
        hostname: addresses[0],
        port: 443,
        servername: url.hostname,
        path: url.pathname,
        method: 'POST',
        agent: false,
        rejectUnauthorized: true,
        headers: {
          Host: url.hostname,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'X-ServiceOps-Delivery': input.id,
          'X-ServiceOps-Timestamp': timestamp,
          'X-ServiceOps-Signature': 'v1=' + signature,
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        res.destroy();
        resolve(status);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error('delivery_timeout')), 5000);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
    req.end(body);
  });
}
