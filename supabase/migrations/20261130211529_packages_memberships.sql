-- Packages: prepaid fixed-term entitlements. No gateway capture or recurring card billing.
create table public.package_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  name text not null check(length(btrim(name)) between 1 and 120),
  kind text not null check(kind in ('package','membership')),
  service_ids uuid[] not null check(cardinality(service_ids) between 1 and 50),
  sessions integer not null check(sessions between 1 and 10000),
  validity_days integer not null check(validity_days between 1 and 3660),
  price_paisa bigint not null check(price_paisa between 0 and 1000000000),
  active boolean not null default true,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  unique(tenant_id,id)
);
create table public.package_purchases (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  customer_id uuid not null,
  plan_id uuid not null,
  renewed_from uuid,
  plan_name text not null,
  kind text not null check(kind in ('package','membership')),
  service_ids uuid[] not null,
  sessions_total integer not null check(sessions_total>0),
  sessions_remaining integer not null check(sessions_remaining between 0 and sessions_total),
  starts_on date not null,
  expires_on date not null check(expires_on>=starts_on),
  price_paisa bigint not null check(price_paisa>=0),
  method text not null check(method in ('cash','bank_transfer','card','jazzcash','easypaisa','other')),
  reference text not null check(length(reference)<=120),
  status text not null default 'active' check(status in ('active','suspended','cancelled','refunded')),
  sold_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key(tenant_id,branch_id) references public.branches(tenant_id,id),
  foreign key(tenant_id,customer_id) references public.customers(tenant_id,id),
  foreign key(tenant_id,plan_id) references public.package_plans(tenant_id,id),
  unique(tenant_id,branch_id,id),
  foreign key(tenant_id,branch_id,renewed_from) references public.package_purchases(tenant_id,branch_id,id)
);
create unique index package_one_renewal on public.package_purchases(renewed_from) where renewed_from is not null;
create table public.package_uses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  purchase_id uuid not null,
  appointment_id uuid not null,
  status text not null check(status in ('reserved','consumed','released')),
  reserved_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key(tenant_id,branch_id,purchase_id) references public.package_purchases(tenant_id,branch_id,id),
  foreign key(tenant_id,appointment_id) references public.appointments(tenant_id,id)
);
create unique index package_one_live_use on public.package_uses(appointment_id) where status in ('reserved','consumed');
create table public.package_refunds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  purchase_id uuid not null unique,
  amount_paisa bigint not null check(amount_paisa>=0),
  reason text not null check(length(btrim(reason)) between 3 and 250),
  authorized_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key(tenant_id,branch_id,purchase_id) references public.package_purchases(tenant_id,branch_id,id)
);
create table public.package_requests (
  tenant_id uuid not null references public.tenants(id),
  request_id uuid not null,
  actor_id uuid not null references auth.users(id),
  payload jsonb not null,
  result uuid not null,
  primary key(tenant_id,request_id)
);
alter table public.package_plans enable row level security;
revoke all on public.package_plans from public,anon,authenticated;
grant select on public.package_plans to authenticated;
create policy package_plans_read on public.package_plans for select to authenticated
using ((select private.mfa_satisfied()) and
  (private.has_permission(tenant_id,'package.manage') or private.has_permission(tenant_id,'package.sell')));
