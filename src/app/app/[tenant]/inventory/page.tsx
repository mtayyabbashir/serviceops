import { z } from 'zod';
import { Card, DataTable, PageHead, Stat, Badge } from '@/components/ui/primitives';
import { InventoryCommandForm } from '@/components/inventory/InventoryCommandForm';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const money = (paisa: number) =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' }).format(paisa / 100);

export default async function InventoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ branch?: string; movementPage?: string }>;
}) {
  const { tenant } = await params;
  const query = await searchParams;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/inventory`);
  if (!workspace.permissions.has('inventory.manage'))
    return <PageHead title="No access" subtitle="Inventory & procurement" />;
  const db = await createSupabaseServerClient();
  const id = workspace.tenant.id;
  const scope = await db.rpc('my_branch_scope', { p_tenant_id: id, p_permission: 'inventory.manage' });
  if (scope.error) throw new Error('Unable to load inventory permissions');
  const allowed = scope.data?.[0];
  if (!allowed || (!allowed.organization_wide && !allowed.branch_ids.length))
    return <PageHead title="No access" subtitle="No inventory-managed branches." />;
  let branchQuery = db.from('branches').select('id,name').eq('tenant_id', id).eq('status', 'active');
  if (!allowed.organization_wide) branchQuery = branchQuery.in('id', allowed.branch_ids);
  const { data: branches, error } = await branchQuery.order('name');
  if (error) throw new Error('Unable to load branches');
  const selected = z.uuid().safeParse(query.branch).success
    ? branches?.find((b) => b.id === query.branch)
    : branches?.[0];
  if (!selected)
    return (
      <PageHead title="Inventory & procurement" subtitle="Select an active branch to manage inventory." />
    );
  const branchId = selected.id;
  const page = /^\d{1,5}$/.test(query.movementPage ?? '') ? Math.max(1, Number(query.movementPage)) : 1;
  const [items, suppliers, orders, movements] = await Promise.all([
    db
      .from('inventory_items')
      .select('*', { count: 'exact' })
      .eq('tenant_id', id)
      .eq('branch_id', branchId)
      .order('name'),
    db
      .from('inventory_suppliers')
      .select('*', { count: 'exact' })
      .eq('tenant_id', id)
      .eq('branch_id', branchId)
      .order('name'),
    db
      .from('inventory_orders')
      .select('*', { count: 'exact' })
      .eq('tenant_id', id)
      .eq('branch_id', branchId)
      .order('created_at', { ascending: false })
      .order('id'),
    db
      .from('inventory_movements')
      .select('*', { count: 'exact' })
      .eq('tenant_id', id)
      .eq('branch_id', branchId)
      .order('created_at', { ascending: false })
      .order('id')
      .range((page - 1) * 50, page * 50 - 1),
  ]);
  if (items.error || suppliers.error || orders.error || movements.error)
    throw new Error('Unable to load inventory');
  const stock = items.data ?? [];
  const vendors = suppliers.data ?? [];
  const purchases = orders.data ?? [];
  const history = movements.data ?? [];
  const incomplete =
    items.count !== stock.length || suppliers.count !== vendors.length || orders.count !== purchases.length;
  const active = stock.filter((r) => r.active);
  const itemNames = new Map(stock.map((r) => [r.id, r.name]));
  const supplierNames = new Map(vendors.map((r) => [r.id, r.name]));
  const common = { tenant, branchId };
  return (
    <>
      <PageHead
        title="Inventory & procurement"
        subtitle="Branch stock, suppliers, purchase orders and goods receiving."
      />
      <form method="get" className="toolbar">
        <label>
          Branch{' '}
          <select className="input" name="branch" defaultValue={branchId}>
            {branches?.map((b) => (
              <option value={b.id} key={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn primary" type="submit">
          Select branch
        </button>
      </form>
      {incomplete ? (
        <p role="alert">
          The branch exceeds the current catalogue display limit. Counts below are not complete; use a smaller
          catalogue pending pagination support.
        </p>
      ) : null}
      <div className="grid four">
        <Stat label="Active SKUs" value={active.length} />
        <Stat label="Low stock" value={active.filter((i) => i.on_hand <= i.reorder_level).length} />
        <Stat
          label="Open orders"
          value={purchases.filter((o) => ['draft', 'ordered', 'partial'].includes(o.status)).length}
        />
        <Stat label="Suppliers" value={vendors.filter((v) => v.active).length} />
      </div>
      <div className="section-gap" />
      <Card
        title="Stock catalogue"
        subtitle="Quantities are whole units. Low stock is at or below the reorder level."
      >
        <InventoryCommandForm {...common} op="item" label="Add item">
          <div className="form-grid">
            <label>
              SKU
              <input className="input" name="sku" maxLength={60} required />
            </label>
            <label>
              Item name
              <input className="input" name="name" maxLength={120} required />
            </label>
            <label>
              Unit (e.g. piece, box)
              <input className="input" name="unit" maxLength={30} required />
            </label>
            <label>
              Reorder level
              <input
                className="input"
                name="reorder"
                type="number"
                min="0"
                max="1000000"
                step="1"
                defaultValue="0"
                required
              />
            </label>
          </div>
        </InventoryCommandForm>
        <DataTable
          columns={['SKU', 'Item', 'Unit', 'On hand', 'Reorder level', 'Status', 'Stock movement']}
          rowCount={stock.length}
        >
          {stock.map((i) => (
            <tr key={i.id}>
              <td>{i.sku}</td>
              <td>{i.name}</td>
              <td>{i.unit}</td>
              <td>{i.on_hand}</td>
              <td>{i.reorder_level}</td>
              <td>
                <Badge
                  status={!i.active ? 'inactive' : i.on_hand <= i.reorder_level ? 'low_stock' : 'active'}
                />
              </td>
              <td>
                {i.active ? (
                  <details>
                    <summary>Record movement</summary>
                    <InventoryCommandForm {...common} op="adjust" itemId={i.id} label="Record stock movement">
                      <label>
                        Quantity change
                        <input
                          className="input"
                          name="delta"
                          type="number"
                          step="1"
                          min={-Math.min(i.on_hand, 1000000)}
                          max="1000000"
                          required
                        />
                      </label>
                      <label>
                        Type
                        <select className="input" name="kind">
                          <option value="adjustment">Adjustment</option>
                          <option value="consumption">Consumption (negative)</option>
                        </select>
                      </label>
                      <label>
                        Reason
                        <input className="input" name="reason" minLength={3} maxLength={250} required />
                      </label>
                    </InventoryCommandForm>
                  </details>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card title="Suppliers">
        <InventoryCommandForm {...common} op="supplier" label="Add supplier">
          <div className="form-grid">
            <label>
              Supplier name
              <input className="input" name="name" maxLength={120} required />
            </label>
            <label>
              Contact details
              <input className="input" name="contact" maxLength={250} />
            </label>
          </div>
        </InventoryCommandForm>
        <DataTable columns={['Supplier', 'Contact', 'Status']} rowCount={vendors.length}>
          {vendors.map((v) => (
            <tr key={v.id}>
              <td>{v.name}</td>
              <td>{v.contact || '—'}</td>
              <td>
                <Badge status={v.active ? 'active' : 'inactive'} />
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card
        title="Purchase orders"
        subtitle="Draft, order, receive partially or fully, or cancel an unreceived order."
      >
        {active.length > 0 && vendors.some((v) => v.active) ? (
          <InventoryCommandForm {...common} op="order" label="Create draft purchase order">
            <div className="form-grid">
              <label>
                Item
                <select className="input" name="itemId" required>
                  {active.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.sku} — {i.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Supplier
                <select className="input" name="supplierId" required>
                  {vendors
                    .filter((v) => v.active)
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Quantity
                <input className="input" name="qty" type="number" min="1" max="1000000" step="1" required />
              </label>
              <label>
                Unit cost (PKR)
                <input
                  className="input"
                  name="cost"
                  type="number"
                  min="0"
                  max="10000000"
                  step="0.01"
                  required
                />
              </label>
            </div>
          </InventoryCommandForm>
        ) : (
          <p>Add an active item and supplier before creating an order.</p>
        )}
        <DataTable
          columns={['Order', 'Supplier', 'Item', 'Ordered', 'Received', 'Order value', 'Status', 'Actions']}
          rowCount={purchases.length}
        >
          {purchases.map((o) => (
            <tr key={o.id}>
              <td>{o.id.slice(0, 8)}</td>
              <td>{supplierNames.get(o.supplier_id) ?? o.supplier_id}</td>
              <td>{itemNames.get(o.item_id) ?? o.item_id}</td>
              <td>{o.ordered_qty}</td>
              <td>{o.received_qty}</td>
              <td>{money(o.ordered_qty * o.unit_cost_paisa)}</td>
              <td>
                <Badge status={o.status} />
              </td>
              <td>
                {o.status === 'draft' ? (
                  <InventoryCommandForm {...common} op="submit" orderId={o.id} label="Mark ordered" />
                ) : null}
                {['draft', 'ordered'].includes(o.status) ? (
                  <InventoryCommandForm {...common} op="cancel" orderId={o.id} label="Cancel order" />
                ) : null}
                {['ordered', 'partial'].includes(o.status) ? (
                  <InventoryCommandForm {...common} op="receive" orderId={o.id} label="Receive goods">
                    <label>
                      Receive quantity
                      <input
                        className="input"
                        name="qty"
                        type="number"
                        min="1"
                        max={o.ordered_qty - o.received_qty}
                        step="1"
                        required
                      />
                    </label>
                  </InventoryCommandForm>
                ) : null}
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card title="Stock movement history">
        <DataTable
          columns={['Date (PKT)', 'Item', 'Type', 'Quantity change', 'Reason', 'Order', 'Recorded by']}
          rowCount={history.length}
        >
          {history.map((m) => (
            <tr key={m.id}>
              <td>{new Date(m.created_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}</td>
              <td>{itemNames.get(m.item_id) ?? m.item_id}</td>
              <td>{m.kind}</td>
              <td>
                {m.delta > 0 ? '+' : ''}
                {m.delta}
              </td>
              <td>{m.reason}</td>
              <td>{m.order_id?.slice(0, 8) ?? '—'}</td>
              <td>{m.recorded_by}</td>
            </tr>
          ))}
        </DataTable>
        <p>
          Page {page} · {movements.count ?? 0} movements
        </p>
        {page > 1 ? (
          <a className="btn" href={`?branch=${branchId}&movementPage=${page - 1}`}>
            Previous
          </a>
        ) : null}
        {page * 50 < (movements.count ?? 0) ? (
          <a className="btn" href={`?branch=${branchId}&movementPage=${page + 1}`}>
            Next
          </a>
        ) : null}
      </Card>
    </>
  );
}
