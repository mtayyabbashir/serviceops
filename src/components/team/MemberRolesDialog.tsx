'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/primitives';
import { changeMemberRoles } from '@/modules/team/roles-actions';

/** One role/branch pair the viewer may assign (`assignable_roles`). */
export interface AssignableOption {
  roleId: string;
  roleName: string;
  branchId: string | null;
  branchName: string | null;
}

export interface CurrentRole {
  roleId: string;
  name: string;
  branchId: string | null;
  branch: string | null;
  /** The viewer may remove this assignment (`role_removal_allowed`). */
  manageable: boolean;
  /** False for an archived role or a suspended branch. */
  active: boolean;
}

const keyOf = (roleId: string, branchId: string | null) => `${roleId}:${branchId ?? ''}`;

/**
 * FEAT-005 "Change roles" (USER_MANAGEMENT §3). Offers the assignments the viewer may grant plus the
 * member's current assignments the viewer may remove (including inactive ones). Everything else is
 * kept by the database and shown as locked; roles at branches the viewer can't see are only counted.
 * Only the viewer's choices are sent; the server re-checks everything.
 */
export function MemberRolesDialog({
  tenant,
  membershipId,
  version,
  memberName,
  current,
  hiddenRoles,
  options,
}: {
  tenant: string;
  membershipId: string;
  version: number;
  memberName: string;
  current: CurrentRole[];
  hiddenRoles: number;
  options: AssignableOption[];
}) {
  const router = useRouter();
  const toast = useToast();
  const assignable = new Set(options.map((o) => keyOf(o.roleId, o.branchId)));
  // Current assignments the viewer may remove but no longer grant (archived role, suspended branch).
  const removableOnly = current.filter((r) => r.manageable && !assignable.has(keyOf(r.roleId, r.branchId)));
  const choices: (AssignableOption & { inactive?: boolean })[] = [
    ...options,
    ...removableOnly.map((r) => ({
      roleId: r.roleId,
      roleName: r.name,
      branchId: r.branchId,
      branchName: r.branch,
      inactive: !r.active,
    })),
  ];
  const offered = new Set(choices.map((o) => keyOf(o.roleId, o.branchId)));
  const locked = current.filter((r) => !offered.has(keyOf(r.roleId, r.branchId)));
  const initial = () =>
    new Set(current.map((r) => keyOf(r.roleId, r.branchId)).filter((k) => offered.has(k)));
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(initial);
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  function toggle(key: string) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelected(next);
  }

  function submit() {
    if (pending) return;
    const assignments = choices
      .filter((o) => selected.has(keyOf(o.roleId, o.branchId)))
      .map((o) => ({ roleId: o.roleId, branchId: o.branchId }));
    if (!assignments.length && !locked.length && !hiddenRoles) {
      setError('Choose at least one role.');
      return;
    }
    setError('');
    startTransition(async () => {
      const res = await changeMemberRoles({ tenant, membershipId, expectedVersion: version, assignments });
      if (!res.ok) {
        setError(res.error ?? 'Unable to change roles.');
        return;
      }
      toast(`Roles updated for ${memberName}`);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button
        variant="soft"
        size="xs"
        onClick={() => {
          setSelected(initial());
          setError('');
          setOpen(true);
        }}
      >
        Change roles
      </Button>
      <Modal
        open={open}
        title={`Change roles: ${memberName}`}
        subtitle="New permissions apply on their next request."
        onClose={() => !pending && setOpen(false)}
        footer={
          <>
            <Button variant="" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button icon="check" type="submit" form={`roles-${membershipId}`} disabled={pending}>
              {pending ? 'Saving…' : 'Save roles'}
            </Button>
          </>
        }
      >
        <form
          id={`roles-${membershipId}`}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {error ? (
            <div className="warning-box" role="alert" style={{ marginBottom: 15 }} data-testid="roles-error">
              {error}
            </div>
          ) : null}
          <fieldset>
            <legend className="tiny muted">Only roles whose permissions you hold yourself are listed.</legend>
            {choices.map((o) => {
              const key = keyOf(o.roleId, o.branchId);
              return (
                <label key={key} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0' }}>
                  <input type="checkbox" checked={selected.has(key)} onChange={() => toggle(key)} />
                  <span>
                    {o.roleName}
                    <span className="tiny muted">
                      {' '}
                      · {o.branchName ?? 'All branches'}
                      {o.inactive ? ' (inactive)' : ''}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          {locked.length ? (
            <p className="tiny muted" style={{ marginTop: 10 }}>
              Kept (you can’t change these):{' '}
              {locked.map((r) => `${r.name} · ${r.branch ?? 'All branches'}`).join(', ')}
            </p>
          ) : null}
          {hiddenRoles ? (
            <p className="tiny muted" style={{ marginTop: 10 }}>
              Also kept: {hiddenRoles} {hiddenRoles === 1 ? 'role' : 'roles'} at branches you don’t manage.
            </p>
          ) : null}
        </form>
      </Modal>
    </>
  );
}
