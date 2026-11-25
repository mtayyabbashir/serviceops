'use server';
import { redirect } from 'next/navigation';
import { safeNextPath } from '@/lib/http/safe-redirect';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { recordAccessDenied } from '@/modules/access/audit';
import { passwordProblems } from '@/modules/identity/password';
import { clientIp } from '@/modules/identity/request-context';
import { consumeAttempt, recordAuthEvent } from '@/modules/identity/security-events';
import { isRecentRecovery } from '@/modules/identity/session';
import { ACCEPT_MESSAGES, decideAcceptance, type AcceptResult } from './acceptance';
import { onboardingSchema } from './schema';
import { acceptInvitationAs, previewInvitation } from './server';
import { hashInvitationToken, isTokenShape } from './token';

/**
 * Invitation acceptance (USER_ONBOARDING §3, ADR-0004 option B). Runs only on POST (the Accept button), so
 * link scanners that open the GET page change nothing. Tenant, role and branch come only from the
 * invitation row in the database.
 */

const WINDOW = 15 * 60;
/** Accept attempts per IP per 15 minutes (USER_ONBOARDING §6). Configurable for local E2E runs. */
function maxPerIp() {
  const n = Number(process.env.INVITE_ACCEPT_MAX_PER_IP);
  return Number.isInteger(n) && n > 0 ? n : 10;
}

export interface AcceptState {
  error?: string;
}

const UNAVAILABLE = 'Accepting invitations is temporarily unavailable. Please try again shortly.';

export async function acceptInvitation(_prev: AcceptState, formData: FormData): Promise<AcceptState> {
  const token = formData.get('token');
  if (!isTokenShape(token)) return { error: ACCEPT_MESSAGES.invalid };
  try {
    const [byIp, byToken] = await Promise.all([
      consumeAttempt(`invite:accept:ip:${await clientIp()}`, maxPerIp(), WINDOW),
      consumeAttempt(`invite:accept:token:${hashInvitationToken(token).slice(0, 32)}`, 10, WINDOW),
    ]);
    if (!byIp || !byToken) return { error: 'Too many attempts. Please wait a few minutes and try again.' };
  } catch {
    return { error: UNAVAILABLE };
  }

  const supabase = await createSupabaseServerClient();
  const [{ data: auth }, preview] = await Promise.all([supabase.auth.getUser(), previewInvitation(token)]);
  const step = decideAcceptance({
    state: preview.state,
    accountState: preview.accountState,
    invitedEmail: preview.email,
    sessionEmail: auth.user?.email ?? null,
  });
  const here = `/invite/${token}`;

  switch (step.kind) {
    case 'state':
      // The page re-renders with the state (expired, revoked, used, invalid).
      redirect(here);
    case 'mismatch':
      await recordAccessDenied('access.invitation_accept.denied', auth.user!.id, null, {
        reason: 'email_mismatch',
        invitation_id: preview.invitationId,
      });
      redirect(here);
    case 'sign_in':
      redirect(`/login?next=${encodeURIComponent(here)}`);
    case 'accept_with_session': {
      // Fail closed (review MN-5): without a readable assurance level, nothing is accepted.
      const { data: assurance, error: assuranceError } = await supabase.rpc('my_assurance', {});
      const a = assurance?.[0];
      if (assuranceError || !a) return { error: UNAVAILABLE };
      if (a.has_verified_factor && a.aal !== 'aal2') redirect(`/login/mfa?next=${encodeURIComponent(here)}`);
      const outcome = await acceptInvitationAs(token, auth.user!.id).catch(() => null);
      if (!outcome) return { error: UNAVAILABLE };
      return finish(outcome, null);
    }
    case 'create_account': {
      const email = preview.email!;
      const admin = createSupabaseAdminClient();
      if (step.create) {
        const created = await admin.auth.admin.createUser({
          email,
          email_confirm: true,
          app_metadata: { created_via: 'invitation' },
        });
        if (created.error || !created.data.user) {
          await recordAuthEvent('auth.invitation.account_created', 'failure', {
            email,
            reason: created.error?.code ?? 'unknown',
          });
          return { error: UNAVAILABLE };
        }
        await recordAuthEvent('auth.invitation.account_created', 'success', { userId: created.data.user.id });
      }
      // A one-time sign-in link generated server-side (never emailed) and verified at once: this opens a
      // session for the invited address. Receiving the invitation proved control of that address.
      const link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
      const hashed = link.data?.properties?.hashed_token;
      if (link.error || !hashed) return { error: UNAVAILABLE };
      const { data: session, error } = await supabase.auth.verifyOtp({
        token_hash: hashed,
        type: 'magiclink',
      });
      if (error || !session.user) return { error: UNAVAILABLE };
      // From here a session exists: unless a membership was created, it is ended again (review MN-6).
      let outcome: Awaited<ReturnType<typeof acceptInvitationAs>> | null = null;
      try {
        outcome = await acceptInvitationAs(token, session.user.id);
      } catch {
        outcome = null;
      } finally {
        if (!outcome || (outcome.result !== 'accepted' && outcome.result !== 'already_member'))
          await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
      }
      if (!outcome) return { error: UNAVAILABLE };
      return finish(outcome, '/onboarding/password');
    }
  }
}

