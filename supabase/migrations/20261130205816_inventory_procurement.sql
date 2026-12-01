-- FEAT-019: branch-scoped inventory, suppliers, purchase orders and immutable stock movements.
-- All writes go through one authenticated RPC; row locks serialize stock and order receiving.
create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  sku text not null check (length(sku) between 1 and 60),
  name text not null check (length(name) between 1 and 120),
  unit text not null check (length(unit) between 1 and 30),
  reorder_level integer not null default 0 check (reorder_level >= 0),
  version integer not null default 1,
  on_hand integer not null default 0 check (on_hand >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (tenant_id,branch_id) references public.branches(tenant_id,id),
  unique (tenant_id,branch_id,id),
  unique (tenant_id,branch_id,sku)
);
create table public.inventory_suppliers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  name text not null check (length(name) between 1 and 120),
  contact text not null default '' check (length(contact) <= 250),
  active boolean not null default true,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  foreign key (tenant_id,branch_id) references public.branches(tenant_id,id),
  unique (tenant_id,branch_id,id)
);
create table public.inventory_orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  supplier_id uuid not null,
  item_id uuid not null,
  ordered_qty integer not null check (ordered_qty between 1 and 1000000),
  received_qty integer not null default 0 check (received_qty >= 0 and received_qty <= ordered_qty),
  unit_cost_paisa bigint not null check (unit_cost_paisa between 0 and 1000000000),
  status text not null default 'draft' check (status in ('draft','ordered','partial','received','cancelled')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (tenant_id,branch_id,supplier_id) references public.inventory_suppliers(tenant_id,branch_id,id),
  foreign key (tenant_id,branch_id,item_id) references public.inventory_items(tenant_id,branch_id,id),
  unique (tenant_id,branch_id,id)
);
create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  item_id uuid not null,
  order_id uuid,
  delta integer not null check (delta <> 0),
  kind text not null check (kind in ('receipt','adjustment','consumption')),
  reason text not null check (length(reason) between 3 and 250),
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (tenant_id,branch_id,item_id) references public.inventory_items(tenant_id,branch_id,id),
  foreign key (tenant_id,branch_id,order_id) references public.inventory_orders(tenant_id,branch_id,id)
);
create table public.inventory_requests (
  tenant_id uuid not null,
  branch_id uuid not null,
  request_id uuid not null,
  payload jsonb not null,
  result uuid not null,
  actor_id uuid not null references auth.users(id),
  primary key (tenant_id,branch_id,request_id),
  foreign key (tenant_id,branch_id) references public.branches(tenant_id,id)
);
do $$
declare t text;
begin
  foreach t in array array['inventory_items','inventory_suppliers','inventory_orders','inventory_movements','inventory_requests'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    if t <> 'inventory_requests' then
      execute format('grant select on public.%I to authenticated',t);
      execute format('create policy inventory_read on public.%I for select to authenticated using ((select private.mfa_satisfied()) and private.has_branch_permission(tenant_id,branch_id,''inventory.manage''))',t);
    end if;
  end loop;
end $$;
create index inventory_movements_branch_idx on public.inventory_movements(tenant_id,branch_id,created_at desc);
create index inventory_orders_branch_idx on public.inventory_orders(tenant_id,branch_id,created_at desc);

create function public.inventory_command(p_tenant_id uuid,p_branch_id uuid,p_request_id uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_op text := p_payload->>'op';
  v_id uuid;
  v_item public.inventory_items%rowtype;
  v_order public.inventory_orders%rowtype;
  v_prior public.inventory_requests%rowtype;
  v_qty integer;
  v_delta integer;
  v_reason text;
  v_kind text;
begin
  if v_uid is null or not private.mfa_satisfied() or not private.has_branch_permission(p_tenant_id,p_branch_id,'inventory.manage') then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_request_id is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text)>4000 then
    raise exception 'invalid_inventory_command';
  end if;
  -- Serialize all commands for this branch, including duplicate retries.
  perform 1 from public.branches where tenant_id=p_tenant_id and id=p_branch_id and status='active' for update;
  if not found or not private.has_branch_permission(p_tenant_id,p_branch_id,'inventory.manage') then
    raise exception 'forbidden' using errcode='42501';
  end if;
  select * into v_prior from public.inventory_requests where tenant_id=p_tenant_id and branch_id=p_branch_id and request_id=p_request_id;
  if found then
    if v_prior.payload<>p_payload or v_prior.actor_id<>v_uid then raise exception 'idempotency_conflict'; end if;
    return v_prior.result;
  end if;
  if not private.rate_limit_hit('inventory.command:'||v_uid::text,200,3600) then raise exception 'rate_limited'; end if;
  if v_op='item' then
    insert into public.inventory_items(tenant_id,branch_id,sku,name,unit,reorder_level)
    values(p_tenant_id,p_branch_id,upper(btrim(p_payload->>'sku')),btrim(p_payload->>'name'),btrim(p_payload->>'unit'),(p_payload->>'reorder')::int)
    returning id into v_id;
  elsif v_op='supplier' then
    insert into public.inventory_suppliers(tenant_id,branch_id,name,contact)
    values(p_tenant_id,p_branch_id,btrim(p_payload->>'name'),coalesce(btrim(p_payload->>'contact'),'')) returning id into v_id;
  elsif v_op='edit_item' then
    update public.inventory_items set name=btrim(p_payload->>'name'),
      reorder_level=(p_payload->>'reorder')::int,version=version+1
    where tenant_id=p_tenant_id and branch_id=p_branch_id and id=(p_payload->>'itemId')::uuid
      and version=(p_payload->>'version')::int returning id into v_id;
    if not found then raise exception 'stale_item'; end if;
  elsif v_op='archive_item' then
    if exists(select 1 from public.inventory_orders where tenant_id=p_tenant_id and branch_id=p_branch_id
      and item_id=(p_payload->>'itemId')::uuid and status in ('draft','ordered','partial')) then
      raise exception 'open_orders'; end if;
    update public.inventory_items set active=false,version=version+1
    where tenant_id=p_tenant_id and branch_id=p_branch_id and id=(p_payload->>'itemId')::uuid
      and version=(p_payload->>'version')::int and on_hand=0 and active returning id into v_id;
    if not found then raise exception 'item_not_archivable'; end if;
  elsif v_op='edit_supplier' then
    update public.inventory_suppliers set name=btrim(p_payload->>'name'),
      contact=coalesce(btrim(p_payload->>'contact'),''),version=version+1
    where tenant_id=p_tenant_id and branch_id=p_branch_id and id=(p_payload->>'supplierId')::uuid
      and version=(p_payload->>'version')::int returning id into v_id;
    if not found then raise exception 'stale_supplier'; end if;
  elsif v_op='archive_supplier' then
    if exists(select 1 from public.inventory_orders where tenant_id=p_tenant_id and branch_id=p_branch_id
      and supplier_id=(p_payload->>'supplierId')::uuid and status in ('draft','ordered','partial')) then
      raise exception 'open_orders'; end if;
    update public.inventory_suppliers set active=false,version=version+1
    where tenant_id=p_tenant_id and branch_id=p_branch_id and id=(p_payload->>'supplierId')::uuid
      and version=(p_payload->>'version')::int and active returning id into v_id;
    if not found then raise exception 'supplier_not_archivable'; end if;
  elsif v_op='order' then
    if not exists(select 1 from public.inventory_items where tenant_id=p_tenant_id and branch_id=p_branch_id and id=(p_payload->>'itemId')::uuid and active)
      or not exists(select 1 from public.inventory_suppliers where tenant_id=p_tenant_id and branch_id=p_branch_id and id=(p_payload->>'supplierId')::uuid and active) then raise exception 'invalid_order'; end if;
    insert into public.inventory_orders(tenant_id,branch_id,item_id,supplier_id,ordered_qty,unit_cost_paisa,created_by)
    values(p_tenant_id,p_branch_id,(p_payload->>'itemId')::uuid,(p_payload->>'supplierId')::uuid,(p_payload->>'qty')::int,(p_payload->>'costPaisa')::bigint,v_uid)
    returning id into v_id;
  elsif v_op in ('submit','cancel','receive') then
    select * into v_order from public.inventory_orders where tenant_id=p_tenant_id and branch_id=p_branch_id and id=(p_payload->>'orderId')::uuid for update;
    if not found then raise exception 'invalid_order'; end if;
    v_id:=v_order.id;
    if v_op='submit' then
      if v_order.status<>'draft' then raise exception 'invalid_order_state'; end if;
      update public.inventory_orders set status='ordered' where id=v_id;
    elsif v_op='cancel' then
      if v_order.status not in ('draft','ordered') or v_order.received_qty<>0 then raise exception 'invalid_order_state'; end if;
      update public.inventory_orders set status='cancelled' where id=v_id;
    else
      v_qty:=(p_payload->>'qty')::int;
      if v_order.status not in ('ordered','partial') or v_qty is null or v_qty<=0 or v_qty>v_order.ordered_qty-v_order.received_qty then raise exception 'invalid_receipt'; end if;
      update public.inventory_items set on_hand=on_hand+v_qty where tenant_id=p_tenant_id and branch_id=p_branch_id and id=v_order.item_id and active;
      if not found then raise exception 'inactive_item'; end if;
      insert into public.inventory_movements(tenant_id,branch_id,item_id,order_id,delta,kind,reason,recorded_by)
      values(p_tenant_id,p_branch_id,v_order.item_id,v_id,v_qty,'receipt','Purchase order receipt',v_uid);
      update public.inventory_orders set received_qty=received_qty+v_qty,
        status=case when received_qty+v_qty=ordered_qty then 'received' else 'partial' end where id=v_id;
    end if;
  elsif v_op='adjust' then
    v_delta:=(p_payload->>'delta')::int;
    v_reason:=btrim(p_payload->>'reason');
    v_kind:=p_payload->>'kind';
    if v_delta is null or v_delta=0 or v_delta not between -1000000 and 1000000 or v_reason is null or length(v_reason) not between 3 and 250
      or v_kind is null or v_kind not in ('adjustment','consumption') or (v_kind='consumption' and v_delta>0) then raise exception 'invalid_adjustment'; end if;
    select * into v_item from public.inventory_items where tenant_id=p_tenant_id and branch_id=p_branch_id and id=(p_payload->>'itemId')::uuid and active for update;
    if not found or v_item.on_hand::bigint+v_delta<0 or v_item.on_hand::bigint+v_delta>2147483647 then raise exception 'insufficient_or_invalid_stock'; end if;
    update public.inventory_items set on_hand=on_hand+v_delta where id=v_item.id;
    insert into public.inventory_movements(tenant_id,branch_id,item_id,delta,kind,reason,recorded_by)
    values(p_tenant_id,p_branch_id,v_item.id,v_delta,v_kind,v_reason,v_uid) returning id into v_id;
  else raise exception 'invalid_inventory_command';
  end if;
  insert into public.inventory_requests(tenant_id,branch_id,request_id,payload,result,actor_id)
  values(p_tenant_id,p_branch_id,p_request_id,p_payload,v_id,v_uid);
  perform private.log_audit_event('inventory.changed',p_tenant_id,'inventory',v_id::text,'success',
    jsonb_build_object('branch_id',p_branch_id,'operation',v_op));
  return v_id;
end $$;
revoke all on function public.inventory_command(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.inventory_command(uuid,uuid,uuid,jsonb) to authenticated;
