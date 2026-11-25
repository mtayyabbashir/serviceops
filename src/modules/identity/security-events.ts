import 'server-only';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { emailFingerprint } from './hash';
import { clientIp, isIp } from './request-context';

/**
 * Throttling (ADR-0006; review M2/M4). Failures are counted ATOMICALLY BEFORE each attempt (so
 * parallel requests can't exceed the limit) and the counter is reset after a success.
 */
export const WINDOW_SECONDS = 15 * 60;
export const LIMITS = {
  loginFailuresPerEmail: 5,
  mfaFailuresPerUser: 10,
  passwordChangeFailuresPerUser: 5,
} as const;

function maxAttemptsPerIp() {
  const configured = Number(process.env.LOGIN_MAX_ATTEMPTS_PER_IP);
  return Number.isInteger(configured) && configured > 0 ? configured : 100;
}

export const keys = {
  loginEmail: (email: string) => `login:fail:${emailFingerprint(email)}`,
  loginIp: (ip: string) => `login:ip:${ip}`,
  mfaUser: (userId: string) => `mfa:fail:${userId}`,
  passwordUser: (userId: string) => `pwchange:fail:${userId}`,
};

/** Atomically counts one attempt; true while within `max`. Throws if the limiter is unreachable. */
export async function consumeAttempt(
  key: string,
  max: number,
  windowSeconds = WINDOW_SECONDS,
): Promise<boolean> {
  const { data, error } = await createSupabaseAdminClient().rpc('check_rate_limit', {
    p_key: key,
    p_max: max,
    p_window_seconds: windowSeconds,
  });
  if (error) throw new Error('rate limiter unavailable');
  return data === true;
}

/** Clears a failure counter after a successful attempt (never throws). */
export async function clearAttempts(key: string): Promise<void> {
  try {
    await createSupabaseAdminClient().rpc('rate_limit_reset', { p_key: key });
  } catch {
    // Counter expires with its window anyway.
  }
}

/** Login: counts the attempt per IP and per email before contacting Supabase Auth. */
export async function allowLoginAttempt(email: string, ip: string): Promise<boolean> {
  const [byIp, byEmail] = await Promise.all([
    consumeAttempt(keys.loginIp(ip), maxAttemptsPerIp()),
    consumeAttempt(keys.loginEmail(email), LIMITS.loginFailuresPerEmail),
  ]);
  return byIp && byEmail;
}

/** Records an auth.* audit event with the client IP. Never throws: auditing must not break sign-in. */
export async function recordAuthEvent(
  action: `auth.${string}`,
  outcome: 'success' | 'denied' | 'failure',
  details: { userId?: string; email?: string; reason?: string },
): Promise<void> {
  try {
    const ip = await clientIp().catch(() => 'unknown');
    const { error } = await createSupabaseAdminClient().rpc('record_audit_event', {
      p_action: action,
      p_outcome: outcome,
      p_actor_user_id: details.userId,
      p_ip: isIp(ip) ? ip : undefined,
      p_metadata: {
        ...(details.email ? { email_hmac: emailFingerprint(details.email) } : {}),
        ...(details.reason ? { reason: details.reason } : {}),
      },
    });
    if (error) console.error('audit event not recorded', action, error.code);
  } catch (e) {
    console.error('audit event not recorded', action, e instanceof Error ? e.message : 'unknown');
  }
}
