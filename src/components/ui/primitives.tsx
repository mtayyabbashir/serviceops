import type { ReactNode } from 'react';
import { Icon } from './Icon';
import type { IconName } from './icon-paths';
import { statusClass } from '@/lib/format';

/** Prototype `badge()`. */
export function Badge({ status }: { status: string | null | undefined }) {
  const value = status || '—';
  return <span className={`badge ${statusClass(value)}`}>{value.replace(/_/g, ' ')}</span>;
}

/** Prototype `pageHead()`. */
export function PageHead({
  eyebrow = 'OPERATIONS WORKSPACE',
  title,
  subtitle,
  actions,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{subtitle ?? ''}</p>
      </div>
      <div className="head-btns">{actions}</div>
    </div>
  );
}

/** Prototype `card()`. */
export function Card({
  title,
  subtitle,
  extra,
  footer,
  children,
}: {
  title: string;
  subtitle?: string;
  extra?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h3>{title}</h3>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        {extra}
      </div>
      <div className="card-content">{children}</div>
      {footer ? <div className="card-foot">{footer}</div> : null}
    </section>
  );
}

/** Prototype `stat()`. */
export function Stat({
  label,
  value,
  icon = 'chart',
  detail = '',
  theme = '',
  trend,
}: {
  label: string;
  value: ReactNode;
  icon?: IconName;
  detail?: string;
  theme?: string;
  trend?: ReactNode;
}) {
  return (
    <div className="card stat-card">
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        <span className={`stat-icon ${theme}`}>
          <Icon name={icon} size={17} />
        </span>
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-foot">
        {trend ? <span className="trend">{trend}</span> : null}
        <span>{detail}</span>
      </div>
    </div>
  );
}

/** Prototype `empty()`. */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <Icon name="clipboard" size={36} />
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

/** Prototype `table()`: shows an empty state when there are no rows. */
export function DataTable({
  columns,
  children,
  rowCount,
  emptyTitle = 'Nothing to show',
  emptyDescription = 'Nothing has been added here yet.',
  caption,
}: {
  columns: readonly string[];
  children: ReactNode;
  rowCount: number;
  emptyTitle?: string;
  emptyDescription?: string;
  caption?: string;
}) {
  if (rowCount === 0) return <EmptyState title={emptyTitle} description={emptyDescription} />;
  return (
    // Focusable labelled region so keyboard users can scroll wide tables (axe: scrollable-region-focusable).
    <div className="table-wrap" tabIndex={0} role="region" aria-label={caption ?? 'Data table'}>
      <table className="data-table">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

type ButtonVariant = 'primary' | '' | 'danger' | 'dark' | 'soft';

/** Prototype `button()`: `btn` + variant class, icon first. */
export function Button({
  children,
  icon,
  variant = 'primary',
  size,
  type = 'button',
  ...rest
}: {
  children: ReactNode;
  icon?: IconName;
  variant?: ButtonVariant;
  size?: 'sm' | 'xs';
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'>) {
  return (
    <button type={type} className={['btn', variant, size].filter(Boolean).join(' ')} {...rest}>
      {icon ? <Icon name={icon} size={15} /> : null}
      {children}
    </button>
  );
}

/**
 * A page the signed-in person cannot use yet: say why in plain words and offer the next step
 * (usually two-step verification on their profile) instead of an empty page.
 */
export function AccessRequired({
  title,
  reason,
  profileHref,
}: {
  title: string;
  reason: string;
  profileHref?: string;
}) {
  return (
    <>
      <PageHead title={title} />
      <Card title="You can’t open this page yet">
        <p className="subtle">{reason}</p>
        {profileHref ? (
          <p>
            <a className="btn primary" href={profileHref + '#security'}>
              Set up two-step verification
            </a>
          </p>
        ) : null}
      </Card>
    </>
  );
}
