import { requireWorkspace } from '@/modules/tenancy/context';
import { OwnerBilling } from '@/components/billing/OwnerBilling';

export default async function SubscriptionPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  await requireWorkspace(tenant, '/app/' + tenant + '/subscription');
  return <OwnerBilling slug={tenant} profileHref={'/app/' + tenant + '/profile'} />;
}
