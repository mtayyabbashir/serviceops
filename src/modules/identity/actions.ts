'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { safeNextPath } from '@/lib/http/safe-redirect';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { LOGIN_MESSAGES, loginSchema } from './schema';
import { allowLoginAttempt, recordAuthEvent, recordLoginFailure } from './security-events';

export interface LoginState {
  error?: string;
  email?: string;
}

/** FR-003-02..04, 11. */
export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
    next: formData.get('next') ?? undefined,
  });
  const typedEmail = String(formData.get('email') ?? '').slice(0, 254);
  if (!parsed.success) return { error: LOGIN_MESSAGES.invalidInput, email: typedEmail };
  const { email, password, next } = parsed.data;

  const h = await headers();
  const ip = (h.get('x-forwarded-for')?.split(',')[0] ?? h.get('x-real-ip') ?? 'unknown').trim().slice(0, 64);

  try {
    if (!(await allowLoginAttempt(email, ip))) {
      await recordAuthEvent('auth.login', 'denied', { email, reason: 'rate_limited' });
      return { error: LOGIN_MESSAGES.rateLimited, email };
    }
  } catch {
    return { error: LOGIN_MESSAGES.unavailable, email };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    await recordLoginFailure(email);
    await recordAuthEvent('auth.login', 'failure', { email, reason: error?.code ?? 'unknown' });
    return { error: LOGIN_MESSAGES.invalidCredentials, email };
  }

  await recordAuthEvent('auth.login', 'success', { userId: data.user.id });
  const destination = safeNextPath(next);
  // People with an authenticator must pass the second step before reaching the workspace.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === 'aal2' && aal.currentLevel !== 'aal2')
    redirect(`/login/mfa?next=${encodeURIComponent(destination)}`);
  redirect(destination);
}

/** FR-003-09: POST-only sign-out of this browser session. */
export async function logout(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  await supabase.auth.signOut({ scope: 'local' });
  if (data?.claims?.sub) await recordAuthEvent('auth.logout', 'success', { userId: data.claims.sub });
  redirect('/login?reason=signed_out');
}
