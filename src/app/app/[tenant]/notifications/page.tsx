import { Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { NotificationAction } from '@/components/notifications/NotificationAction';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { categories, priorities } from '@/modules/notifications/schema';
import { notificationHref } from '@/modules/notifications/service';
import { humanize } from '@/lib/format';

/** "appointments" → "appointments", "crm" → "CRM": for "Mute …" button text. */
const categoryLabel = (c: string) => {
  const h = humanize(c);
  return h === h.toUpperCase() ? h : h.charAt(0).toLowerCase() + h.slice(1);
};

export default async function NotificationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ status?: string; category?: string; priority?: string; page?: string }>;
}) {
  const { tenant } = await params;
  const q = await searchParams;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/notifications');
  const db = await createSupabaseServerClient();
  const status = ['all', 'unread', 'read', 'archived'].includes(q.status ?? '') ? q.status! : 'all';
  const category = (categories as readonly string[]).includes(q.category ?? '') ? q.category! : '';
  const priority = (priorities as readonly string[]).includes(q.priority ?? '') ? q.priority! : '';
  const page = /^\d{1,5}$/.test(q.page ?? '') ? Math.max(1, Number(q.page)) : 1;
  let inbox = db
    .from('notifications')
    .select('*', { count: 'exact' })
    .eq('tenant_id', w.tenant.id)
    .eq('recipient_id', w.user.id);
  if (status === 'archived') inbox = inbox.not('archived_at', 'is', null);
  else {
    inbox = inbox.is('archived_at', null);
    if (status === 'unread') inbox = inbox.is('read_at', null);
    if (status === 'read') inbox = inbox.not('read_at', 'is', null);
  }
  if (category) inbox = inbox.eq('category', category);
  if (priority) inbox = inbox.eq('priority', priority);
  const [result, preferences, unread] = await Promise.all([
    inbox
      .order('created_at', { ascending: false })
      .order('id')
      .range((page - 1) * 30, page * 30 - 1),
    db
      .from('notification_preferences')
      .select('category,enabled')
      .eq('tenant_id', w.tenant.id)
      .eq('user_id', w.user.id),
    db.rpc('notification_unread', { p_tenant_id: w.tenant.id }),
  ]);
  if (result.error || preferences.error || unread.error)
    throw new Error('Unable to load notification centre');
  const rows = result.data ?? [];
  const enabled = new Map((preferences.data ?? []).map((p) => [p.category, p.enabled]));
  const url = (p: number) =>
    '?status=' + status + '&category=' + category + '&priority=' + priority + '&page=' + p;
  return (
    <>
      <PageHead
        title="Notification Centre"
        subtitle="Your personal inbox for business events and actionable alerts."
        actions={
          <NotificationAction tenant={tenant} payload={{ op: 'refresh' }} label="Refresh due alerts" />
        }
      />
      <div className="grid three">
        <Stat label="Unread notifications" value={Number(unread.data ?? 0)} icon="bell" />
        <Stat label="Matching notifications" value={result.count ?? 0} />
      </div>
      <div className="section-gap" />
      <Card title="Inbox" subtitle="Only notifications you currently have permission to view are shown.">
        <form method="get" className="toolbar">
          <label>
            Status
            <select className="input" name="status" defaultValue={status}>
              <option value="all">All active</option>
              <option value="unread">Unread</option>
              <option value="read">Read</option>
              <option value="archived">Archived</option>
            </select>
          </label>
          <label>
            Category
            <select className="input" name="category" defaultValue={category}>
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label>
            Priority
            <select className="input" name="priority" defaultValue={priority}>
              <option value="">All priorities</option>
              {priorities.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <button className="btn" type="submit">
            Filter
          </button>
        </form>
        <NotificationAction
          tenant={tenant}
          payload={{ op: 'read_all' }}
          label="Mark all active notifications as read"
        />
        <DataTable
          columns={['Notification', 'Category / priority', 'Received (PKT)', 'Status', 'Actions']}
          rowCount={rows.length}
          emptyTitle="No notifications match these filters"
        >
          {rows.map((n) => {
            const href = notificationHref(tenant, n.target_module, n.resource_id);
            return (
              <tr key={n.id}>
                <td>
                  <strong>{n.title}</strong>
                  <p>{n.body}</p>
                  <small>Reference: {n.resource_id}</small>
                </td>
                <td>
                  {n.category}
                  <p>
                    <Badge status={n.priority} />
                  </p>
                </td>
                <td>{new Date(n.created_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}</td>
                <td>
                  <Badge status={n.archived_at ? 'archived' : n.read_at ? 'read' : 'unread'} />
                </td>
                <td>
                  {href ? (
                    <a className="btn sm" href={href}>
                      Open record area
                    </a>
                  ) : null}
                  <NotificationAction
                    tenant={tenant}
                    payload={{ op: n.read_at ? 'unread' : 'read', notificationId: n.id }}
                    label={n.read_at ? 'Mark unread' : 'Mark read'}
                  />
                  <NotificationAction
                    tenant={tenant}
                    payload={{ op: n.archived_at ? 'restore' : 'archive', notificationId: n.id }}
                    label={n.archived_at ? 'Restore' : 'Archive'}
                  />
                </td>
              </tr>
            );
          })}
        </DataTable>
        <p>
          Page {page} · {result.count ?? 0} notifications
        </p>
        {page > 1 ? (
          <a className="btn" href={url(page - 1)}>
            Previous
          </a>
        ) : null}
        {page * 30 < (result.count ?? 0) ? (
          <a className="btn" href={url(page + 1)}>
            Next
          </a>
        ) : null}
      </Card>
      <div className="section-gap" />
      <Card
        title="Notification preferences"
        subtitle="Choose which categories generate new in-app notifications. Existing history remains available."
      >
        <DataTable columns={['Category', 'Setting', 'Action']} rowCount={categories.length}>
          {categories.map((c) => {
            const on = enabled.get(c) ?? true;
            return (
              <tr key={c}>
                <td>{humanize(c)}</td>
                <td>
                  <Badge status={on ? 'enabled' : 'muted'} />
                </td>
                <td>
                  <NotificationAction
                    tenant={tenant}
                    payload={{ op: 'preference', category: c, enabled: !on }}
                    label={(on ? 'Mute ' : 'Enable ') + categoryLabel(c)}
                  />
                </td>
              </tr>
            );
          })}
        </DataTable>
        <p>
          Due alerts are refreshed on demand. The header count refreshes automatically every 30 seconds while
          the workspace is open.
        </p>
      </Card>
    </>
  );
}
