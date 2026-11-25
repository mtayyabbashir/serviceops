import { Card, EmptyState, PageHead } from '@/components/ui/primitives';

/** The standard no-access page used by restricted workspace sections (FR-003-08). */
export function NoAccess({ section }: { section: string }) {
  return (
    <>
      <PageHead title="No access" subtitle={section} />
      <Card title="You don’t have access to this page" subtitle="Your role doesn’t include this area">
        <EmptyState
          title="Access restricted"
          description="If you need this area for your work, ask your business administrator to update your role."
        />
      </Card>
    </>
  );
}
