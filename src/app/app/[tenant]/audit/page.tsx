import type { Metadata } from 'next';
import { AuditLog } from '@/components/audit/AuditLog';
import { Card, EmptyState, PageHead } from '@/components/ui/primitives';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { AUDIT_CATEGORIES } from '@/modules/audit/labels';
import { toView } from '@/modules/audit/present';
import { actorNames, searchAuditEvents } from '@/modules/audit/repository';
import { auditFilterSchema, auditPageSchema, firstValues } from '@/modules/audit/schema';
import { requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Activity & audit' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Prototype `auditPage()` (SCR-29), backed by public.audit_events (FEAT-009). */
export default async function AuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: SearchParams;
}) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/audit`);
  if (!workspace.permissions.has('audit.view')) {
    // Same no-access page as other restricted sections (FR-003-08).
    return (
      <>
        <PageHead title="No access" subtitle="Activity & audit" />
        <Card title="You don’t have access to this page" subtitle="Your role doesn’t include this area">
          <EmptyState
            title="Access restricted"
            description="If you need this area for your work, ask your business administrator to update your role."
          />
        </Card>
      </>
    );
  }

  const raw = firstValues(await searchParams);
  const filters = auditFilterSchema.parse(raw);
  const cursor = auditPageSchema.parse(raw);
  const supabase = await createSupabaseServerClient();
  const [page, names] = await Promise.all([
    searchAuditEvents(supabase, workspace.tenant.id, filters, cursor),
    actorNames(supabase, workspace.tenant.id),
  ]);

  return (
    <AuditLog
      tenant={tenant}
      events={page.rows.map((r) => toView(r, names))}
      filters={filters}
      olderCursor={page.olderCursor}
      newerCursor={page.newerCursor}
      paged={Boolean(cursor.before || cursor.after)}
      categories={AUDIT_CATEGORIES.map((c) => [c.id, c.label] as const)}
      actors={[...names.entries()].map(([id, name]) => [id, name] as const)}
    />
  );
}
