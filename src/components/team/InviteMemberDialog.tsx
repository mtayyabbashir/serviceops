'use client';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Field } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/primitives';
import { inviteMember, type InvitationActionResult } from '@/modules/invitations/actions';

/** One role (and, for branch roles, one branch) the viewer may delegate (`invitable_roles`). */
export interface InvitableOption {
  roleId: string;
  roleName: string;
  scope: 'organization' | 'branch';
  branchId: string | null;
  branchName: string | null;
}

interface Draft {
  email: string;
  firstName: string;
  lastName: string;
  roleId: string;
  branchId: string;
  message: string;
}

const EMPTY: Draft = { email: '', firstName: '', lastName: '', roleId: '', branchId: '', message: '' };

/**
 * Prototype "Invite employee" button + editor modal (staffPage → openEditor('staff')), reduced to what an
 * invitation needs (USER_ONBOARDING §2). Roles and branches offered are exactly those the database would
 * accept; the server still re-checks everything.
 */
export function InviteMemberDialog({
  tenant,
  options,
  validity,
}: {
  tenant: string;
  options: InvitableOption[];
  /** Human text for the configured link lifetime, e.g. "7 days". */
  validity: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [result, setResult] = useState<InvitationActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const roles = useMemo(() => {
    const seen = new Map<string, InvitableOption>();
    for (const o of options) if (!seen.has(o.roleId)) seen.set(o.roleId, o);
    return [...seen.values()];
  }, [options]);
  const role = roles.find((r) => r.roleId === draft.roleId);
  const branches = options.filter((o) => o.roleId === draft.roleId && o.branchId);

  function choose(roleId: string) {
    // A single possible branch is preselected; otherwise the person chooses.
    const choices = options.filter((o) => o.roleId === roleId && o.branchId);
    setDraft({ ...draft, roleId, branchId: choices.length === 1 ? (choices[0]!.branchId ?? '') : '' });
  }

  function submit() {
    if (pending) return;
    setResult(null);
    startTransition(async () => {
      const res = await inviteMember({
        tenant,
        email: draft.email,
        firstName: draft.firstName,
        lastName: draft.lastName,
        roleId: draft.roleId,
        branchId: role?.scope === 'branch' ? draft.branchId || null : null,
        message: draft.message,
      });
      if (!res.ok) {
        setResult(res);
        return;
      }
      toast(`Invitation sent to ${draft.email.trim().toLowerCase()}`);
      setOpen(false);
      setDraft(EMPTY);
      router.refresh();
    });
  }

  const fe = result?.fieldErrors ?? {};
  return (
    <>
      <Button
        icon="userplus"
        onClick={() => {
          setResult(null);
          setOpen(true);
        }}
      >
        Invite employee
      </Button>
      <Modal
        open={open}
        title="Invite team member"
        subtitle={`They’ll get an email with a link to join this business. The link works for ${validity}.`}
        onClose={() => !pending && setOpen(false)}
        footer={
          <>
            <Button variant="" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button icon="check" type="submit" form="invite-form" disabled={pending}>
              {pending ? 'Sending…' : 'Send invitation'}
            </Button>
          </>
        }
      >
        <form
          id="invite-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {result?.error ? (
            <div
              className="warning-box"
              role="alert"
              style={{ marginBottom: 15 }}
              data-testid="invite-form-error"
            >
              {result.error}
            </div>
          ) : null}
          <div className="form-grid">
            <Field
              name="firstName"
              label="First name"
              required
              maxLength={80}
              autoComplete="off"
              value={draft.firstName}
              error={fe.firstName}
              onChange={(e) => setDraft({ ...draft, firstName: e.target.value })}
            />
            <Field
              name="lastName"
              label="Last name"
              required
              maxLength={80}
              autoComplete="off"
              value={draft.lastName}
              error={fe.lastName}
              onChange={(e) => setDraft({ ...draft, lastName: e.target.value })}
            />
            <Field
              name="email"
              label="Email"
              type="email"
              required
              maxLength={254}
              autoComplete="off"
              className="full"
              value={draft.email}
              error={fe.email}
              onChange={(e) => setDraft({ ...draft, email: e.target.value })}
            />
            <Field
              name="roleId"
              label="Role"
              type="select"
              required
              options={[['', 'Choose a role…'], ...roles.map((r) => [r.roleId, r.roleName] as const)]}
              value={draft.roleId}
              error={fe.roleId}
              hint="Only roles whose permissions you hold yourself are listed."
              onChange={(e) => choose(e.target.value)}
            />
            {role?.scope === 'branch' ? (
              <Field
                name="branchId"
                label="Branch"
                type="select"
                required
                options={[
                  ['', 'Choose a branch…'],
                  ...branches.map((b) => [b.branchId as string, b.branchName ?? ''] as const),
                ]}
                value={draft.branchId}
                error={fe.branchId}
                onChange={(e) => setDraft({ ...draft, branchId: e.target.value })}
              />
            ) : (
              <Field name="scopeInfo" label="Branch" value={role ? 'All branches' : '—'} readOnly disabled />
            )}
            <Field
              name="message"
              label="Personal message (optional)"
              type="textarea"
              className="full"
              maxLength={500}
              value={draft.message}
              error={fe.message}
              hint={`${draft.message.length}/500 characters, shown in the email as plain text`}
              onChange={(e) => setDraft({ ...draft, message: e.target.value })}
            />
          </div>
        </form>
      </Modal>
    </>
  );
}
