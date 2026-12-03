import { requirePlatformAdmin } from '@/modules/platform/context';
import { SupportWorkspace, type SupportQuery } from '@/components/support/SupportWorkspace';
export default async function PlatformSupport({ searchParams }: { searchParams: Promise<SupportQuery> }) {
  await requirePlatformAdmin('/platform/support');
  return <SupportWorkspace staff query={await searchParams} />;
}
