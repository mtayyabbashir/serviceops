import type { ReactNode } from 'react';
import { Icon } from '@/components/ui/Icon';

/** Shared layout for sign-in and account-state pages (AUTHENTICATION.md §1). */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <aside className="auth-brand" aria-hidden="true">
        <div className="logo">
          <div className="logo-mark">
            <Icon name="layers" size={23} />
          </div>
          <div>
            <div className="logo-name">
              service<span style={{ fontWeight: 440 }}>ops</span>
            </div>
            <span className="logo-sub">Enterprise workspace</span>
          </div>
        </div>
        <div>
          <h2>Run your appointments, team and front desk in one place.</h2>
          <p>
            Secure, invitation-only access for your business. Your data stays separate from every other
            business.
          </p>
        </div>
        <small>© ServiceOps</small>
      </aside>
      <main className="auth-main" id="page-content">
        <section className="card auth-card">
          <div className="card-content">{children}</div>
        </section>
      </main>
    </div>
  );
}
