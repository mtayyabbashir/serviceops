'use server';
import { createClient } from '@supabase/supabase-js';
import { after } from 'next/server';
import { redirect } from 'next/navigation';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { supabasePublicConfig } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { emailFingerprint } from './hash';
import { newPasswordSchema, passwordProblems } from './password';
import { RECOVERY_MESSAGES, confirmLinkSchema, emailOnlySchema, recoveryCodeSchema } from './recovery-schema';
import { clientIp, padTo } from './request-context';
import { clearAttempts, consumeAttempt, recordAuthEvent } from './security-events';
import { nextRecoveryWindow, RECOVERY_WINDOW_SECONDS, RESEND_COOLDOWN_SECONDS } from './recovery-timing';
import { isRecentRecovery } from './session';

const HOUR = RECOVERY_WINDOW_SECONDS;

/** Minimum response times (review M1): responses must not reveal whether an account exists. */
const REQUEST_MIN_MS = 700;
const CODE_MIN_MS = 700;

function maxPerIp() {
  const n = Number(process.env.RECOVERY_MAX_PER_IP);
  return Number.isInteger(n) && n > 0 ? n : 20;
}

/** Increments a counter; true when still within the limit. Throws when the limiter is unreachable. */
async function hit(key: string, max: number, windowSeconds: number) {
  const { data, error } = await createSupabaseAdminClient().rpc('check_rate_limit', {
    p_key: key,
    p_max: max,
    p_window_seconds: windowSeconds,
  });
  if (error) throw new Error('rate limiter unavailable');
  return data === true;
}

export interface ForgotState {
  sent?: boolean;
  rateLimited?: boolean;
  cooldown?: boolean;
  retryAt?: number;
  email?: string;
  error?: string;
}

/**
 * Same response, and the same timing, whether or not the account exists (BR-ID-09, M1): the email is
 * sent after the response by `after()`, so Supabase's sending time can't be observed.
 */
export async function requestPasswordReset(_prev: ForgotState, formData: FormData): Promise<ForgotState> {
  const startedAt = Date.now();
  const result = await requestPasswordResetInner(formData);
  await padTo(startedAt, REQUEST_MIN_MS);
  return result;
}

async function requestPasswordResetInner(formData: FormData): Promise<ForgotState> {
  const parsed = emailOnlySchema.safeParse({ email: formData.get('email') });
  if (!parsed.success)
    return {
      error: RECOVERY_MESSAGES.invalidEmail,
      email: String(formData.get('email') ?? '').slice(0, 254),
    };
  const { email } = parsed.data;
  try {
    const fingerprint = emailFingerprint(email);
    const emailKey = `recovery:email:${fingerprint}`;
    const ipOk = await hit(`recovery:ip:${await clientIp()}`, maxPerIp(), HOUR);
    const { data: emailCount, error } = await createSupabaseAdminClient().rpc('rate_limit_count', {
      p_key: emailKey,
      p_window_seconds: HOUR,
    });
    if (error) throw new Error('rate limiter unavailable');

    // Counters apply to every submitted address, independently of account existence.
    if (!ipOk || (emailCount ?? 0) >= 3) {
      await recordAuthEvent('auth.password.recovery_requested', 'denied', { email, reason: 'rate_limited' });
      return { rateLimited: true, email, retryAt: nextRecoveryWindow(Date.now()) };
    }

    // Atomic minute bucket prevents ordinary reloads/repeated clicks from consuming the hourly email quota.
    // Supabase Auth independently enforces the rolling minimum interval on actual email delivery.
    const cooldownOk = await hit(`recovery:resend:${fingerprint}`, 1, RESEND_COOLDOWN_SECONDS);
    if (!cooldownOk) {
      await recordAuthEvent('auth.password.recovery_requested', 'denied', {
        email,
        reason: 'resend_cooldown',
      });
      return { cooldown: true, email, retryAt: Date.now() + RESEND_COOLDOWN_SECONDS * 1000 };
    }

    // Reserve an hourly slot atomically, even if parallel requests passed the count above.
    if (!(await hit(emailKey, 3, HOUR))) {
      await recordAuthEvent('auth.password.recovery_requested', 'denied', { email, reason: 'rate_limited' });
      return { rateLimited: true, email, retryAt: nextRecoveryWindow(Date.now()) };
    }
  } catch {
    return { error: RECOVERY_MESSAGES.unavailable, email };
  }
  after(async () => {
    const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY } = supabasePublicConfig();
    // Session-less public client: sending a recovery email needs no user session.
    const anon = createClient(NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await anon.auth.resetPasswordForEmail(email);
    await recordAuthEvent('auth.password.recovery_requested', error ? 'failure' : 'success', {
      email,
      reason: error?.code,
    });
  });
  return { sent: true, email, retryAt: Date.now() + RESEND_COOLDOWN_SECONDS * 1000 };
}

export interface CodeState {
  error?: string;
}

