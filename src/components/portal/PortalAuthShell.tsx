import type { ReactNode } from 'react';

/** Initials for the business mark: first letters of the first two words ("Elmwood Dental Studio" → "ED"). */
export function businessInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (
    words
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '•'
  );
}

/**
 * Customer portal sign-in, sign-up and recovery layout: the staff auth look (navy brand panel + white
 * card), branded with the business instead of ServiceOps, because customers sign in to their clinic or
 * salon, not to the SaaS.
 */
export function PortalAuthShell({ businessName, children }: { businessName: string; children: ReactNode }) {
  return (
    <div className="auth-page">
      <aside className="auth-brand" aria-hidden="true">
        <div className="logo">
          <div className="logo-mark portal-mark">{businessInitials(businessName)}</div>
          <div>
            <div className="logo-name portal-business-name">{businessName}</div>
            <span className="logo-sub">Customer portal</span>
          </div>
        </div>
        <div>
          <h2>Book and manage your appointments online.</h2>
          <p>
            See upcoming visits, choose a time that suits you, reschedule or cancel, and keep your invoices
            and packages in one secure account with {businessName}.
          </p>
        </div>
        <small>Powered by ServiceOps</small>
      </aside>
      <main className="auth-main" id="page-content">
        <section className="card auth-card">
          <div className="card-content">
            <p className="portal-auth-business">{businessName}</p>
            {children}
          </div>
        </section>
      </main>
    </div>
  );
}
