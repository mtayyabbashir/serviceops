'use client';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { formatMoneyPaisa } from '@/lib/format';
import { removeService, saveService } from '@/modules/catalog/actions';
import { paisaToRupeesInput } from '@/modules/catalog/money';
import { SERVICE_LIMITS, STANDARD_RESOURCE_TYPES } from '@/modules/catalog/schema';
import { matchesSearch, serviceStats, type CatalogService } from '@/modules/catalog/service';
import { CatalogToolbar } from './CatalogToolbar';

export interface BranchOption {
  id: string;
  name: string;
  status: string;
}

interface Draft {
  serviceId: string | null;
  version: number | null;
  name: string;
  category: string;
  description: string;
  durationMinutes: string;
  bufferBeforeMinutes: string;
  bufferAfterMinutes: string;
  price: string;
  deposit: string;
  onlineBookable: boolean;
  status: 'active' | 'archived';
  branchIds: Set<string>;
  /** All required resource types (review m2: kept in full; the select edits the first one). */
  resourceTypes: string[];
}

/** Prototype `servicesPage()` + the `services` editor schema, backed by the FEAT-011 RPCs. */
export function ServicesManager({
  tenant,
  services,
  branches,
  categories,
  resourceTypes,
  manageableBranchIds,
  canCreateLabels,
}: {
  tenant: string;
  services: CatalogService[];
  branches: BranchOption[];
  categories: string[];
  resourceTypes: string[];
  /** Branches where the viewer holds service.manage (empty = read-only). */
  manageableBranchIds: string[];
  /** Organization-wide holders may type new categories / resource types (D11-15). */
  canCreateLabels: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<CatalogService | null>(null);
  const [error, setError] = useState<string | null>(null);

  const manageable = useMemo(() => new Set(manageableBranchIds), [manageableBranchIds]);
  const canManage = manageable.size > 0;
  // D11-3: a service can be changed only when every branch offering it is one the viewer manages.
  const canEdit = (s: CatalogService) => canManage && s.branchIds.every((b) => manageable.has(b));
  const activeManageable = useMemo(
    () => branches.filter((b) => b.status === 'active' && manageable.has(b.id)).map((b) => b.id),
    [branches, manageable],
  );
  const branchName = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);
  const typeOptions = useMemo(
    () =>
      [...new Set([...resourceTypes, ...(canCreateLabels ? STANDARD_RESOURCE_TYPES : [])])].sort((a, b) =>
        a.localeCompare(b, 'en', { sensitivity: 'base' }),
      ),
    [resourceTypes, canCreateLabels],
  );

  const stats = serviceStats(services);
  const filtered = services.filter((s) =>
    matchesSearch(query, s.name, s.category, s.requirements.map((r) => r.resourceType).join(' ')),
  );

  function openEditor(s?: CatalogService) {
    setError(null);
    setDraft({
      serviceId: s?.id ?? null,
      version: s?.version ?? null,
      name: s?.name ?? '',
      category: s?.category ?? '',
      description: s?.description ?? '',
      durationMinutes: String(s?.durationMinutes ?? 30),
      bufferBeforeMinutes: String(s?.bufferBeforeMinutes ?? 0),
      bufferAfterMinutes: String(s?.bufferAfterMinutes ?? 0),
      price: s ? paisaToRupeesInput(s.pricePaisa) : '',
      deposit: paisaToRupeesInput(s?.depositPaisa),
      onlineBookable: s?.onlineBookable ?? true,
      status: s?.status ?? 'active',
      // New services are offered at every branch the viewer manages.
      // New services are offered at every ACTIVE branch the viewer manages (D11-16).
      branchIds: new Set(s?.branchIds ?? activeManageable),
      resourceTypes: s?.requirements.map((r) => r.resourceType) ?? [],
    });
  }

  function toggleBranch(id: string) {
    if (!draft) return;
    const next = new Set(draft.branchIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setDraft({ ...draft, branchIds: next });
  }

  function submit() {
    if (!draft || pending) return;
    setError(null);
    startTransition(async () => {
      const result = await saveService({
        tenant,
        serviceId: draft.serviceId,
        version: draft.version,
        name: draft.name,
        category: draft.category,
        description: draft.description,
        durationMinutes: draft.durationMinutes,
        bufferBeforeMinutes: draft.bufferBeforeMinutes || '0',
        bufferAfterMinutes: draft.bufferAfterMinutes || '0',
        price: draft.price,
        deposit: draft.deposit,
        onlineBookable: draft.onlineBookable,
        status: draft.status,
        branchIds: [...draft.branchIds].sort(),
        resourceTypes: draft.resourceTypes,
      });
      if (!result.ok) {
        setError(result.error ?? 'Couldn’t save the service.');
        return;
      }
      toast(`Service ${draft.serviceId ? 'updated' : 'created'} successfully`);
      setDraft(null);
      router.refresh();
    });
  }

  function remove(s: CatalogService) {
    startTransition(async () => {
      const result = await removeService({ tenant, id: s.id, version: s.version });
      setRemoving(null);
      if (!result.ok) {
        toast(result.error ?? 'Couldn’t remove the service.', true);
        return;
      }
      toast(
        result.outcome === 'archived'
          ? 'Service archived instead of deleted to preserve booking history'
          : `${s.name} deleted`,
      );
      router.refresh();
    });
  }

  const columns = [
    'Service',
    'Category',
    'Duration',
    'Price',
    'Resource needed',
    'Online booking',
    'Status',
    ...(canManage ? ['Actions'] : []),
  ];

  return (
    <>
      <PageHead
        title="Services & pricing"
        subtitle="Define your service catalog, pricing, durations and resource requirements."
        actions={
          canManage ? (
            <Button icon="plus" onClick={() => openEditor()}>
              Add service
            </Button>
          ) : null
        }
      />
      <h2 className="sr-only">Catalogue overview</h2>
      <div className="grid three">
        <Stat label="Active services" value={stats.active} icon="layers" detail="Available for booking" />
        <Stat
          label="Service categories"
          value={stats.categories}
          icon="grid"
          detail="Organized offerings"
          theme="blue"
        />
        <Stat
          label="Average service price"
          value={formatMoneyPaisa(stats.averagePricePaisa)}
          icon="dollar"
          detail="Across the catalog"
          theme="gold"
        />
      </div>
      <div className="section-gap" />
      <div className="card">
        <CatalogToolbar
          placeholder="Search services..."
          label="Search services"
          query={query}
          onQuery={setQuery}
          count={filtered.length}
          csv={{
            filename: 'services.csv',
            header: [
              'Service',
              'Category',
              'Duration (min)',
              'Price (PKR)',
              'Resource needed',
              'Online',
              'Status',
            ],
            rows: () =>
              filtered.map((s) => [
                s.name,
                s.category,
                s.durationMinutes,
                paisaToRupeesInput(s.pricePaisa),
                s.requirements.map((r) => r.resourceType).join(' + ') || 'None',
                s.onlineBookable ? 'Yes' : 'No',
                s.status,
              ]),
          }}
        />
        {services.length === 0 ? (
          <div className="empty">
            <Icon name="layers" size={36} />
            <h3>No services yet</h3>
            <p>
              {canManage
                ? 'Add your first service with its price, duration and the room or equipment it needs.'
                : 'Your business hasn’t added any services yet.'}
            </p>
          </div>
        ) : (
          <DataTable
            caption="Service catalogue"
            columns={columns}
            rowCount={filtered.length}
            emptyTitle="No matching services"
          >
            {filtered.map((s) => (
              <tr key={s.id}>
                <td className="primary-col">
                  {s.name}
                  {s.branchIds.length < branches.length ? (
                    <div className="tiny muted">
                      {s.branchIds.map((b) => branchName.get(b) ?? '—').join(', ')}
                    </div>
                  ) : null}
                </td>
                <td>{s.category}</td>
                <td>
                  {s.durationMinutes} mins
                  {s.bufferBeforeMinutes + s.bufferAfterMinutes > 0 ? (
                    <div className="tiny muted">
                      + {s.bufferBeforeMinutes + s.bufferAfterMinutes} mins buffer
                    </div>
                  ) : null}
                </td>
                <td className="primary-col">
                  {formatMoneyPaisa(s.pricePaisa)}
                  {s.depositPaisa ? (
                    <div className="tiny muted">Deposit {formatMoneyPaisa(s.depositPaisa)}</div>
                  ) : null}
                </td>
                <td>{s.requirements.map((r) => r.resourceType).join(' + ') || 'None'}</td>
                <td>
                  <span className={`badge ${s.onlineBookable ? 'green' : 'slate'}`}>
                    {s.onlineBookable ? 'online' : 'staff only'}
                  </span>
                </td>
                <td>
                  <Badge status={s.status} />
                </td>
                {canManage ? (
                  <td>
                    {canEdit(s) ? (
                      <div className="table-actions">
                        <button
                          type="button"
                          className="action-btn"
                          title="Edit service"
                          aria-label={`Edit ${s.name}`}
                          onClick={() => openEditor(s)}
                        >
                          <Icon name="edit" size={15} />
                        </button>
                        <button
                          type="button"
                          className="action-btn"
                          title="Delete service"
                          aria-label={`Delete ${s.name}`}
                          disabled={pending}
                          onClick={() => setRemoving(s)}
                        >
                          <Icon name="trash" size={15} />
                        </button>
                      </div>
                    ) : (
                      <span className="tiny muted" title="Offered at a branch you don’t manage">
                        View only
                      </span>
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
          size="wide"
          title={draft.serviceId ? 'Edit Service' : 'Add Service'}
          subtitle="Configure price, duration and booking constraints"
          onClose={() => !pending && setDraft(null)}
          footer={
            <>
              <Button variant="" onClick={() => setDraft(null)} disabled={pending}>
                Cancel
              </Button>
              <Button icon="check" type="submit" form="service-editor-form" disabled={pending}>
                {pending ? 'Saving…' : draft.serviceId ? 'Save changes' : 'Create service'}
              </Button>
            </>
          }
        >
          <form
            id="service-editor-form"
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
                label="Service name"
                required
                minLength={2}
                maxLength={SERVICE_LIMITS.nameMax}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              {canCreateLabels ? (
                <>
                  <Field
                    name="category"
                    label="Service category"
                    required
                    minLength={2}
                    maxLength={SERVICE_LIMITS.categoryMax}
                    list="service-category-options"
                    value={draft.category}
                    onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                  />
                  <datalist id="service-category-options">
                    {categories.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </>
              ) : (
                <Field
                  name="category"
                  label="Service category"
                  type="select"
                  required
                  hint="New categories are added by a business administrator"
                  options={[['', 'Choose a category'], ...categories.map((c) => [c, c] as const)]}
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                />
              )}
              <Field
                name="price"
                label="Price (PKR)"
                required
                inputMode="decimal"
                placeholder="e.g. 2500"
                maxLength={20}
                value={draft.price}
                hint="Rupees, up to 2 decimals"
                onChange={(e) => setDraft({ ...draft, price: e.target.value })}
              />
              <Field
                name="deposit"
                label="Deposit (PKR)"
                inputMode="decimal"
                placeholder="Optional"
                maxLength={20}
                value={draft.deposit}
                hint="Collected when booking; leave empty for none"
                onChange={(e) => setDraft({ ...draft, deposit: e.target.value })}
              />
              <Field
                name="durationMinutes"
                label="Duration (minutes)"
                type="number"
                required
                min={SERVICE_LIMITS.durationMin}
                max={SERVICE_LIMITS.durationMax}
                step={SERVICE_LIMITS.step}
                value={draft.durationMinutes}
                onChange={(e) => setDraft({ ...draft, durationMinutes: e.target.value })}
              />
              <Field
                name="resourceType"
                label="Required resource"
                type="select"
                options={[
                  ['', 'None'],
                  ...[...new Set([...typeOptions, ...draft.resourceTypes.slice(0, 1)])].map(
                    (t) => [t, t] as const,
                  ),
                ]}
                value={draft.resourceTypes[0] ?? ''}
                hint={
                  draft.resourceTypes.length > 1
                    ? `Also requires: ${draft.resourceTypes.slice(1).join(', ')} (kept)`
                    : undefined
                }
                onChange={(e) => {
                  const rest = draft.resourceTypes.slice(1).filter((t) => t !== e.target.value);
                  setDraft({ ...draft, resourceTypes: e.target.value ? [e.target.value, ...rest] : rest });
                }}
              />
              <Field
                name="bufferBeforeMinutes"
                label="Preparation buffer (minutes)"
                type="number"
                min={0}
                max={SERVICE_LIMITS.bufferMax}
                step={SERVICE_LIMITS.step}
                value={draft.bufferBeforeMinutes}
                onChange={(e) => setDraft({ ...draft, bufferBeforeMinutes: e.target.value })}
              />
              <Field
                name="bufferAfterMinutes"
                label="Cleanup buffer (minutes)"
                type="number"
                min={0}
                max={SERVICE_LIMITS.bufferMax}
                step={SERVICE_LIMITS.step}
                value={draft.bufferAfterMinutes}
                onChange={(e) => setDraft({ ...draft, bufferAfterMinutes: e.target.value })}
              />
              <Field
                name="status"
                label="Status"
                type="select"
                required
                options={[
                  ['active', 'Active'],
                  ['archived', 'Archived'],
                ]}
                value={draft.status}
                onChange={(e) => setDraft({ ...draft, status: e.target.value as Draft['status'] })}
              />
              <div className="field">
                <label htmlFor="service-online">Online bookable</label>
                <input
                  id="service-online"
                  type="checkbox"
                  name="onlineBookable"
                  checked={draft.onlineBookable}
                  onChange={(e) => setDraft({ ...draft, onlineBookable: e.target.checked })}
                  style={{ width: 18, height: 18, accentColor: '#087f78' }}
                />
              </div>
              <fieldset className="field full" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="detail-label">Offered at branches *</legend>
                <div className="permission-grid" style={{ margin: '8px 0 0' }}>
                  {branches.map((b) => {
                    const checked = draft.branchIds.has(b.id);
                    // A suspended branch can be removed from a service but not added (D11-16).
                    const locked = !manageable.has(b.id) || (b.status !== 'active' && !checked);
                    return (
                      <label
                        key={b.id}
                        className="permission-choice"
                        style={locked ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
                      >
                        <input
                          type="checkbox"
                          name="branchIds"
                          value={b.id}
                          checked={checked}
                          disabled={locked}
                          onChange={() => toggleBranch(b.id)}
                        />
                        <span>
                          <strong>{b.name}</strong>
                          <small>
                            {b.status === 'active' ? 'Active branch' : 'Suspended branch'}
                            {!manageable.has(b.id) ? ' · You don’t manage this branch' : ''}
                          </small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <Field
                name="description"
                label="Description"
                type="textarea"
                className="full"
                maxLength={SERVICE_LIMITS.descriptionMax}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />
            </div>
          </form>
        </Modal>
      ) : null}

      {removing ? (
        <Modal
          open
          size="narrow"
          title="Delete service?"
          subtitle={removing.name}
          onClose={() => !pending && setRemoving(null)}
          footer={
            <>
              <Button variant="" onClick={() => setRemoving(null)} disabled={pending}>
                Cancel
              </Button>
              <Button variant="danger" icon="trash" disabled={pending} onClick={() => remove(removing)}>
                {pending ? 'Deleting…' : 'Delete service'}
              </Button>
            </>
          }
        >
          <p className="small">
            The service is removed from the catalogue. If bookings already refer to it, it is archived
            instead, so booking history and reports stay intact.
          </p>
        </Modal>
      ) : null}
    </>
  );
}
