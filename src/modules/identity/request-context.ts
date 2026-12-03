import 'server-only';
import { headers } from 'next/headers';

/**
 * Client IP for rate limiting and audit (review M3). Proxy headers are trusted ONLY on Vercel, where
 * the platform sets them; anywhere else every request shares one bucket instead of trusting a
 * client-controlled X-Forwarded-For.
 */
export async function clientIp(): Promise<string> {
  if (process.env.VERCEL !== '1') return 'local';
  const h = await headers();
  const ip =
    h.get('x-real-ip') ??
    h.get('x-vercel-forwarded-for')?.split(',')[0] ??
    h.get('x-forwarded-for')?.split(',')[0];
  return (ip ?? 'unknown').trim().slice(0, 64);
}

export function isIp(value: string) {
  return /^[0-9a-fA-F:.]{3,45}$/.test(value);
}

/**
 * Pads a response to a minimum duration with a little jitter (review M1), so response time doesn't
 * reveal whether an account exists.
 */
export async function padTo(startedAt: number, minimumMs: number) {
  const target = minimumMs + Math.floor(Math.random() * 120);
  const remaining = target - (Date.now() - startedAt);
  if (remaining > 0) await new Promise((r) => setTimeout(r, remaining));
}

/** Capture a single server request timestamp for time-sensitive view models. */
export async function requestTimestamp(): Promise<number> {
  await headers();
  return Date.now();
}
