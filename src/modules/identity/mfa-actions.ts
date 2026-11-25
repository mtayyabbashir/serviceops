'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { safeNextPath } from '@/lib/http/safe-redirect';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { LIMITS, clearAttempts, consumeAttempt, keys, recordAuthEvent } from './security-events';

const codeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/);
const factorIdSchema = z.uuid();

/** Sensitive operations verify the user with the Auth server (getUser), not only the local JWT check. */
async function userId() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  return { supabase, sub: data.user?.id };
}

/** Per-user limit on code guesses (review M4: Supabase's own limits are shared by all users of the server IP). */
async function allowCodeAttempt(sub: string) {
  try {
    return await consumeAttempt(keys.mfaUser(sub), LIMITS.mfaFailuresPerUser);
  } catch {
    return false;
  }
}

export interface EnrollStart {
  factorId?: string;
  qr?: string;
  secret?: string;
  error?: string;
}

/** Starts TOTP enrolment: removes abandoned unverified factors, then creates a new one. */
export async function startTotpEnrollment(): Promise<EnrollStart> {
  const { supabase, sub } = await userId();
  if (!sub) return { error: 'Your session has expired. Please sign in again.' };
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.all ?? []) {
    if (f.factor_type === 'totp' && f.status !== 'verified')
      await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: `Authenticator ${new Date().toISOString().slice(0, 16)}`,
  });
  if (error || !data) return { error: 'Couldn’t start set-up. Please try again.' };
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

export interface EnrollConfirmState {
  done?: boolean;
  error?: string;
}

export async function confirmTotpEnrollment(
  _prev: EnrollConfirmState,
  formData: FormData,
): Promise<EnrollConfirmState> {
  const factorId = factorIdSchema.safeParse(formData.get('factorId'));
  const code = codeSchema.safeParse(formData.get('code'));
  if (!factorId.success || !code.success)
    return { error: 'Enter the 6-digit code from your authenticator app.' };
  const { supabase, sub } = await userId();
  if (!sub) return { error: 'Your session has expired. Please sign in again.' };
  if (!(await allowCodeAttempt(sub)))
    return { error: 'Too many attempts. Please wait 15 minutes and try again.' };
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factorId.data, code: code.data });
  if (error) {
    await recordAuthEvent('auth.mfa.enroll', 'failure', { userId: sub, reason: error.code });
    return { error: 'That code didn’t match. Check your phone’s time is correct and try the newest code.' };
  }
  await clearAttempts(keys.mfaUser(sub));
  await recordAuthEvent('auth.mfa.enroll', 'success', { userId: sub });
  revalidatePath('/app', 'layout');
  return { done: true };
}

/** Removing a factor requires an MFA-verified (aal2) session; Supabase Auth enforces this. */
export async function removeFactor(formData: FormData): Promise<void> {
  const factorId = factorIdSchema.safeParse(formData.get('factorId'));
  const back = safeNextPath(formData.get('back'));
  if (!factorId.success) redirect(back);
  const { supabase, sub } = await userId();
  if (!sub) redirect('/login');
  // FEAT-008 review M1 (D8-7): platform admins can't remove their last authenticator.
  const [{ data: grant }, { data: factors }] = await Promise.all([
    supabase.rpc('my_platform_access'),
    supabase.auth.mfa.listFactors(),
  ]);
  const verified = (factors?.totp ?? []).filter((f) => f.status === 'verified').length;
  if (grant === true && verified <= 1) {
    await recordAuthEvent('auth.mfa.remove', 'denied', { userId: sub, reason: 'platform_last_factor' });
    redirect(back);
  }
  const { error } = await supabase.auth.mfa.unenroll({ factorId: factorId.data });
  await recordAuthEvent('auth.mfa.remove', error ? 'failure' : 'success', {
    userId: sub,
    reason: error?.code,
  });
  revalidatePath('/app', 'layout');
  revalidatePath('/platform', 'layout');
  redirect(back);
}

export interface MfaLoginState {
  error?: string;
}

/** Second sign-in step (FR-003 MFA): verifies a TOTP code and upgrades the session to aal2. */
export async function verifyMfaLogin(_prev: MfaLoginState, formData: FormData): Promise<MfaLoginState> {
  const code = codeSchema.safeParse(formData.get('code'));
  const next = safeNextPath(formData.get('next'));
  if (!code.success) return { error: 'Enter the 6-digit code from your authenticator app.' };
  const { supabase, sub } = await userId();
  if (!sub) redirect('/login');
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const factor = factors?.totp?.find((f) => f.status === 'verified');
  if (!factor) redirect(next);
  if (!(await allowCodeAttempt(sub)))
    return { error: 'Too many attempts. Please wait 15 minutes and try again.' };
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.data });
  if (error) {
    await recordAuthEvent('auth.mfa.verify', 'failure', { userId: sub, reason: error.code });
    return { error: 'That code is incorrect or has expired. Try the newest code.' };
  }
  await clearAttempts(keys.mfaUser(sub));
  await recordAuthEvent('auth.mfa.verify', 'success', { userId: sub });
  redirect(next);
}
