import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Card, EmptyState, PageHead } from '@/components/ui/primitives';
import { findNavItem } from '@/modules/access/navigation';
import { requirePlatformAdmin } from '@/modules/platform/context';
import { PLATFORM_NAVIGATION } from '@/modules/platform/navigation';

type Params = Promise<{ section: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { section } = await params;
  return { title: findNavItem(PLATFORM_NAVIGATION, section)?.title ?? 'Not found' };
}

/** Platform sections not built yet (FR-008-08). */
export default async function PlatformSectionPage({ params }: { params: Params }) {
  const { section } = await params;
  const item = findNavItem(PLATFORM_NAVIGATION, section);
  if (!item || item.id === '') notFound();
  await requirePlatformAdmin(`/platform/${section}`);
  return (
    <>
      <PageHead
        eyebrow="SAAS ADMIN CONSOLE"
        title={item.title}
        subtitle={`Delivered in Wave ${item.wave} of the roadmap`}
      />
      <Card title={item.label} subtitle="Module not connected yet">
        <EmptyState
          title="Coming soon"
          description={`This area is built in Wave ${item.wave}. Its approved design is preserved in the prototype and will be ported here unchanged.`}
        />
      </Card>
    </>
  );
}
