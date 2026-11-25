'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { emailFingerprint } from './hash';
import { newPasswordSchema, passwordProblems } from './password';
import { RECOVERY_MESSAGES, confirmLinkSchema, emailOnlySchema, recoveryCodeSchema } from './recovery-schema';
import { recordAuthEvent } from './security-events';
import { isRecentRecovery } from './session';

const HOUR = 60 * 60;

async function clientIp() {
  const h = await headers();
  return (h.get('x-forwarded-for')?.split(',')[0] ?? h.get('x-real-ip') ?? 'unknown').trim().slice(0, 64);
}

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
  email?: string;
  error?: string;
}

/** Same response whether or not the account exists (BR-ID-09). */
export async function requestPasswordReset(_prev: ForgotState, formData: FormData): Promise<ForgotState> {
  const parsed = emailOnlySchema.safeParse({ email: formData.get('email') });
  if (!parsed.success)
    return {
      error: RECOVERY_MESSAGES.invalidEmail,
      email: String(formData.get('email') ?? '').slice(0, 254),
    };
  const { email } = parsed.data;
  try {
    const ipOk = await hit(`recovery:ip:${await clientIp()}`, maxPerIp(), HOUR);
    const emailOk = await hit(`recovery:email:${emailFingerprint(email)}`, 3, HOUR);
    if (!ipOk) return { error: RECOVERY_MESSAGES.rateLimited, email };
    // Over the per-email limit: answer as if sent (don't confirm the account exists), send nothing.
    if (!emailOk) {
      await recordAuthEvent('auth.password.recovery_requested', 'denied', { email, reason: 'rate_limited' });
      return { sent: true, email };
    }
  } catch {
    return { error: RECOVERY_MESSAGES.unavailable, email };
  }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email);
  await recordAuthEvent('auth.password.recovery_requested', error ? 'failure' : 'success', {
    email,
    reason: error?.code,
  });
  return { sent: true, email };
}

export interface CodeState {
  error?: string;
}

/** 6-digit code fallback for when a link can't be used (e.g. pre-opened by an email scanner). */
export async function verifyRecoveryCode(_prev: CodeState, formData: FormData): Promise<CodeState> {
  const parsed = recoveryCodeSchema.safeParse({ email: formData.get('email'), code: formData.get('code') });
  if (!parsed.success) return { error: RECOVERY_MESSAGES.invalidCode };
  const { email, code } = parsed.data;
  try {
    if (!(await hit(`recovery:code:${emailFingerprint(email)}`, 10, 15 * 60)))
      return { error: RECOVERY_MESSAGES.rateLimited };
  } catch {
    return { error: RECOVERY_MESSAGES.unavailable };
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: 'recovery' });
  if (error || !data.user) {
    await recordAuthEvent('auth.password.recovery_verified', 'failure', { email, reason: error?.code });
    return { error: RECOVERY_MESSAGES.invalidCode };
  }
  await recordAuthEvent('auth.password.recovery_verified', 'success', { userId: data.user.id });
  redirect('/reset-password');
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
    redirect('/auth/error');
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
}

export async function resetPassword(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const supabase = await createSupabaseServerClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  // Re-checked here, not only on the page: a normal session cannot set a password without the old one.
  if (!claims?.sub || !isRecentRecovery(claims as Record<string, unknown>))
    redirect('/forgot-password?expired=1');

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
  // End every other session for this account (stolen sessions stop working).
  await supabase.auth.signOut({ scope: 'others' });
  await recordAuthEvent('auth.password.reset', 'success', { userId: claims.sub });
  redirect('/app');
}
