import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Card, EmptyState, PageHead } from '@/components/ui/primitives';
import { WORKSPACE_NAVIGATION, filterNavigation, findNavItem } from '@/modules/access/navigation';
import { requireWorkspace } from '@/modules/tenancy/context';

type Params = Promise<{ tenant: string; section: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { section } = await params;
  return { title: findNavItem(WORKSPACE_NAVIGATION, section)?.title ?? 'Not found' };
}

export default async function SectionPage({ params }: { params: Params }) {
  const { tenant, section } = await params;
  const item = findNavItem(WORKSPACE_NAVIGATION, section);
  if (!item || item.id === '') notFound();
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/${section}`);
  const allowed = findNavItem(filterNavigation(WORKSPACE_NAVIGATION, workspace.permissions), section);
  if (!allowed) {
    // FR-003-08: known section the person may not use.
    return (
      <>
        <PageHead title="No access" subtitle={item.title} />
        <Card title="You don’t have access to this page" subtitle="Your role doesn’t include this area">
          <EmptyState
            title="Access restricted"
            description="If you need this area for your work, ask your business administrator to update your role."
          />
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHead title={item.title} subtitle="Not available yet" />
      <Card title={item.label}>
        <EmptyState title="Coming soon" description="This area will be added in a later release." />
      </Card>
    </>
  );
}