function finish(
  outcome: { result: AcceptResult; tenantSlug: string | null },
  onboarding: string | null,
): AcceptState {
  if ((outcome.result === 'accepted' || outcome.result === 'already_member') && outcome.tenantSlug) {
    const workspace = `/app/${outcome.tenantSlug}`;
    redirect(onboarding ? `${onboarding}?next=${encodeURIComponent(workspace)}` : workspace);
  }
  const key =
    outcome.result === 'accepted' || outcome.result === 'already_member' ? 'invalid' : outcome.result;
  return { error: ACCEPT_MESSAGES[key] };
}

/** "Not you?" on the invitation page: sign out of this browser, then come back to the same link. */
export async function signOutForInvitation(formData: FormData): Promise<void> {
  const token = formData.get('token');
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  await supabase.auth.signOut({ scope: 'local' });
  if (data?.claims?.sub) await recordAuthEvent('auth.logout', 'success', { userId: data.claims.sub });
  redirect(isTokenShape(token) ? `/invite/${token}` : '/login?reason=signed_out');
}

export interface OnboardingState {
  error?: string;
  problems?: string[];
  fieldErrors?: Partial<Record<'firstName' | 'lastName' | 'confirm', string>>;
}

/**
 * Set-password step for a person whose account was just created by accepting an invitation. Allowed only
 * right after the one-time sign-in (the session's `otp` method, 15 minutes), like password recovery.
 */
export async function completeOnboarding(
  _prev: OnboardingState,
  formData: FormData,
): Promise<OnboardingState> {
  const supabase = await createSupabaseServerClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  if (!claims?.sub || !isRecentRecovery(claims as Record<string, unknown>))
    redirect('/forgot-password?expired=1');

  const parsed = onboardingSchema.safeParse({
    firstName: formData.get('firstName') ?? '',
    lastName: formData.get('lastName') ?? '',
    password: formData.get('password') ?? '',
    confirm: formData.get('confirm') ?? '',
    next: formData.get('next') ?? undefined,
  });
  if (!parsed.success) {
    const fieldErrors: OnboardingState['fieldErrors'] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if ((key === 'firstName' || key === 'lastName' || key === 'confirm') && !fieldErrors[key])
        fieldErrors[key] = issue.message;
    }
    return { error: parsed.error.issues[0]?.message ?? 'Check the form.', fieldErrors };
  }
  const v = parsed.data;
  const email = typeof claims.email === 'string' ? claims.email : undefined;
  const problems = passwordProblems(v.password, email);
  if (problems.length) return { problems };

  const { error } = await supabase.auth.updateUser({ password: v.password });
  if (error) {
    await recordAuthEvent('auth.onboarding.password_set', 'failure', {
      userId: claims.sub,
      reason: error.code,
    });
    if (error.code === 'weak_password')
      return { error: 'That password is too weak or has appeared in a data breach. Choose another.' };
    return { error: 'Couldn’t save your password. Please try again shortly.' };
  }
  // Own profile row only (RLS profiles_update_own).
  await supabase
    .from('profiles')
    .update({ first_name: v.firstName, last_name: v.lastName })
    .eq('id', claims.sub);
  await recordAuthEvent('auth.onboarding.password_set', 'success', { userId: claims.sub });
  redirect(safeNextPath(v.next));
}