/** Email code fallback for when a link can't be used (e.g. pre-opened by an email scanner). */
export async function verifyRecoveryCode(_prev: CodeState, formData: FormData): Promise<CodeState> {
  const startedAt = Date.now();
  const result = await verifyRecoveryCodeInner(formData);
  await padTo(startedAt, CODE_MIN_MS);
  if ('redirectTo' in result) redirect(result.redirectTo);
  return result;
}

async function verifyRecoveryCodeInner(formData: FormData): Promise<CodeState | { redirectTo: string }> {
  const parsed = recoveryCodeSchema.safeParse({ email: formData.get('email'), code: formData.get('code') });
  if (!parsed.success) return { error: RECOVERY_MESSAGES.invalidCode };
  const { email, code } = parsed.data;
  const key = `recovery:code:${emailFingerprint(email)}`;
  try {
    // Counted atomically before verifying (parallel guesses can't exceed 10 per 15 minutes).
    if (!(await consumeAttempt(key, 10))) return { error: RECOVERY_MESSAGES.rateLimited };
  } catch {
    return { error: RECOVERY_MESSAGES.unavailable };
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: 'recovery' });
  if (error || !data.user) {
    await recordAuthEvent('auth.password.recovery_verified', 'failure', { email, reason: error?.code });
    return { error: RECOVERY_MESSAGES.invalidCode };
  }
  await clearAttempts(key);
  await recordAuthEvent('auth.password.recovery_verified', 'success', { userId: data.user.id });
  return { redirectTo: '/reset-password' };
}

/** POST step of /auth/confirm: only now is the one-time token consumed (scanner-safe GET). */
export async function confirmEmailLink(formData: FormData): Promise<void> {
  const parsed = confirmLinkSchema.safeParse({
    token_hash: formData.get('token_hash'),
    type: formData.get('type'),
  });
  if (!parsed.success) redirect('/auth/error');
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({
    token_hash: parsed.data.token_hash,
    type: parsed.data.type,
  });
  if (error || !data.user) {
    await recordAuthEvent(
      `auth.${parsed.data.type === 'recovery' ? 'password.recovery_verified' : 'email.change_verified'}`,
      'failure',
      { reason: error?.code },
    );
    redirect(parsed.data.type === 'recovery' ? '/auth/error?recovery=1' : '/auth/error');
  }
  if (parsed.data.type === 'recovery') {
    await recordAuthEvent('auth.password.recovery_verified', 'success', { userId: data.user.id });
    redirect('/reset-password');
  }
  await recordAuthEvent('auth.email.change_verified', 'success', { userId: data.user.id });
  redirect('/app');
}

export interface ResetState {
  error?: string;
  problems?: string[];
  savedWithSessionWarning?: boolean;
}

async function revokeOtherRecoverySessions(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>) {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session?.access_token) return 'session_unavailable';
    // The user token authorizes the logout. The direct SDK method retains provider errors.
    const revocation = await supabase.auth.admin.signOut(data.session.access_token, 'others');
    return revocation.error ? (revocation.error.code ?? 'revocation_failed') : null;
  } catch {
    return 'revocation_failed';
  }
}

export async function resetPassword(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const supabase = await createSupabaseServerClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  // Re-checked here, not only on the page: a normal session cannot set a password without the old one.
  if (!claims?.sub || !isRecentRecovery(claims as Record<string, unknown>))
    redirect('/forgot-password?expired=1');
  // People with an authenticator must pass the second step first (Supabase requires aal2 to change a
  // password once a factor exists; review m2).
  const { data: assurance, error: assuranceError } = await supabase.rpc('my_assurance', {});
  const currentAssurance = assurance?.[0];
  if (assuranceError || !currentAssurance) {
    await recordAuthEvent('auth.password.reset', 'failure', {
      userId: claims.sub,
      reason: 'assurance_unavailable',
    });
    return { error: RECOVERY_MESSAGES.unavailable };
  }
  if (currentAssurance.has_verified_factor && currentAssurance.aal !== 'aal2')
    redirect('/login/mfa?next=%2Freset-password');

  const parsed = newPasswordSchema.safeParse({
    password: formData.get('password'),
    confirm: formData.get('confirm'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const email = typeof claims.email === 'string' ? claims.email : undefined;
  const problems = passwordProblems(parsed.data.password, email);
  if (problems.length) return { problems };

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    await recordAuthEvent('auth.password.reset', 'failure', { userId: claims.sub, reason: error.code });
    if (error.code === 'same_password')
      return { error: 'Choose a password you haven’t used for this account.' };
    if (error.code === 'weak_password')
      return { error: 'That password is too weak or has appeared in a data breach. Choose another.' };
    return { error: RECOVERY_MESSAGES.unavailable };
  }
  // Record the password change even if Supabase cannot revoke the other sessions.
  await recordAuthEvent('auth.password.reset', 'success', { userId: claims.sub });
  const revocationFailure = await revokeOtherRecoverySessions(supabase);
  if (revocationFailure) {
    await recordAuthEvent('auth.password.session_revocation', 'failure', {
      userId: claims.sub,
      reason: revocationFailure,
    });
    return { savedWithSessionWarning: true };
  }
  redirect('/app');
}
