import Link from 'next/link';
import { requireMfaPassed } from '@/modules/tenancy/context';
import { SupportWorkspace, type SupportQuery } from '@/components/support/SupportWorkspace';
export default async function Helpdesk({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SupportQuery>;
}) {
  const { slug } = await params;
  await requireMfaPassed('/helpdesk/' + slug);
  return (
    <main style={{ maxWidth: 1200, margin: '0 auto', padding: 24 }}>
      <SupportWorkspace slug={slug} query={await searchParams} />
      <p>
        <Link href="/app">Return to workspaces</Link>
      </p>
    </main>
  );
}
