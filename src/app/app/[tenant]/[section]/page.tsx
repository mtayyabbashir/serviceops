import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Card, EmptyState, PageHead } from '@/components/ui/primitives';
import { WORKSPACE_NAVIGATION, filterNavigation, findNavItem } from '@/modules/access/navigation';
import { previewContext } from '@/modules/preview/preview';

type Params = Promise<{ tenant: string; section: string }>;

function resolve(section: string) {
  // Only sections the viewer may see resolve; everything else is a 404 (no information leak).
  return findNavItem(filterNavigation(WORKSPACE_NAVIGATION, previewContext.permissions), section);
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const item = resolve((await params).section);
  return { title: item?.title ?? 'Not found' };
}

export default async function SectionPlaceholder({ params }: { params: Params }) {
  const { section } = await params;
  const item = resolve(section);
  if (!item || item.id === '') notFound();
  return (
    <>
      <PageHead title={item.title} subtitle={`Delivered in Wave ${item.wave} of the roadmap`} />
      <Card title={item.label} subtitle="Module not connected yet">
        <EmptyState
          title="Coming soon"
          description={`This module is built in Wave ${item.wave}. Its approved design is preserved in the prototype and will be ported here unchanged.`}
        />
      </Card>
    </>
  );
}
