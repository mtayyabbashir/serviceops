'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { newPasswordSchema, passwordProblems } from '@/modules/identity/password';
import {
  LIMITS,
  clearAttempts,
  consumeAttempt,
  keys,
  recordAuthEvent,
} from '@/modules/identity/security-events';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v));

const profileSchema = z.object({
  first_name: optionalText(80),
  last_name: optionalText(80),
  phone: optionalText(20).refine(
    (v) => v === null || /^[0-9+()\- ]{6,20}$/.test(v),
    'Enter a valid phone number.',
  ),
});

export interface ProfileState {
  saved?: boolean;
  error?: string;
}

/** Updates the caller's own display data (RLS + column grants allow only these columns). */
export async function updateProfile(_prev: ProfileState, formData: FormData): Promise<ProfileState> {
  const parsed = profileSchema.safeParse({
    first_name: formData.get('first_name') ?? '',
    last_name: formData.get('last_name') ?? '',
    phone: formData.get('phone') ?? '',
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return { error: 'Your session has expired. Please sign in again.' };
  const { error } = await supabase.from('profiles').update(parsed.data).eq('id', data.claims.sub);
  if (error) return { error: 'Couldn’t save your profile. Please try again.' };
  revalidatePath('/app', 'layout');
  return { saved: true };
}

export interface ChangePasswordState {
  done?: boolean;
  error?: string;
  problems?: string[];
}

/** Requires the current password (Supabase `require_current_password`); ends other sessions. */
export async function changePassword(
  _prev: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const current = z.string().min(1).max(200).safeParse(formData.get('current'));
  const parsed = newPasswordSchema.safeParse({
    password: formData.get('password'),
    confirm: formData.get('confirm'),
  });
  if (!current.success) return { error: 'Enter your current password.' };
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const supabase = await createSupabaseServerClient();
  // Sensitive: verify with the Auth server (getUser), not only the local JWT check.
  const { data: userData } = await supabase.auth.getUser();
  const claims = userData.user ? { sub: userData.user.id, email: userData.user.email } : null;
  if (!claims?.sub) return { error: 'Your session has expired. Please sign in again.' };
  // Per-user limit on current-password guesses with a stolen session (review M4).
  try {
    if (!(await consumeAttempt(keys.passwordUser(claims.sub), LIMITS.passwordChangeFailuresPerUser)))
      return { error: 'Too many attempts. Please wait 15 minutes and try again.' };
  } catch {
    return { error: 'Password change is temporarily unavailable. Please try again shortly.' };
  }
  const problems = passwordProblems(
    parsed.data.password,
    typeof claims.email === 'string' ? claims.email : undefined,
  );
  if (problems.length) return { problems };

  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
    current_password: current.data,
  });
  if (error) {
    await recordAuthEvent('auth.password.change', 'failure', { userId: claims.sub, reason: error.code });
    if (error.code === 'same_password')
      return { error: 'Choose a password you haven’t used for this account.' };
    if (error.code === 'weak_password')
      return { error: 'That password is too weak or has appeared in a data breach. Choose another.' };
    if (error.code === 'reauthentication_needed')
      return { error: 'For your security, sign out, sign in again, then change your password.' };
    if (error.code === 'current_password_invalid' || error.code === 'current_password_required')
      return { error: 'Your current password is incorrect.' };
    return { error: 'Password change is temporarily unavailable. Please try again shortly.' };
  }
  await clearAttempts(keys.passwordUser(claims.sub));
  await supabase.auth.signOut({ scope: 'others' });
  await recordAuthEvent('auth.password.change', 'success', { userId: claims.sub });
  return { done: true };
}
