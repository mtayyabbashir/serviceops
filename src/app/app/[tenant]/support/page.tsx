import { requireWorkspace } from '@/modules/tenancy/context';
import { SupportWorkspace, type SupportQuery } from '@/components/support/SupportWorkspace';
export default async function BusinessSupport({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<SupportQuery>;
}) {
  const { tenant } = await params;
  await requireWorkspace(tenant, '/app/' + tenant + '/support');
  return <SupportWorkspace slug={tenant} query={await searchParams} />;
}
