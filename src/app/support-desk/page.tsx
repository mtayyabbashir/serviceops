import Link from 'next/link';
import { requireMfaPassed } from '@/modules/tenancy/context';
import { SupportWorkspace, type SupportQuery } from '@/components/support/SupportWorkspace';
export default async function AgentSupport({ searchParams }: { searchParams: Promise<SupportQuery> }) {
  await requireMfaPassed('/support-desk');
  return (
    <main style={{ maxWidth: 1200, margin: '0 auto', padding: 24 }}>
      <SupportWorkspace staff query={await searchParams} />
      <p>
        <Link href="/app">Return to workspaces</Link>
      </p>
    </main>
  );
}
