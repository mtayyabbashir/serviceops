import type { Metadata } from 'next';
import { requireWorkspace } from '@/modules/tenancy/context';
import { Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { Icon } from '@/components/ui/Icon';

export const metadata: Metadata = { title: 'Workspace foundation' };

const WAVES = [
  {
    wave: 'Wave 0',
    title: 'Engineering foundation',
    detail: 'Design system, app shell, local database, quality gates',
    status: 'completed',
  },
  {
    wave: 'Wave 1',
    title: 'Identity & access',
    detail: 'Login, invitations, users, roles, email, audit',
    status: 'in_progress',
  },
  {
    wave: 'Wave 2',
    title: 'Pilot business core',
    detail: 'Services, staff, customers, bookings, front desk, payments',
    status: 'pending',
  },
  {
    wave: 'Wave 3',
    title: 'Growth modules',
    detail: 'Packages, inventory, leads, reports, WhatsApp',
    status: 'pending',
  },
];

export default async function OverviewPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  await requireWorkspace(tenant, `/app/${tenant}`);
  return (
    <>
      <PageHead
        title="Workspace foundation"
        subtitle="Signed in to the production application · business modules are connected in Wave 2"
      />
      <div className="alert-strip" role="note">
        <Icon name="alert" size={16} />
        <span>
          You are signed in to your real workspace and your menu reflects your role. Bookings, customers and
          other business data arrive in Wave 2.
        </span>
      </div>
      <div className="grid four">
        <Stat label="Delivery waves planned" value="5" icon="layers" detail="See the project roadmap" />
        <Stat
          label="Screens in the design"
          value="36"
          icon="dashboard"
          theme="blue"
          detail="Ported module by module"
        />
        <Stat label="Data connected" value="0" icon="box" theme="gold" detail="Arrives in Wave 2" />
        <Stat
          label="Security model"
          value="RLS"
          icon="shield"
          theme="purple"
          detail="Enforced in the database"
        />
      </div>
      <div className="section-gap" />
      <Card title="Delivery roadmap" subtitle="Each module opens here as it is delivered">
        <DataTable columns={['Wave', 'Scope', 'Status']} rowCount={WAVES.length} caption="Delivery roadmap">
          {WAVES.map((w) => (
            <tr key={w.wave}>
              <td>
                <strong>{w.wave}</strong>
                <br />
                <small className="subtle">{w.title}</small>
              </td>
              <td>{w.detail}</td>
              <td>
                <Badge status={w.status} />
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
    </>
  );
}
