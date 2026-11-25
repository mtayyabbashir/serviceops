import type { Metadata } from 'next';
import { AcceptInvitationForm } from '@/components/auth/AcceptInvitationForm';
import { formatKarachiDateTime } from '@/modules/email/templates';
import { decideAcceptance, type InvitationState } from '@/modules/invitations/acceptance';
import { signOutForInvitation } from '@/modules/invitations/accept-actions';
import { previewInvitation } from '@/modules/invitations/server';
import { isTokenShape, maskEmail } from '@/modules/invitations/token';
import { getClaims } from '@/modules/tenancy/context';

// The token in the URL must not leak to other sites (threat T10) or to search engines.
export const metadata: Metadata = {
  title: 'Invitation',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

const STATE_COPY: Record<Exclude<InvitationState, 'pending'>, { title: string; text: string }> = {
  invalid: {
    title: 'Invitation not valid',
    text: 'This invitation link isn’t valid. Check that you used the whole link from the email, or ask your administrator to send a new invitation.',
  },
  expired: {
    title: 'Invitation expired',
    text: 'This invitation has expired. Ask your administrator to resend it.',
  },
  revoked: {
    title: 'Invitation withdrawn',
    text: 'This invitation is no longer valid. Ask your administrator if you still need access.',
  },
  accepted: {
    title: 'Invitation already used',
    text: 'This invitation has already been accepted. Sign in to open your workspace.',
  },
};

/**
 * Invitation landing page (AUTHENTICATION.md §1, USER_ONBOARDING §3). GET has no side effects (scanner
 * safe): it only shows what the invitation is for. Accepting is the POST of the Accept button.
 */
export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const preview = isTokenShape(token) ? await previewInvitation(token) : null;
  const claims = await getClaims();
  const sessionEmail = typeof claims?.email === 'string' ? claims.email : null;
  const step = decideAcceptance({
    state: preview?.state ?? 'invalid',
    accountState: preview?.accountState ?? null,
    invitedEmail: preview?.email ?? null,
    sessionEmail,
  });

  if (step.kind === 'state' || !preview) {
    const copy = STATE_COPY[step.kind === 'state' ? step.state : 'invalid'];
    return (
      <div data-testid="invite-state" data-state={step.kind === 'state' ? step.state : 'invalid'}>
        <h1>{copy.title}</h1>
        <p className="lead">{copy.text}</p>
        <a className="btn primary" href="/login">
          Go to sign in
        </a>
      </div>
    );
  }

  const masked = maskEmail(preview.email ?? '');
  const role = preview.branchName ? `${preview.roleName} · ${preview.branchName}` : preview.roleName;
  return (
    <>
      <h1>Join {preview.tenantName}</h1>
      <p className="lead">
        {preview.inviterName ?? 'An administrator'} invited you to work in this business on ServiceOps.
      </p>
      <p className="info-box" data-testid="invite-for">
        This invitation is for <strong>{masked}</strong>. Only that email address can accept it.
      </p>
      <div className="detail-grid invite-details">
        <div>
          <div className="detail-label">Business</div>
          <div className="detail-value" data-testid="invite-business">
            {preview.tenantName}
          </div>
        </div>
        <div>
          <div className="detail-label">Role</div>
          <div className="detail-value" data-testid="invite-role">
            {role}
          </div>
        </div>
        <div>
          <div className="detail-label">Invited by</div>
          <div className="detail-value">{preview.inviterName ?? 'An administrator'}</div>
        </div>
        <div>
          <div className="detail-label">For</div>
          <div className="detail-value" data-testid="invite-email">
            {masked}
          </div>
        </div>
      </div>
      {preview.expiresAt ? (
        <p className="subtle small">Valid until {formatKarachiDateTime(preview.expiresAt)}.</p>
      ) : null}

      {step.kind === 'mismatch' ? (
        <>
          <div className="alert-strip form-alert" role="alert" data-testid="invite-mismatch">
            <span>
              This invitation was sent to {masked}, but you’re signed in with a different email. Sign out and
              open the link again.
            </span>
          </div>
          <form action={signOutForInvitation}>
            <input type="hidden" name="token" value={token} />
            <button type="submit" className="btn primary">
              Sign out and continue
            </button>
          </form>
        </>
      ) : step.kind === 'sign_in' ? (
        <>
          <p className="info-box">
            You already have a ServiceOps account. Sign in as {masked} to accept this invitation. Your other
            businesses are not affected.
          </p>
          <a
            className="btn primary"
            href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}
            data-testid="invite-sign-in"
          >
            Sign in to accept
          </a>
        </>
      ) : (
        <AcceptInvitationForm
          token={token}
          newAccount={step.kind === 'create_account'}
          signedInAs={step.kind === 'accept_with_session' ? masked : null}
        />
      )}
    </>
  );
}
