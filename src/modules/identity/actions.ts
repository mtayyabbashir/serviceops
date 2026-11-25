'use server';
import { redirect } from 'next/navigation';
import { safeNextPath } from '@/lib/http/safe-redirect';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { clientIp, padTo } from './request-context';
import { LOGIN_MESSAGES, loginSchema } from './schema';
import { allowLoginAttempt, clearAttempts, keys, recordAuthEvent } from './security-events';

export interface LoginState {
  error?: string;
  email?: string;
}

/** Every login response takes at least this long, so timing doesn't reveal which emails exist (M1). */
const LOGIN_MIN_MS = 700;

/** FR-003-02..04, 11. */
export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const startedAt = Date.now();
  const outcome = await attemptLogin(formData);
  await padTo(startedAt, LOGIN_MIN_MS);
  if ('redirectTo' in outcome) redirect(outcome.redirectTo);
  return outcome;
}

async function attemptLogin(formData: FormData): Promise<LoginState | { redirectTo: string }> {
  const parsed = loginSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
    next: formData.get('next') ?? undefined,
  });
  const typedEmail = String(formData.get('email') ?? '').slice(0, 254);
  if (!parsed.success) return { error: LOGIN_MESSAGES.invalidInput, email: typedEmail };
  const { email, password, next } = parsed.data;

  try {
    // Counted atomically BEFORE contacting Supabase Auth (M2): parallel guesses can't exceed the limit.
    if (!(await allowLoginAttempt(email, await clientIp()))) {
      await recordAuthEvent('auth.login', 'denied', { email, reason: 'rate_limited' });
      return { error: LOGIN_MESSAGES.rateLimited, email };
    }
  } catch {
    return { error: LOGIN_MESSAGES.unavailable, email };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    await recordAuthEvent('auth.login', 'failure', { email, reason: error?.code ?? 'unknown' });
    return { error: LOGIN_MESSAGES.invalidCredentials, email };
  }

  await clearAttempts(keys.loginEmail(email));
  await recordAuthEvent('auth.login', 'success', { userId: data.user.id });
  const destination = safeNextPath(next);
  // People with an authenticator pass the second step first. Assurance comes from the database
  // (verified JWT + auth.mfa_factors), never from session cookie contents (B1).
  const { data: assurance } = await supabase.rpc('my_assurance', {});
  const a = assurance?.[0];
  if (a?.has_verified_factor && a.aal !== 'aal2')
    return { redirectTo: `/login/mfa?next=${encodeURIComponent(destination)}` };
  return { redirectTo: destination };
}

/** FR-003-09: POST-only sign-out of this browser session. */
export async function logout(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  await supabase.auth.signOut({ scope: 'local' });
  if (data?.claims?.sub) await recordAuthEvent('auth.logout', 'success', { userId: data.claims.sub });
  redirect('/login?reason=signed_out');
}