do $$
declare t text;
begin
  foreach t in array array['package_purchases','package_uses','package_refunds','package_requests'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    if t<>'package_requests' then
      execute format('grant select on public.%I to authenticated',t);
      execute format('create policy package_read on public.%I for select to authenticated using ((select private.mfa_satisfied()) and (tenant_id in (select private.org_tenant_ids_with_permission(''package.manage'')) or private.has_branch_permission(tenant_id,branch_id,''package.sell'')))',t);
    end if;
  end loop;
end $$;
create index package_purchases_customer_idx on public.package_purchases(tenant_id,branch_id,customer_id);
create index package_uses_purchase_idx on public.package_uses(purchase_id);

-- Privileged command: atomic entitlement, money-recording and invoice changes; checks permissions for every operation.
create function public.package_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid:=auth.uid();
  v_op text:=p_payload->>'op';
  v_id uuid;
  v_branch uuid;
  v_customer uuid;
  v_plan public.package_plans%rowtype;
  v_purchase public.package_purchases%rowtype;
  v_appt public.appointments%rowtype;
  v_invoice public.invoices%rowtype;
  v_prior public.package_requests%rowtype;
  v_services uuid[];
  v_start date;
  v_today date:=(now() at time zone 'Asia/Karachi')::date;
  v_method text;
  v_reason text;
  v_renew uuid;
begin
  if v_uid is null or not coalesce(private.mfa_satisfied(),false)
    or not (private.has_permission(p_tenant_id,'package.manage') or private.has_permission(p_tenant_id,'package.sell')) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>6000 then
    raise exception 'invalid_package_command'; end if;
  -- Serialize duplicate requests, not all appointment changes.
  perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text||p_request_id::text,0));
  select * into v_prior from public.package_requests where tenant_id=p_tenant_id and request_id=p_request_id;
  if found then
    if v_prior.actor_id<>v_uid or v_prior.payload<>p_payload then raise exception 'idempotency_conflict'; end if;
    return v_prior.result;
  end if;
  if not private.rate_limit_hit('package.command:'||v_uid::text,150,3600) then raise exception 'rate_limited'; end if;
  if v_op in ('create','edit','archive') then
    if not private.holds_org_permission(p_tenant_id,'package.manage') then raise exception 'forbidden' using errcode='42501'; end if;
    if v_op='archive' then
      update public.package_plans set active=false,version=version+1 where tenant_id=p_tenant_id
        and id=(p_payload->>'planId')::uuid and version=(p_payload->>'version')::int and active returning id into v_id;
      if not found then raise exception 'stale_plan'; end if;
    else
      select array_agg(distinct x::uuid) into v_services from jsonb_array_elements_text(p_payload->'serviceIds') x;
      if v_services is null or cardinality(v_services) not between 1 and 50 or exists(
        select 1 from unnest(v_services) s where not exists(select 1 from public.services where tenant_id=p_tenant_id and id=s and status='active')
      ) then raise exception 'invalid_services'; end if;
      if v_op='create' then
        insert into public.package_plans(tenant_id,name,kind,service_ids,sessions,validity_days,price_paisa)
        values(p_tenant_id,btrim(p_payload->>'name'),p_payload->>'kind',v_services,(p_payload->>'sessions')::int,
          (p_payload->>'days')::int,(p_payload->>'pricePaisa')::bigint) returning id into v_id;
      else
        update public.package_plans set name=btrim(p_payload->>'name'),kind=p_payload->>'kind',service_ids=v_services,
          sessions=(p_payload->>'sessions')::int,validity_days=(p_payload->>'days')::int,price_paisa=(p_payload->>'pricePaisa')::bigint,
          version=version+1 where tenant_id=p_tenant_id and id=(p_payload->>'planId')::uuid
          and version=(p_payload->>'version')::int and active returning id into v_id;
        if not found then raise exception 'stale_plan'; end if;
      end if;
    end if;
  elsif v_op in ('sell','renew') then
    v_branch:=(p_payload->>'branchId')::uuid;
    v_customer:=(p_payload->>'customerId')::uuid;
    if not private.has_branch_permission(p_tenant_id,v_branch,'package.sell') or not private.has_branch_permission(p_tenant_id,v_branch,'payment.record') then raise exception 'forbidden' using errcode='42501'; end if;
    if not exists(select 1 from public.branches where tenant_id=p_tenant_id and id=v_branch and status='active')
      or not exists(select 1 from public.customers where tenant_id=p_tenant_id and id=v_customer and status='active') then raise exception 'invalid_customer_or_branch'; end if;
    select * into v_plan from public.package_plans where tenant_id=p_tenant_id and id=(p_payload->>'planId')::uuid and active for share;
    if not found or v_plan.version is distinct from (p_payload->>'version')::int then raise exception 'stale_plan'; end if;
    v_start:=v_today;
    if v_op='renew' then
      v_renew:=(p_payload->>'purchaseId')::uuid;
      select * into v_purchase from public.package_purchases where tenant_id=p_tenant_id and branch_id=v_branch and id=v_renew for update;
      if not found or v_purchase.customer_id<>v_customer or v_purchase.plan_id<>v_plan.id
        or v_purchase.kind<>'membership' or v_plan.kind<>'membership' or v_purchase.status<>'active' then raise exception 'invalid_renewal'; end if;
      v_start:=greatest(v_today,v_purchase.expires_on+1);
    end if;
    v_method:=p_payload->>'method';
    if v_method is null or v_method not in ('cash','bank_transfer','card','jazzcash','easypaisa','other') or length(coalesce(p_payload->>'reference',''))>120
      or (p_payload->>'confirmed') is distinct from 'true' then raise exception 'payment_confirmation_required'; end if;
    insert into public.package_purchases(tenant_id,branch_id,customer_id,plan_id,renewed_from,plan_name,kind,service_ids,
      sessions_total,sessions_remaining,starts_on,expires_on,price_paisa,method,reference,sold_by)
    values(p_tenant_id,v_branch,v_customer,v_plan.id,v_renew,v_plan.name,v_plan.kind,v_plan.service_ids,
      v_plan.sessions,v_plan.sessions,v_start,v_start+v_plan.validity_days-1,v_plan.price_paisa,v_method,
      btrim(coalesce(p_payload->>'reference','')),v_uid) returning id into v_id;
  elsif v_op='reserve' then
    -- Appointment lock precedes purchase lock, matching completion trigger.
    select * into v_appt from public.appointments where tenant_id=p_tenant_id and id=(p_payload->>'appointmentId')::uuid for update;
    if not found or not private.has_branch_permission(p_tenant_id,v_appt.branch_id,'package.sell')
      or not private.has_branch_permission(p_tenant_id,v_appt.branch_id,'payment.record') then raise exception 'forbidden' using errcode='42501'; end if;
    if v_appt.status not in ('confirmed','checked_in','in_service') then raise exception 'appointment_unavailable'; end if;
    select * into v_purchase from public.package_purchases where tenant_id=p_tenant_id and branch_id=v_appt.branch_id
      and id=(p_payload->>'purchaseId')::uuid for update;
    if not found or v_purchase.customer_id<>v_appt.customer_id or v_purchase.status<>'active' or v_purchase.sessions_remaining<=0
      or not(v_appt.service_id=any(v_purchase.service_ids)) or v_today>v_purchase.expires_on
      or (v_appt.starts_at at time zone 'Asia/Karachi')::date not between v_purchase.starts_on and v_purchase.expires_on then raise exception 'package_not_eligible'; end if;
    select * into v_invoice from public.invoices where tenant_id=p_tenant_id and appointment_id=v_appt.id for update;
    if not found or v_invoice.status<>'open' or v_invoice.paid_paisa<>0 or exists(select 1 from public.payment_records where invoice_id=v_invoice.id)
      then raise exception 'invoice_already_paid_or_reserved'; end if;
    insert into public.package_uses(tenant_id,branch_id,purchase_id,appointment_id,status,reserved_by)
    values(p_tenant_id,v_appt.branch_id,v_purchase.id,v_appt.id,'reserved',v_uid) returning id into v_id;
    update public.package_purchases set sessions_remaining=sessions_remaining-1 where id=v_purchase.id;
    update public.invoices set status='void',version=version+1 where id=v_invoice.id;
  elsif v_op in ('suspend','resume','cancel','refund') then
    select * into v_purchase from public.package_purchases where tenant_id=p_tenant_id and id=(p_payload->>'purchaseId')::uuid for update;
    if not found or not private.holds_org_permission(p_tenant_id,'package.manage') then raise exception 'forbidden' using errcode='42501'; end if;
    v_id:=v_purchase.id;
    if exists(select 1 from public.package_uses where purchase_id=v_id and status='reserved') then raise exception 'reserved_sessions_exist'; end if;
    if v_op='suspend' and v_purchase.status='active' then update public.package_purchases set status='suspended' where id=v_id;
    elsif v_op='resume' and v_purchase.status='suspended' and v_purchase.expires_on>=v_today then update public.package_purchases set status='active' where id=v_id;
    elsif v_op='cancel' and v_purchase.status in ('active','suspended') then update public.package_purchases set status='cancelled' where id=v_id;
    elsif v_op='refund' and v_purchase.status in ('active','suspended','cancelled') then
      if private.session_aal() is distinct from 'aal2' or not private.has_branch_permission(p_tenant_id,v_purchase.branch_id,'payment.refund')
        then raise exception 'forbidden' using errcode='42501'; end if;
      v_reason:=btrim(p_payload->>'reason');
      if v_purchase.sessions_remaining<>v_purchase.sessions_total or v_reason is null or length(v_reason) not between 3 and 250
        or (p_payload->>'confirmed') is distinct from 'true' then raise exception 'unused_package_refund_only'; end if;
      insert into public.package_refunds(tenant_id,branch_id,purchase_id,amount_paisa,reason,authorized_by)
      values(p_tenant_id,v_purchase.branch_id,v_id,v_purchase.price_paisa,v_reason,v_uid);
      update public.package_purchases set status='refunded' where id=v_id;
    else raise exception 'invalid_package_transition'; end if;
  else raise exception 'invalid_package_command'; end if;
  insert into public.package_requests(tenant_id,request_id,actor_id,payload,result) values(p_tenant_id,p_request_id,v_uid,p_payload,v_id);
  perform private.log_audit_event('package.changed',p_tenant_id,'package',v_id::text,'success',jsonb_build_object('operation',v_op));
  return v_id;
