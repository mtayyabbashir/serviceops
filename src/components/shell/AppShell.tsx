'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Icon } from '@/components/ui/Icon';
import type { NavGroup } from '@/modules/access/navigation';
import { initials } from '@/lib/format';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { logout } from '@/modules/identity/actions';

export interface ShellTenant {
  slug: string;
  name: string;
  logo: string;
  industry: string;
  plan: string;
}

export interface ShellUser {
  email: string;
  name: string;
  roleLabel: string;
}

// Matches the prototype's mobile breakpoint (prototype.css: max-width 950px moves the sidebar off-canvas).
const MOBILE_QUERY = '(max-width: 950px)';
function subscribeMobile(onChange: () => void) {
  const mql = window.matchMedia(MOBILE_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}
function useIsMobileLayout() {
  return useSyncExternalStore(
    subscribeMobile,
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false,
  );
}

/**
 * Prototype `layout()` + `navHtml()`: same DOM structure and class names, so prototype.css styles it
 * identically. Additions: real links, aria-current, skip link, keyboard-accessible mobile menu.
 */
export function AppShell({
  tenant,
  user,
  navigation,
  pageTitles,
  canCreateBooking,
  canSwitchBusiness = false,
  showNotifications = false,
  basePath,
  profileHref,
  crumbRoot = 'Workspace',
  children,
}: {
  tenant: ShellTenant;
  user: ShellUser;
  navigation: NavGroup[];
  pageTitles: Record<string, string>;
  canCreateBooking: boolean;
  /** Notification Centre module on for this deployment (src/modules/access/modules.ts). */
  showNotifications?: boolean;
  canSwitchBusiness?: boolean;
  /** Root of the navigation links; defaults to the tenant workspace (`/app/<slug>`). */
  basePath?: string;
  /** Target of "My profile & security" in the user menu; defaults to `<basePath>/profile`. */
  profileHref?: string;
  /** First breadcrumb segment ("Workspace" in businesses, "Platform" in the console). */
  crumbRoot?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  // The menu remembers the path it was opened on, so any navigation closes it without an effect.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const mobileOpen = openedOn === pathname;
  const setMobileOpen = (open: boolean) => setOpenedOn(open ? pathname : null);
  const base = basePath ?? `/app/${tenant.slug}`;
  const activeId = pathname === base ? '' : (pathname.slice(base.length + 1).split('/')[0] ?? '');
  const pageTitle = pageTitles[activeId] ?? 'Workspace';

  const [menuOpenOn, setMenuOpenOn] = useState<string | null>(null);
  const menuOpen = menuOpenOn === pathname;
  const isMobileLayout = useIsMobileLayout();
  // D-UI-02: off-canvas and closed = inert (removed from the tab order and accessibility tree).
  const sidebarInert = isMobileLayout && !mobileOpen;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);

  // Focus management for the mobile menu: into the menu on open, back to the menu button on close.
  useEffect(() => {
    if (mobileOpen) {
      wasOpen.current = true;
      sidebarRef.current?.querySelector<HTMLElement>('.nav-link')?.focus();
      const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenedOn(null);
      document.addEventListener('keydown', onKey);
      return () => document.removeEventListener('keydown', onKey);
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      // Only return focus when the menu button is visible (mobile layout).
      if (menuButtonRef.current?.offsetParent) menuButtonRef.current.focus();
    }
  }, [mobileOpen]);

  return (
    <div className="app">
      <a className="skip-link" href="#page-content">
        Skip to content
      </a>
      <div
        className={`mobile-overlay ${mobileOpen ? 'open' : ''}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />
      <aside
        ref={sidebarRef}
        className={`sidebar ${mobileOpen ? 'open' : ''}`}
        id="app-sidebar"
        aria-label="Main navigation"
        inert={sidebarInert}
      >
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
        <div className="workspace-tile">
          <div className="workspace-avatar">{tenant.logo}</div>
          <div style={{ minWidth: 0 }}>
            <div className="workspace-name">{tenant.name}</div>
            <span>
              {tenant.industry} · {tenant.plan}
            </span>
          </div>
        </div>
        <nav className="nav-body">
          {navigation.map((group) => (
            <div key={group.label} role="group" aria-label={group.label}>
              <div className="nav-label">{group.label}</div>
              {group.items.map((item) => {
                const href = item.id ? `${base}/${item.id}` : base;
                const active = item.id === activeId;
                return (
                  <Link
                    key={item.id || 'overview'}
                    href={href}
                    className={`nav-link ${active ? 'active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setOpenedOn(null)}
                  >
                    <Icon name={item.icon} />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="version">SERVICEOPS · v0.1 FOUNDATION</div>
        </div>
      </aside>
      <div className="main-area">
        <header className="topbar">
          <div className="top-left">
            <button
              ref={menuButtonRef}
              type="button"
              className="head-icon mobile-menu"
              onClick={() => setMobileOpen(!mobileOpen)}
              aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileOpen}
              aria-controls="app-sidebar"
            >
              <Icon name="menu" />
            </button>
            <div className="breadcrumb">
              {crumbRoot} <span className="crumb-line">/</span> <strong>{pageTitle}</strong>
            </div>
          </div>
          <div className="top-actions">
            <div className="search-shell">
              <Icon name="search" size={15} />
              <input
                placeholder="Search commands & records"
                aria-label="Search (available in Wave 2)"
                title="Search arrives with the business modules (Wave 2)"
                disabled
                autoComplete="off"
              />
              <kbd>⌘ K</kbd>
            </div>
            {canCreateBooking ? (
              <Link className="btn primary topbar-cta" href={`${base}/quick-book`} aria-label="New booking">
                <Icon name="plus" size={15} /> <span className="btn-label">New booking</span>
              </Link>
            ) : null}
            {showNotifications && base.startsWith('/app/') ? (
              <NotificationBell key={base} base={base} />
            ) : null}
            <button
              type="button"
              className="role-trigger"
              onClick={() => setMenuOpenOn(menuOpen ? null : pathname)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls="user-menu"
              aria-label={`${initials(user.name)} ${user.name} ${user.roleLabel}, account menu`}
            >
              <span className="mini-avatar" aria-hidden="true">
                {initials(user.name)}
              </span>{' '}
              <span className="nameblock">
                <strong>{user.name}</strong>
                <br />
                <span className="small">{user.roleLabel}</span>
              </span>
              <Icon name="down" size={13} />
            </button>
          </div>
          {menuOpen ? (
            <div className="popover" id="user-menu" role="menu" aria-label="Account">
              <h4>Signed in as</h4>
              <div className="popover-item" style={{ cursor: 'default' }}>
                <Icon name="user" size={15} />
                <span>{user.email}</span>
              </div>
              <div className="role-section" />
              <Link className="popover-item" role="menuitem" href={profileHref ?? `${base}/profile`}>
                <Icon name="settings" size={15} /> My profile &amp; security
              </Link>
              {canSwitchBusiness ? (
                <Link className="popover-item" role="menuitem" href="/select-organization">
                  <Icon name="building" size={15} /> Switch business
                </Link>
              ) : null}
              <form action={logout}>
                <button type="submit" className="popover-item" role="menuitem">
                  <Icon name="logout" size={15} /> Sign out
                </button>
              </form>
            </div>
          ) : null}
        </header>
        <main className="content" id="page-content" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
