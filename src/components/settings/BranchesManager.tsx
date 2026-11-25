'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, EmptyState, PageHead } from '@/components/ui/primitives';
import { saveBranch } from '@/modules/settings/actions';
import type { BranchRow } from '@/modules/settings/repository';

interface Draft {
  branchId: string | null;
  version: number | null;
  name: string;
  city: string;
  address: string;
  phone: string;
  opensAt: string;
  closesAt: string;
  status: 'active' | 'suspended';
  originalStatus: 'active' | 'suspended';
}

/** Prototype `branchesPage()` + the `branches` editor schema, backed by `public.save_branch`. */
export function BranchesManager({
  tenant,
  branches,
  canManage,
  readOnlyReason,
  defaults,
}: {
  tenant: string;
  branches: BranchRow[];
  canManage: boolean;
  /** Why someone who sees the page cannot change branches (shown in place of the actions). */
  readOnlyReason?: string;
  /** Business default hours (settings) for new branches. */
  defaults: { opensAt: string; closesAt: string };
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  function open(branch?: BranchRow) {
    setErrors({});
    setFormError(null);
    setDraft({
      branchId: branch?.id ?? null,
      version: branch?.version ?? null,
      name: branch?.name ?? '',
      city: branch?.city ?? 'Lahore',
      address: branch?.address ?? '',
      phone: branch?.phone ?? '',
      opensAt: branch?.opensAt ?? defaults.opensAt,
      closesAt: branch?.closesAt ?? defaults.closesAt,
      status: branch?.status ?? 'active',
      originalStatus: branch?.status ?? 'active',
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || pending) return;
    setErrors({});
    setFormError(null);
    const { branchId, version, originalStatus, ...branch } = draft;
    startTransition(async () => {
      const result = await saveBranch({ tenant, branchId, version, branch });
      if (!result.ok) {
        const fieldErrors: Record<string, string> = {};
        for (const [k, v] of Object.entries(result.fieldErrors ?? {}))
          fieldErrors[k.replace(/^branch\./, '')] = v;
        setErrors(fieldErrors);
        setFormError(
          Object.keys(fieldErrors).length
            ? 'Check the highlighted fields.'
            : (result.error ?? 'Couldn’t save the branch.'),
        );
        return;
      }
      toast(
        !branchId
          ? `${branch.name.trim()} added`
          : branch.status !== originalStatus
            ? `${branch.name.trim()} ${branch.status === 'suspended' ? 'suspended' : 'reactivated'}`
            : 'Branch saved',
      );
      setDraft(null);
      router.refresh();
    });
  }

  const set = (patch: Partial<Draft>) => draft && setDraft({ ...draft, ...patch });

  return (
    <>
      <PageHead
        title="Business branches"
        subtitle="Manage service locations, hours, staff and branch-level operations."
        actions={
          canManage ? (
            <Button icon="plus" onClick={() => open()}>
              Add branch
            </Button>
          ) : null
        }
      />
      {!canManage ? (
        <div className="info-box" style={{ marginBottom: 16 }}>
          {readOnlyReason ??
            'You can view the branches your role covers. Only business administrators add or change branches.'}
        </div>
      ) : null}
      {branches.length === 0 ? (
        <section className="card">
          <EmptyState title="No branches to show" description="Your role doesn’t cover any active branch." />
        </section>
      ) : (
        <>
          <h2 className="sr-only">Branch directory</h2>
          <ul
            className="grid three"
            aria-label="Branches"
            style={{ listStyle: 'none', margin: 0, padding: 0 }}
          >
            {branches.map((b) => (
              <li key={b.id} className="card card-pad">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 14,
                  }}
                >
                  <span className="stat-icon">
                    <Icon name="building" size={18} />
                  </span>
                  <Badge status={b.status} />
                </div>
                <h3 style={{ margin: 0, fontSize: 16 }}>{b.name}</h3>
                <p className="small muted" style={{ margin: '6px 0 13px' }}>
                  {b.address || b.city}
                </p>
                <div className="kpi-line">
                  <span>Team members</span>
                  <strong>{b.members}</strong>
                </div>
                <div className="kpi-line">
                  <span>Opening hours</span>
                  <strong>
                    {b.opensAt} – {b.closesAt}
                  </strong>
                </div>
                {b.phone ? (
                  <div className="kpi-line">
                    <span>Phone</span>
                    <strong>{b.phone}</strong>
                  </div>
                ) : null}
                {canManage ? (
                  <div style={{ marginTop: 17, display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() => open(b)}
                      aria-label={`Edit branch ${b.name}`}
                    >
                      <Icon name="edit" size={14} /> Edit branch
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}

      <Modal
        open={draft !== null}
        title={draft?.branchId ? 'Edit branch' : 'Add branch'}
        subtitle="Create and edit service locations"
        onClose={() => setDraft(null)}
        footer={
          <>
            <Button variant="" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button icon="check" type="submit" form="branch-form" disabled={pending}>
              {pending ? 'Saving…' : draft?.branchId ? 'Save branch' : 'Add branch'}
            </Button>
          </>
        }
      >
        {draft ? (
          <form id="branch-form" onSubmit={submit} noValidate>
            {formError ? (
              <div className="alert-strip" role="alert">
                <Icon name="alert" size={17} />
                <span>{formError}</span>
              </div>
            ) : null}
            <div className="form-grid">
              <Field
                name="name"
                label="Branch name"
                required
                maxLength={120}
                value={draft.name}
                onChange={(e) => set({ name: e.target.value })}
                error={errors.name}
              />
              <Field
                name="city"
                label="City"
                required
                maxLength={80}
                value={draft.city}
                onChange={(e) => set({ city: e.target.value })}
                error={errors.city}
              />
              <Field
                name="address"
                label="Address"
                maxLength={300}
                value={draft.address}
                onChange={(e) => set({ address: e.target.value })}
                error={errors.address}
              />
              <Field
                name="phone"
                label="Branch phone"
                type="tel"
                maxLength={20}
                value={draft.phone}
                onChange={(e) => set({ phone: e.target.value })}
                error={errors.phone}
              />
              <Field
                name="open"
                label="Opening time"
                type="time"
                required
                value={draft.opensAt}
                onChange={(e) => set({ opensAt: e.target.value })}
                error={errors.opensAt}
              />
              <Field
                name="close"
                label="Closing time"
                type="time"
                required
                value={draft.closesAt}
                onChange={(e) => set({ closesAt: e.target.value })}
                error={errors.closesAt}
              />
              {draft.branchId ? (
                <Field
                  name="status"
                  label="Status"
                  type="select"
                  required
                  options={[
                    ['active', 'active'],
                    ['suspended', 'suspended'],
                  ]}
                  value={draft.status}
                  onChange={(e) => set({ status: e.target.value as Draft['status'] })}
                  error={errors.status}
                />
              ) : null}
            </div>
            {draft.branchId && draft.status === 'suspended' && draft.originalStatus === 'active' ? (
              <>
                <div className="section-gap" />
                <div className="warning-box">
                  Suspending a branch stops new work there: people whose roles are assigned only to this
                  branch lose access to it until it is reactivated. Its records are kept.
                </div>
              </>
            ) : null}
          </form>
        ) : null}
      </Modal>
    </>
  );
}
