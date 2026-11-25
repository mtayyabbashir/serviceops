import Link from 'next/link';
import { EmptyState } from '@/components/ui/primitives';

export default function NotFound() {
  return (
    <main className="content" style={{ maxWidth: 640, margin: '80px auto' }}>
      <section className="card">
        <div className="card-content">
          <EmptyState
            title="Page not found"
            description="The page you are looking for does not exist or you do not have access to it."
            action={
              <Link className="btn primary" href="/">
                Go to workspace
              </Link>
            }
          />
        </div>
      </section>
    </main>
  );
}
