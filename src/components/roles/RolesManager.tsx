'use client';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { saveRole, setRoleStatus } from '@/modules/access/actions';

export interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  system: boolean;
  scope: 'organization' | 'branch';
  viewMode: 'full' | 'mobile';
  status: 'active' | 'archived';
  version: number;
  permissions: string[];
  assigned: number;
}

export interface PermissionInfo {
  code: string;
  module: string;
  description: string;
  highPrivilege: boolean;
}

interface Draft {
  roleId: string | null;
  version: number | null;
  name: string;
  description: string;
  scope: 'organization' | 'branch';
  viewMode: 'full' | 'mobile';
  permissions: Set<string>;
  /** People assigned to the role being edited (scope is locked while > 0). */
  assigned: number;
}

const SCOPE_LABEL = { branch: 'Assigned branch', organization: 'All business branches' } as const;
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');

/** Prototype `permissionsPage()` + `openRoleEditor()`, backed by the FEAT-004 database functions. */
export function RolesManager({
  tenant,
  roles,
  catalogue,
  canManage,
  grantable,
}: {
  tenant: string;
  roles: RoleRow[];
  catalogue: PermissionInfo[];
  canManage: boolean;
  grantable: string[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [viewing, setViewing] = useState<RoleRow | null>(null);
  const [archiving, setArchiving] = useState<RoleRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const mayGrant = useMemo(() => new Set(grantable), [grantable]);
  const modules = useMemo(() => {
    const groups = new Map<string, PermissionInfo[]>();
    for (const p of catalogue) groups.set(p.module, [...(groups.get(p.module) ?? []), p]);
    return [...groups.entries()];
  }, [catalogue]);
  const highPrivilege = useMemo(
    () => new Set(catalogue.filter((p) => p.highPrivilege).map((p) => p.code)),
    [catalogue],
  );

  const system = roles.filter((r) => r.system);
  const custom = roles.filter((r) => !r.system && r.status === 'active');
  const archived = roles.filter((r) => !r.system && r.status === 'archived');
  const listed = [...custom, ...system, ...(showArchived ? archived : [])];
  const active = [...system, ...custom];
  // Review M2: a role can be changed only by someone holding everything it contains.
  const manageable = (r: RoleRow) => canManage && r.permissions.every((c) => mayGrant.has(c));

  function openEditor(role?: RoleRow, asTemplate = false) {
    setError(null);
    setDraft({
      roleId: role && !asTemplate ? role.id : null,
      version: role && !asTemplate ? role.version : null,
      name: role ? (asTemplate ? `${role.name} (custom)` : role.name) : '',
      description: role?.description ?? '',
      scope: role?.scope ?? 'branch',
      viewMode: role?.viewMode ?? 'full',
      // A template keeps only what the editor may grant.
      permissions: new Set((role?.permissions ?? []).filter((c) => !asTemplate || mayGrant.has(c))),
      assigned: role && !asTemplate ? role.assigned : 0,
    });
  }

  function toggle(code: string) {
    if (!draft) return;
    const next = new Set(draft.permissions);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setDraft({ ...draft, permissions: next });
  }

  function submit() {
    if (!draft || pending || draft.permissions.size === 0 || selectedBlocked.length > 0) return;
    setError(null);
    startTransition(async () => {
      const result = await saveRole({
        tenant,
        roleId: draft.roleId,
        version: draft.version,
        name: draft.name,
        description: draft.description,
        scope: draft.scope,
        viewMode: draft.viewMode,
        permissions: [...draft.permissions].sort(),
      });
      if (!result.ok) {
        setError(result.error ?? 'Couldn’t save the role.');
        return;
      }
      toast(draft.roleId ? 'Role saved' : 'Custom role created');
      setDraft(null);
      router.refresh();
    });
  }

  function changeStatus(role: RoleRow, status: 'active' | 'archived') {
    startTransition(async () => {
      const result = await setRoleStatus({ tenant, roleId: role.id, version: role.version, status });
      setArchiving(null);
      if (!result.ok) {
        toast(result.error ?? 'Couldn’t update the role.', true);
        return;
      }
      toast(status === 'archived' ? `${role.name} archived` : `${role.name} restored`);
      router.refresh();
    });
  }

  const mobileBlocked = (code: string) => draft?.viewMode === 'mobile' && highPrivilege.has(code);
  const selectedBlocked = draft ? [...draft.permissions].filter(mobileBlocked) : [];

  return (
    <>
      <PageHead
        title="User roles & permissions"
        subtitle="Define reusable roles, assign least-privilege access and choose full or mobile-first workspaces."
        actions={
          canManage ? (
            <Button icon="plus" onClick={() => openEditor()}>
              Create custom role
            </Button>
          ) : null
        }
      />
      <h2 className="sr-only">Roles overview</h2>
      <div className="grid four">
        <Stat label="System role templates" value={system.length} icon="shield" detail="Protected defaults" />
        <Stat
          label="Custom roles"
          value={custom.length}
          icon="users"
          detail="Business-specific access"
          theme="blue"
        />
        <Stat
          label="Role assignments"
          value={active.reduce((n, r) => n + r.assigned, 0)}
          icon="user"
          detail="Across all active roles"
          theme="gold"
        />
        <Stat
          label="Mobile booking roles"
          value={active.filter((r) => r.viewMode === 'mobile').length}
          icon="phone"
          detail="One-screen booking experience"
          theme="purple"
        />
      </div>
      <div className="section-gap" />
      <Card
        title="Role directory"
        subtitle="Business-specific roles and system templates"
        extra={
          archived.length ? (
            <button type="button" className="text-link" onClick={() => setShowArchived((v) => !v)}>
              {showArchived ? 'Hide archived' : `Show archived (${archived.length})`}
            </button>
          ) : null
        }
      >
        <DataTable
          caption="Role directory"
          columns={['Role', 'Type', 'Experience', 'Scope', 'Assigned users', 'Actions']}
          rowCount={listed.length}
        >
          {listed.map((r) => (
            <tr key={r.id}>
              <td className="primary-col">
                {r.name}
                <div className="tiny muted">{r.description || 'Configurable staff permissions'}</div>
              </td>
              <td>
                <Badge status={r.system ? 'System' : r.status === 'archived' ? 'Archived' : 'Custom'} />
              </td>
              <td>
                <span className="pill">{r.viewMode === 'mobile' ? 'Mobile-first' : 'Full workspace'}</span>
              </td>
              <td>{r.scope === 'organization' ? 'Organization' : 'Branch'}</td>
              <td>{r.assigned}</td>
              <td>
                <div className="table-actions">
                  {!r.system && r.status === 'active' && manageable(r) ? (
                    <>
                      <Button
                        variant=""
                        size="sm"
                        onClick={() => openEditor(r)}
                        aria-label={`Edit ${r.name}`}
                      >
                        Edit
                      </Button>
                      <button
                        type="button"
                        className="action-btn"
                        title={r.assigned > 0 ? 'Assigned roles can’t be archived' : 'Archive role'}
                        aria-label={`Archive ${r.name}`}
                        disabled={pending || r.assigned > 0}
                        onClick={() => setArchiving(r)}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </>
                  ) : null}
                  {!r.system && r.status === 'archived' && manageable(r) ? (
                    <Button
                      variant="soft"
                      size="sm"
                      disabled={pending}
                      onClick={() => changeStatus(r, 'active')}
                      aria-label={`Restore ${r.name}`}
                    >
                      Restore
                    </Button>
                  ) : null}
                  {r.system || !manageable(r) ? (
                    <Button variant="" size="sm" onClick={() => setViewing(r)} aria-label={`View ${r.name}`}>
                      View
                    </Button>
                  ) : null}
                  {r.system && canManage ? (
                    <Button
                      variant="soft"
                      size="sm"
                      onClick={() => openEditor(r, true)}
                      aria-label={`Use as template: ${r.name}`}
                    >
                      Use as template
                    </Button>
                  ) : null}
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card title="Permission matrix" subtitle="What each active role can do">
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Permission matrix">
          <table className="data-table">
            <caption className="sr-only">Permissions granted by each active role</caption>
            <thead>
              <tr>
                <th scope="col">Permission</th>
                {active.map((r) => (
                  <th key={r.id} scope="col">
                    {r.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {catalogue.map((p) => (
                <tr key={p.code}>
                  <th scope="row" className="primary-col" style={{ fontWeight: 600 }}>
                    {p.description}
                    <div className="tiny muted">
                      {titleCase(p.module)} · {p.code}
                      {p.highPrivilege ? ' · high privilege' : ''}
                    </div>
                  </th>
                  {active.map((r) => (
                    <td key={r.id}>
                      {r.permissions.includes(p.code) ? (
                        <span aria-label="Granted" role="img" style={{ color: 'var(--primary)' }}>
                          <Icon name="check" size={15} />
                        </span>
                      ) : (
                        <span aria-label="Not granted" role="img" className="muted">
                          —
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="section-gap" />
      <div className="grid two">
        <Card title="How roles work" subtitle="Enforced on the server and in the database">
          <p className="small">
            People get permissions from their assigned roles, not from screen size. Branch-scoped roles apply
            only to the assigned branch. Built-in roles can’t be changed; use one as a template instead.
          </p>
          <div className="info-box">
            You can only grant permissions you hold for the whole business, and only change roles that don’t
            exceed your own access. Every change is recorded in the audit log with the permissions before and
            after.
          </div>
        </Card>
        <Card title="Mobile-first roles" subtitle="For staff who only take bookings">
          <p className="small">
            Mobile-first mode shows only Quick Booking. It does not grant extra permissions, and
            high-privilege permissions (refunds, exports, user and role administration) can’t be added to it.
          </p>
        </Card>
      </div>

      {draft ? (
        <Modal
          open
          size="wide"
          title={draft.roleId ? 'Edit custom role' : 'Create custom role'}
          subtitle="Business administration · role templates and action permissions"
          onClose={() => !pending && setDraft(null)}
          footer={
            <>
              <Button variant="" onClick={() => setDraft(null)} disabled={pending}>
                Cancel
              </Button>
              <Button
                icon="check"
                type="submit"
                form="role-editor-form"
                disabled={pending || draft.permissions.size === 0 || selectedBlocked.length > 0}
              >
                {pending ? 'Saving…' : draft.roleId ? 'Save role' : 'Create role'}
              </Button>
            </>
          }
        >
          <form
            id="role-editor-form"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {error ? (
              <div className="warning-box" role="alert" style={{ marginBottom: 15 }}>
                {error}
              </div>
            ) : null}
            <div className="form-grid">
              <Field
                name="name"
                label="Role name"
                required
                minLength={3}
                maxLength={60}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              <Field
                name="scope"
                label="Access scope"
                type="select"
                required
                options={[
                  ['branch', SCOPE_LABEL.branch],
                  ['organization', SCOPE_LABEL.organization],
                ]}
                value={draft.scope}
                disabled={draft.assigned > 0}
                hint={draft.assigned > 0 ? 'Locked while people are assigned to this role' : undefined}
                onChange={(e) => setDraft({ ...draft, scope: e.target.value as Draft['scope'] })}
              />
              <Field
                name="viewMode"
                label="Workspace experience"
                type="select"
                required
                options={[
                  ['full', 'Standard operations workspace'],
                  ['mobile', 'Mobile-first quick booking'],
                ]}
                value={draft.viewMode}
                onChange={(e) => setDraft({ ...draft, viewMode: e.target.value as Draft['viewMode'] })}
              />
              <Field
                name="description"
                label="Description"
                maxLength={300}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />
            </div>
            <div className="section-gap" />
            <h3 className="role-subheading">Allowed operations</h3>
            <p className="small muted">
              Select only the permissions this role needs ({draft.permissions.size} selected). Permissions you
              don’t hold can’t be granted.
            </p>
            {selectedBlocked.length ? (
              <div className="warning-box" role="alert">
                Mobile-first roles can’t include high-privilege permissions. Remove them or choose the
                standard workspace.
              </div>
            ) : null}
            {modules.map(([module, perms]) => (
              <fieldset key={module} style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="detail-label" style={{ marginTop: 16 }}>
                  {titleCase(module)}
                </legend>
                <div className="permission-grid" style={{ marginTop: 8 }}>
                  {perms.map((p) => {
                    const checked = draft.permissions.has(p.code);
                    // Keeping an existing grant is allowed; adding one needs the editor to hold it.
                    const locked = !checked && (!mayGrant.has(p.code) || mobileBlocked(p.code));
                    return (
                      <label
                        key={p.code}
                        className="permission-choice"
                        style={locked ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
                      >
                        <input
                          type="checkbox"
                          name="permissions"
                          value={p.code}
                          checked={checked}
                          disabled={locked}
                          onChange={() => toggle(p.code)}
                        />
                        <span>
                          <strong>{p.description}</strong>
                          <small>
                            {p.code}
                            {p.highPrivilege ? ' · High privilege' : ''}
                            {!mayGrant.has(p.code) ? ' · You can’t grant this' : ''}
                          </small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </form>
        </Modal>
      ) : null}

      {viewing ? (
        <Modal
          open
          title={viewing.name}
          subtitle={`${viewing.system ? 'Built-in role (read-only)' : 'Custom role'} · ${SCOPE_LABEL[viewing.scope]}`}
          onClose={() => setViewing(null)}
          footer={
            <Button variant="" onClick={() => setViewing(null)}>
              Close
            </Button>
          }
        >
          <p className="small muted">{viewing.description || 'Configurable staff permissions'}</p>
          <ul className="small" aria-label={`Permissions of ${viewing.name}`}>
            {viewing.permissions.map((code) => (
              <li key={code}>
                {catalogue.find((p) => p.code === code)?.description ?? code}{' '}
                <span className="muted">({code})</span>
              </li>
            ))}
          </ul>
        </Modal>
      ) : null}

      {archiving ? (
        <Modal
          open
          size="narrow"
          title="Archive role?"
          subtitle={archiving.name}
          onClose={() => !pending && setArchiving(null)}
          footer={
            <>
              <Button variant="" onClick={() => setArchiving(null)} disabled={pending}>
                Cancel
              </Button>
              <Button
                variant="danger"
                icon="trash"
                disabled={pending}
                onClick={() => changeStatus(archiving, 'archived')}
              >
                {pending ? 'Archiving…' : 'Archive role'}
              </Button>
            </>
          }
        >
          <p className="small">
            Archived roles can’t be assigned. You can restore it later.
            {archiving.assigned > 0
              ? ` It is assigned to ${archiving.assigned} ${archiving.assigned === 1 ? 'person' : 'people'}, so it can’t be archived until they are reassigned.`
              : ''}
          </p>
        </Modal>
      ) : null}
    </>
  );
}
