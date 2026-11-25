import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMyWorkspaces, requireClaims } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Choose a business' };

/** FR-003-05: people with several active memberships choose where to work. */
export default async function SelectOrganizationPage() {
  await requireClaims('/select-organization');
  const workspaces = (await getMyWorkspaces()).filter((w) => w.canAccess);
  if (workspaces.length === 0) redirect('/account/unavailable');
  if (workspaces.length === 1) redirect(`/app/${workspaces[0]!.slug}`);
  return (
    <>
      <h1>Choose a business</h1>
      <p className="lead">You have access to more than one business.</p>
      <nav aria-label="Your businesses">
        {workspaces.map((w) => (
          <Link key={w.tenantId} href={`/app/${w.slug}`} className="workspace-choice">
            <span className="workspace-avatar" aria-hidden="true">
              {w.name
                .split(/\s+/)
                .slice(0, 2)
                .map((p) => p[0])
                .join('')
                .toUpperCase()}
            </span>
            <span>
              <strong>{w.name}</strong>
              <small>{w.industry}</small>
            </span>
          </Link>
        ))}
      </nav>
    </>
  );
}
