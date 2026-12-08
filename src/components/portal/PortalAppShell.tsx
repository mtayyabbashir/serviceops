import type { ReactNode } from 'react';
import { businessInitials } from './PortalAuthShell';

/** Signed-in customer portal: a light top bar with the business identity and sign-out, then content. */
export function PortalAppShell({
  businessName,
  customerName,
  signOut,
  children,
}: {
  businessName: string;
  customerName?: string;
  signOut: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="portal-app">
      <header className="portal-topbar">
        <div className="portal-brand">
          <div className="logo-mark portal-mark">{businessInitials(businessName)}</div>
          <div>
            <strong>{businessName}</strong>
            <span>Customer portal</span>
          </div>
        </div>
        <div className="portal-topbar-actions">
          {customerName ? <span className="portal-customer">{customerName}</span> : null}
          {signOut}
        </div>
      </header>
      <main className="content portal-content" id="page-content">
        {children}
      </main>
    </div>
  );
}
