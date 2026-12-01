import { getMyWorkspaces, requireMfaPassed } from '@/modules/tenancy/context';
import { Card, PageHead } from '@/components/ui/primitives';

export default async function BillingIndex() {
  await requireMfaPassed('/billing');
  const rows = (await getMyWorkspaces()).filter(
    (w) => w.membershipStatus === 'active' && w.tenantStatus === 'suspended',
  );
  return (
    <main style={{ maxWidth: 900, margin: '0 auto', padding: 24 }}>
      <PageHead
        title="Business account access"
        subtitle="Organization administrators can review subscription billing for suspended businesses."
      />
      <Card title="Suspended businesses">
        {rows.length ? (
          rows.map((w) => (
            <p key={w.tenantId}>
              <a href={'/billing/' + w.slug}>{w.name}</a>
            </p>
          ))
        ) : (
          <p>No suspended businesses found.</p>
        )}
      </Card>
      <p>
        <a href="/select-organization">Switch business</a>
      </p>
    </main>
  );
}
