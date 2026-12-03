import Link from 'next/link';
import { requireMfaPassed } from '@/modules/tenancy/context';
import { OwnerBilling } from '@/components/billing/OwnerBilling';

export default async function BillingRecoveryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireMfaPassed('/billing/' + slug);
  return (
    <main style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
      <OwnerBilling slug={slug} />
      <p>
        <Link href="/app">Return to businesses</Link>
      </p>
    </main>
  );
}
