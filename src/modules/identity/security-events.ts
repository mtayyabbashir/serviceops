import 'server-only';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { emailFingerprint } from './hash';

/**
 * Sign-in throttling (ADR-0006, AC-003-03):
 *  - per email: at most 5 FAILED attempts per 15 minutes (successful sign-ins don't count);
 *  - per IP: at most LOGIN_MAX_ATTEMPTS_PER_IP attempts per 15 minutes (default 100, so a clinic's
 *    shared office connection is not locked out; raised only in automated test environments).
 */
export const LOGIN_WINDOW_SECONDS = 15 * 60;
export const LOGIN_MAX_FAILURES_PER_EMAIL = 5;

function maxAttemptsPerIp() {
  const configured = Number(process.env.LOGIN_MAX_ATTEMPTS_PER_IP);
  return Number.isInteger(configured) && configured > 0 ? configured : 100;
}

const emailKey = (email: string) => `login:fail:${emailFingerprint(email)}`;

/** Counts the attempt against the IP window and checks the email's failure count. Throws if the
 *  limiter is unreachable, so callers fail closed. */
export async function allowLoginAttempt(email: string, ip: string): Promise<boolean> {
  const admin = createSupabaseAdminClient();
  const [byIp, failures] = await Promise.all([
    admin.rpc('check_rate_limit', {
      p_key: `login:ip:${ip}`,
      p_max: maxAttemptsPerIp(),
      p_window_seconds: LOGIN_WINDOW_SECONDS,
    }),
    admin.rpc('rate_limit_count', { p_key: emailKey(email), p_window_seconds: LOGIN_WINDOW_SECONDS }),
  ]);
  if (byIp.error || failures.error) throw new Error('rate limiter unavailable');
  return byIp.data === true && (failures.data ?? 0) < LOGIN_MAX_FAILURES_PER_EMAIL;
}

/** Records one failed attempt for the email (never throws). */
export async function recordLoginFailure(email: string): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    await admin.rpc('check_rate_limit', {
      p_key: emailKey(email),
      p_max: LOGIN_MAX_FAILURES_PER_EMAIL,
      p_window_seconds: LOGIN_WINDOW_SECONDS,
    });
  } catch {
    // The next attempt's check still applies; never break the sign-in response.
  }
}

/** Records an auth.* audit event. Never throws: auditing must not break sign-in. */
export async function recordAuthEvent(
  action: `auth.${string}`,
  outcome: 'success' | 'denied' | 'failure',
  details: { userId?: string; email?: string; reason?: string },
): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    const { error } = await admin.rpc('record_audit_event', {
      p_action: action,
      p_outcome: outcome,
      p_actor_user_id: details.userId,
      p_metadata: {
        ...(details.email ? { email_sha256: emailFingerprint(details.email) } : {}),
        ...(details.reason ? { reason: details.reason } : {}),
      },
    });
    if (error) console.error('audit event not recorded', action, error.code);
  } catch (e) {
    console.error('audit event not recorded', action, e instanceof Error ? e.message : 'unknown');
  }
}