end $$;
revoke all on function public.package_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.package_command(uuid,uuid,jsonb) to authenticated;

-- Completion consumes the reserved session exactly once; cancellation/no-show releases it.
-- Guard changes to appointment identity/date while reserved to avoid applying the wrong entitlement.
create function private.package_on_appointment_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_use public.package_uses%rowtype;
begin
  select * into v_use from public.package_uses where appointment_id=old.id and status='reserved' for update;
  if not found then return new; end if;
  if (new.tenant_id,new.branch_id,new.customer_id,new.service_id,new.starts_at) is distinct from
     (old.tenant_id,old.branch_id,old.customer_id,old.service_id,old.starts_at) then raise exception 'package_reserved_appointment_cannot_change'; end if;
  if new.status='completed' and old.status<>'completed' then
    update public.package_uses set status='consumed',finished_at=now() where id=v_use.id;
    perform private.log_audit_event('package.changed',new.tenant_id,'package',v_use.purchase_id::text,'success',jsonb_build_object('operation','consume','appointment_id',new.id));
  elsif new.status in ('cancelled','no_show') and new.status<>old.status then
    update public.package_purchases set sessions_remaining=sessions_remaining+1 where id=v_use.purchase_id;
    update public.package_uses set status='released',finished_at=now() where id=v_use.id;
    update public.invoices set status='open',version=version+1 where appointment_id=new.id and tenant_id=new.tenant_id and status='void' and paid_paisa=0;
    perform private.log_audit_event('package.changed',new.tenant_id,'package',v_use.purchase_id::text,'success',jsonb_build_object('operation','release','appointment_id',new.id));
  end if;
  return new;
end $$;
revoke all on function private.package_on_appointment_change() from public,anon,authenticated;
create trigger package_appointment_changed after update on public.appointments for each row execute function private.package_on_appointment_change();

-- Revenue is manual package collections, not accounting recognition; refunds recorded separately.
create function public.package_summary(p_tenant_id uuid)
returns table(gross_paisa bigint,refunded_paisa bigint,purchases bigint,active_purchases bigint,used_sessions bigint)
language sql stable security invoker set search_path = '' as $$
  select
    coalesce((select sum(price_paisa)::bigint from public.package_purchases where tenant_id=p_tenant_id),0),
    coalesce((select sum(amount_paisa)::bigint from public.package_refunds where tenant_id=p_tenant_id),0),
    (select count(*) from public.package_purchases where tenant_id=p_tenant_id),
    (select count(*) from public.package_purchases where tenant_id=p_tenant_id and status='active' and starts_on<=(now() at time zone 'Asia/Karachi')::date and expires_on>=(now() at time zone 'Asia/Karachi')::date),
    (select count(*) from public.package_uses where tenant_id=p_tenant_id and status='consumed');
$$;
revoke all on function public.package_summary(uuid) from public,anon,authenticated;
grant execute on function public.package_summary(uuid) to authenticated;
