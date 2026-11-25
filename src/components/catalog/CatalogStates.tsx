'use client';
import { Button, Card, EmptyState, PageHead } from '@/components/ui/primitives';

/** Loading skeleton for the catalogue pages (the prototype rendered synchronously and had none). */
export function CatalogLoading({ title }: { title: string }) {
  return (
    <div aria-busy="true">
      <PageHead title={title} subtitle="Loading…" />
      <div className="grid three">
        {[0, 1, 2].map((i) => (
          <div key={i} className="card stat-card" aria-hidden="true" />
        ))}
      </div>
      <div className="section-gap" />
      <div className="card">
        <div className="empty" role="status">
          <p>Loading…</p>
        </div>
      </div>
    </div>
  );
}

/** Server error state with retry (toast-free: the page itself failed to load). */
export function CatalogError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <>
      <PageHead title={title} />
      <Card title="Couldn’t load this page" subtitle="Something went wrong on our side">
        <EmptyState
          title="Please try again"
          description="Your data is safe. If this keeps happening, contact support."
          action={
            <Button icon="refresh" onClick={onRetry}>
              Retry
            </Button>
          }
        />
      </Card>
    </>
  );
}
