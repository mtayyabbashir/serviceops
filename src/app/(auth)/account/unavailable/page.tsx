import type { Metadata } from 'next';
import { logout } from '@/modules/identity/actions';
import { getClaims, getMyWorkspaces } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Account unavailable' };

/** FR-003-05/07: neutral message for suspended, deactivated or missing access. */
export default async function AccountUnavailablePage() {
  const claims = await getClaims();
  const workspaces = claims ? await getMyWorkspaces() : [];
  const others = workspaces.filter((w) => w.canAccess);
  return (
    <>
      <h1>Access unavailable</h1>
      <p className="lead">
        Your account doesn’t currently have access to a business workspace. If you think this is a mistake,
        contact the administrator of your business.
      </p>
      {others.length > 0 ? (
        <p>
          <a className="auth-link" href="/select-organization">
            Go to a business you can access
          </a>
        </p>
      ) : null}
      {claims ? (
        <form action={logout}>
          <button type="submit" className="btn primary">
            Sign out
          </button>
        </form>
      ) : (
        <a className="btn primary" href="/login">
          Go to sign in
        </a>
      )}
    </>
  );
}
