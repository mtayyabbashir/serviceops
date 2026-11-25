'use client';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { removeResource, saveResource } from '@/modules/catalog/actions';
import { SERVICE_LIMITS, STANDARD_RESOURCE_TYPES } from '@/modules/catalog/schema';
import { matchesSearch, type CatalogResource } from '@/modules/catalog/service';
import { CatalogToolbar } from './CatalogToolbar';
import type { BranchOption } from './ServicesManager';

interface Draft {
  resourceId: string | null;
  version: number | null;
  branchId: string;
  name: string;
  resourceType: string;
  capacity: string;
  status: CatalogResource['status'];
  notes: string;
}

/** Prototype `resourcesPage()` + the `resources` editor schema, backed by the FEAT-011 RPCs. */
export function ResourcesManager({
  tenant,
  resources,
  branches,
  resourceTypes,
  manageableBranchIds,
  canCreateLabels,
}: {
  tenant: string;
  resources: CatalogResource[];
  branches: BranchOption[];
  resourceTypes: string[];
  /** Branches where the viewer holds resource.manage (empty = read-only). */
  manageableBranchIds: string[];
  /** Organization-wide holders may use new resource types (D11-15). */
  canCreateLabels: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<CatalogResource | null>(null);
  const [error, setError] = useState<string | null>(null);

  const manageable = useMemo(() => new Set(manageableBranchIds), [manageableBranchIds]);
  const canManage = manageable.size > 0;
  const branchName = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);
  const typeOptions = useMemo(
    () =>
      [...new Set([...resourceTypes, ...(canCreateLabels ? STANDARD_RESOURCE_TYPES : [])])].sort((a, b) =>
        a.localeCompare(b, 'en', { sensitivity: 'base' }),
      ),
    [resourceTypes, canCreateLabels],
  );
  const activeBranchIds = branches
    .filter((b) => b.status === 'active' && manageable.has(b.id))
    .map((b) => b.id);
  const filtered = resources.filter((r) =>
    matchesSearch(query, r.name, r.resourceType, branchName.get(r.branchId), r.status),
  );

  function openEditor(r?: CatalogResource) {
    setError(null);
    setDraft({
      resourceId: r?.id ?? null,
      version: r?.version ?? null,
      branchId: r?.branchId ?? activeBranchIds[0] ?? '',
      name: r?.name ?? '',
      resourceType: r?.resourceType ?? (typeOptions.includes('Room') ? 'Room' : (typeOptions[0] ?? '')),
      capacity: String(r?.capacity ?? 1),
      status: r?.status ?? 'active',
      notes: r?.notes ?? '',
    });
  }

  function submit() {
    if (!draft || pending) return;
    setError(null);
    startTransition(async () => {
      const result = await saveResource({ tenant, ...draft });
      if (!result.ok) {
        setError(result.error ?? 'Couldn’t save the resource.');
        return;
      }
      toast(`Bookable resource ${draft.resourceId ? 'updated' : 'created'} successfully`);
      setDraft(null);
      router.refresh();
    });
  }

  function remove(r: CatalogResource) {
    startTransition(async () => {
      const result = await removeResource({ tenant, id: r.id, version: r.version });
      setRemoving(null);
      if (!result.ok) {
        toast(result.error ?? 'Couldn’t remove the resource.', true);
        return;
      }
      toast(
        result.outcome === 'retired'
          ? 'Resource retired instead of deleted to preserve booking history'
          : `${r.name} deleted`,
      );
      router.refresh();
    });
  }

  // New or moved resources go to active branches only; a suspended current branch stays selectable (D11-16).
  const branchOptions = branches
    .filter((b) => manageable.has(b.id) && (b.status === 'active' || b.id === draft?.branchId))
    .map((b) => [b.id, b.status === 'active' ? b.name : `${b.name} (suspended)`] as const);

  return (
    <>
      <PageHead
        title="Rooms & resources"
        subtitle="Manage shared rooms, chairs, equipment and other bookable capacity."
        actions={
          canManage ? (
            <Button icon="plus" onClick={() => openEditor()}>
              Add resource
            </Button>
          ) : null
        }
      />
      <h2 className="sr-only">Resources overview</h2>
      <div className="grid three">
        <Stat label="Bookable resources" value={resources.length} icon="box" detail="All resource types" />
        <Stat
          label="Available now"
          value={resources.filter((r) => r.status === 'active').length}
          icon="check"
          detail="Available for booking"
          theme="blue"
        />
        <Stat
          label="Out of service"
          value={resources.filter((r) => r.status !== 'active').length}
          icon="alert"
          detail="Maintenance and downtime"
          theme="gold"
        />
      </div>
      <div className="section-gap" />
      <div className="card">
        <CatalogToolbar
          placeholder="Search resources..."
          label="Search resources"
          query={query}
          onQuery={setQuery}
          count={filtered.length}
          csv={{
            filename: 'resources.csv',
            header: ['Resource', 'Type', 'Branch', 'Capacity', 'Status', 'Notes'],
            rows: () =>
              filtered.map((r) => [
                r.name,
                r.resourceType,
                branchName.get(r.branchId) ?? '',
                r.capacity,
                r.status,
                r.notes ?? '',
              ]),
          }}
        />
        {resources.length === 0 ? (
          <div className="empty">
            <Icon name="box" size={36} />
            <h3>No resources yet</h3>
            <p>
              {canManage
                ? 'Add the rooms, chairs and equipment your services need, so bookings never clash.'
                : 'No rooms or equipment have been added for your branch yet.'}
            </p>
          </div>
        ) : (
          <DataTable
            caption="Rooms and resources"
            columns={[
              'Resource',
              'Type',
              'Branch',
              'Capacity',
              'Current status',
              ...(canManage ? ['Action'] : []),
            ]}
            rowCount={filtered.length}
            emptyTitle="No matching resources"
          >
            {filtered.map((r) => (
              <tr key={r.id}>
                <td className="primary-col">
                  {r.name}
                  {r.notes ? <div className="tiny muted">{r.notes}</div> : null}
                </td>
                <td>{r.resourceType}</td>
                <td>{branchName.get(r.branchId) ?? '—'}</td>
                <td>{r.capacity}</td>
                <td>
                  <Badge status={r.status} />
                </td>
                {canManage ? (
                  <td>
                    {manageable.has(r.branchId) ? (
                      <div className="table-actions">
                        <Button
                          variant=""
                          size="sm"
                          icon="edit"
                          onClick={() => openEditor(r)}
                          aria-label={`Manage ${r.name}`}
                        >
                          Manage
                        </Button>
                        <button
                          type="button"
                          className="action-btn"
                          title="Delete resource"
                          aria-label={`Delete ${r.name}`}
                          disabled={pending}
                          onClick={() => setRemoving(r)}
                        >
                          <Icon name="trash" size={15} />
                        </button>
                      </div>
                    ) : (
                      <span className="tiny muted">View only</span>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </DataTable>
        )}
      </div>

      {draft ? (
        <Modal
          open
          title={draft.resourceId ? 'Edit Bookable resource' : 'Add Bookable resource'}
          subtitle="Rooms, machines, chairs and equipment"
          onClose={() => !pending && setDraft(null)}
          footer={
            <>
              <Button variant="" onClick={() => setDraft(null)} disabled={pending}>
                Cancel
              </Button>
              <Button icon="check" type="submit" form="resource-editor-form" disabled={pending}>
                {pending ? 'Saving…' : draft.resourceId ? 'Save changes' : 'Create resource'}
              </Button>
            </>
          }
        >
          <form
            id="resource-editor-form"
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
                label="Resource name"
                required
                minLength={2}
                maxLength={SERVICE_LIMITS.resourceNameMax}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              <Field
                name="resourceType"
                label="Resource type"
                type="select"
                required
                options={typeOptions}
                value={draft.resourceType}
                onChange={(e) => setDraft({ ...draft, resourceType: e.target.value })}
              />
              <Field
                name="branchId"
                label="Assigned branch"
                type="select"
                required
                options={branchOptions}
                value={draft.branchId}
                onChange={(e) => setDraft({ ...draft, branchId: e.target.value })}
              />
              <Field
                name="capacity"
                label="Capacity"
                type="number"
                required
                min={1}
                max={SERVICE_LIMITS.capacityMax}
                step={1}
                value={draft.capacity}
                onChange={(e) => setDraft({ ...draft, capacity: e.target.value })}
              />
              <Field
                name="status"
                label="Status"
                type="select"
                required
                options={[
                  ['active', 'Active'],
                  ['maintenance', 'Maintenance'],
                  ['retired', 'Retired'],
                ]}
                value={draft.status}
                onChange={(e) => setDraft({ ...draft, status: e.target.value as Draft['status'] })}
              />
              <Field
                name="notes"
                label="Maintenance notes"
                type="textarea"
                className="full"
                maxLength={SERVICE_LIMITS.notesMax}
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </div>
          </form>
        </Modal>
      ) : null}

      {removing ? (
        <Modal
          open
          size="narrow"
          title="Delete resource?"
          subtitle={removing.name}
          onClose={() => !pending && setRemoving(null)}
          footer={
            <>
              <Button variant="" onClick={() => setRemoving(null)} disabled={pending}>
                Cancel
              </Button>
              <Button variant="danger" icon="trash" disabled={pending} onClick={() => remove(removing)}>
                {pending ? 'Deleting…' : 'Delete resource'}
              </Button>
            </>
          }
        >
          <p className="small">
            The resource is removed. If bookings already refer to it, it is retired instead, so booking
            history stays intact.
          </p>
        </Modal>
      ) : null}
    </>
  );
}
