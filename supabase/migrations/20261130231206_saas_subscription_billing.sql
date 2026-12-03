-- Separate SaaS commercial ledger; existing businesses are unmanaged until explicitly enrolled.
create table public.saas_plans(
 code text primary key check(code in ('starter','growth','enterprise')),
 name text not null check(length(btrim(name)) between 1 and 100),
 monthly_paisa bigint not null check(monthly_paisa between 1 and 1000000000),
 annual_paisa bigint not null check(annual_paisa between 1 and 12000000000),
 branch_limit int not null check(branch_limit between 1 and 1000),
 member_limit int not null check(member_limit between 1 and 10000),
 staff_limit int not null check(staff_limit between 1 and 10000),
 monthly_booking_limit int not null check(monthly_booking_limit between 1 and 1000000),
 features text[] not null default '{}', active boolean not null default false,
 version int not null default 1, updated_at timestamptz not null default now(),
 check(features <@ array['crm','inventory','packages','tasks','reports','messaging','workflows']::text[])
);
create table public.saas_subscriptions(
 tenant_id uuid primary key references public.tenants(id),
 plan_code text not null references public.saas_plans(code), cycle text not null check(cycle in ('monthly','annual')),
 state text not null check(state in ('trial','active','past_due','expired','cancelled')),
 snapshot jsonb not null, period_start timestamptz not null, period_end timestamptz not null,
 grace_until timestamptz not null, billing_suspended boolean not null default false,
 cancel_at_end boolean not null default false,
 requested_plan text references public.saas_plans(code), requested_cycle text check(requested_cycle in ('monthly','annual')),
 version int not null default 1, updated_at timestamptz not null default now(),
 check(period_end>period_start and grace_until>=period_end)
);
create table public.saas_invoices(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.saas_subscriptions(tenant_id),
 plan_code text not null references public.saas_plans(code), cycle text not null check(cycle in ('monthly','annual')),
 snapshot jsonb not null, amount_paisa bigint not null check(amount_paisa>0),
 status text not null default 'open' check(status in ('open','paid','void')),
 issued_at timestamptz not null default now(), due_at timestamptz not null,
 paid_at timestamptz, unique(tenant_id,id)
);
create unique index saas_one_open_invoice on public.saas_invoices(tenant_id) where status='open';
create table public.saas_payments(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null, invoice_id uuid not null unique,
 amount_paisa bigint not null check(amount_paisa>0),
 method text not null check(method in ('bank_transfer','cash','card','jazzcash','easypaisa','other')),
 reference text not null check(length(reference) between 3 and 120),
 recorded_by uuid not null references auth.users(id), recorded_at timestamptz not null default now(),
 foreign key(tenant_id,invoice_id) references public.saas_invoices(tenant_id,id), unique(method,reference)
);
create table public.saas_requests(
 actor_id uuid not null references auth.users(id), request_id uuid not null, payload_hash text not null,
 result uuid not null, primary key(actor_id,request_id)
);
create index saas_due_idx on public.saas_subscriptions(period_end) where state in ('active','trial','past_due');
create index saas_invoices_history on public.saas_invoices(tenant_id,issued_at desc);
do $$ declare t text; begin foreach t in array array['saas_plans','saas_subscriptions','saas_invoices','saas_payments','saas_requests'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 end loop; end $$;
-- Owner-only commercial data remains accessible during billing suspension, without opening the business workspace.
create function private.saas_owner(p_tenant uuid) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and private.session_aal()='aal2' and private.has_verified_factor() and exists(
 select 1 from public.memberships m join public.membership_roles mr on mr.tenant_id=m.tenant_id and mr.membership_id=m.id
 join public.roles r on r.id=mr.role_id and r.status='active' and r.scope='organization' and (r.tenant_id is null or r.tenant_id=m.tenant_id)
 join public.role_permissions rp on rp.role_id=r.id and rp.permission_code='settings.manage'
 join public.tenants t on t.id=m.tenant_id and t.status<>'closed'
 where m.tenant_id=p_tenant and m.user_id=auth.uid() and m.status='active' and mr.branch_id is null);
$$;
revoke all on function private.saas_owner(uuid) from public,anon,authenticated;
grant execute on function private.saas_owner(uuid) to authenticated;
grant select on public.saas_plans,public.saas_subscriptions,public.saas_invoices,public.saas_payments to authenticated;
create policy saas_plan_admin on public.saas_plans for select to authenticated using(private.is_platform_admin());
create policy saas_sub_read on public.saas_subscriptions for select to authenticated using(private.is_platform_admin() or private.saas_owner(tenant_id));
create policy saas_invoice_read on public.saas_invoices for select to authenticated using(private.is_platform_admin() or private.saas_owner(tenant_id));
create policy saas_payment_read on public.saas_payments for select to authenticated using(private.is_platform_admin() or private.saas_owner(tenant_id));
create function private.saas_usage(p_tenant uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('branches',(select count(*) from public.branches where tenant_id=p_tenant and status='active'),
 'members',(select count(*) from public.memberships where tenant_id=p_tenant and status='active'),
 'staff',(select count(*) from public.staff_profiles where tenant_id=p_tenant and status='active'),
 'bookings',(select count(*) from public.appointments where tenant_id=p_tenant and created_at>=date_trunc('month',now() at time zone 'Asia/Karachi') at time zone 'Asia/Karachi'));
$$;
revoke all on function private.saas_usage(uuid) from public,anon,authenticated;
create function private.saas_fits(p_tenant uuid,p_snapshot jsonb) returns boolean language plpgsql stable security definer set search_path='' as $$
declare u jsonb:=private.saas_usage(p_tenant);
begin return (u->>'branches')::int<=(p_snapshot->>'branch_limit')::int and (u->>'members')::int<=(p_snapshot->>'member_limit')::int and (u->>'staff')::int<=(p_snapshot->>'staff_limit')::int and (u->>'bookings')::int<=(p_snapshot->>'monthly_booking_limit')::int; end $$;
revoke all on function private.saas_fits(uuid,jsonb) from public,anon,authenticated;
-- Quotas serialize against subscription changes using the tenant row. Existing data is never deleted.
create function private.saas_quota_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare s public.saas_subscriptions%rowtype; u jsonb; used int; cap int;
begin
 if tg_table_name<>'appointments' then
  if new.status<>'active' then return new; end if;
  if tg_op='UPDATE' and old.status='active' and old.tenant_id=new.tenant_id then return new; end if;
 end if;
 if not exists(select 1 from public.saas_subscriptions where tenant_id=new.tenant_id) then return new; end if;
 perform 1 from public.tenants where id=new.tenant_id for update;
 select * into s from public.saas_subscriptions where tenant_id=new.tenant_id;
 if not found then return new; end if;
 if s.state in ('expired','cancelled') then raise exception 'subscription_unavailable'; end if;
 u:=private.saas_usage(new.tenant_id);
 if tg_table_name='branches' then used:=(u->>'branches')::int;cap:=(s.snapshot->>'branch_limit')::int;
 elsif tg_table_name='memberships' then used:=(u->>'members')::int;cap:=(s.snapshot->>'member_limit')::int;
 elsif tg_table_name='staff_profiles' then used:=(u->>'staff')::int;cap:=(s.snapshot->>'staff_limit')::int;
 else used:=(u->>'bookings')::int;cap:=(s.snapshot->>'monthly_booking_limit')::int; end if;
 if used>=cap then raise exception 'subscription_limit_reached'; end if;
 return new;
end $$;
revoke all on function private.saas_quota_guard() from public,anon,authenticated;
create trigger saas_branch_quota before insert or update of status,tenant_id on public.branches for each row execute function private.saas_quota_guard();
create trigger saas_member_quota before insert or update of status,tenant_id on public.memberships for each row execute function private.saas_quota_guard();
create trigger saas_staff_quota before insert or update of status,tenant_id on public.staff_profiles for each row execute function private.saas_quota_guard();
create trigger saas_booking_quota before insert on public.appointments for each row execute function private.saas_quota_guard();
-- Optional module permissions remain subject to ordinary role checks as well as subscription entitlement.
create function private.saas_permission(p_tenant uuid,p_perm text) returns boolean language sql stable security definer set search_path='' as $$
 select not exists(select 1 from public.saas_subscriptions s where s.tenant_id=p_tenant and
 (case when p_perm='lead.manage' then 'crm' when p_perm='inventory.manage' then 'inventory'
 when p_perm like 'package.%' then 'packages' when p_perm like 'task.%' then 'tasks'
 when p_perm='analytics.view' then 'reports' when p_perm='messaging.manage' then 'messaging'
 when p_perm='workflow.manage' then 'workflows' else null end) is not null
 and not (s.snapshot->'features' ? (case when p_perm='lead.manage' then 'crm' when p_perm='inventory.manage' then 'inventory'
 when p_perm like 'package.%' then 'packages' when p_perm like 'task.%' then 'tasks'
 when p_perm='analytics.view' then 'reports' when p_perm='messaging.manage' then 'messaging'
 when p_perm='workflow.manage' then 'workflows' end)));
$$;
revoke all on function private.saas_permission(uuid,text) from public,anon,authenticated;
-- Guard the legacy platform plan/status editor for billing-managed businesses.
create function private.saas_tenant_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare s public.saas_subscriptions%rowtype;
begin
 select * into s from public.saas_subscriptions where tenant_id=new.id;
 if not found then return new; end if;
 if new.plan<>s.plan_code then raise exception 'use_subscription_billing'; end if;
 if old.status is distinct from new.status and new.status in ('trial','active') and (s.state not in ('trial','active') or s.period_end<=now() or (new.status='trial' and s.state<>'trial') or (new.status='active' and s.state<>'active')) then raise exception 'subscription_not_current'; end if;
 return new;
end $$;
revoke all on function private.saas_tenant_guard() from public,anon,authenticated;
create trigger saas_tenant_status_guard before update of plan,status on public.tenants for each row execute function private.saas_tenant_guard();
create function private.saas_invoice(p_tenant uuid,p_plan text,p_cycle text,p_due timestamptz) returns uuid language plpgsql security definer set search_path='' as $$
declare p public.saas_plans%rowtype; v uuid;
begin
 select * into p from public.saas_plans where code=p_plan and active for share;
 if not found or p_cycle not in ('monthly','annual') then raise exception 'plan_unavailable'; end if;
 if not private.saas_fits(p_tenant,to_jsonb(p)) then raise exception 'usage_exceeds_plan'; end if;
 insert into public.saas_invoices(tenant_id,plan_code,cycle,snapshot,amount_paisa,due_at) values(p_tenant,p.code,p_cycle,to_jsonb(p),case when p_cycle='annual' then p.annual_paisa else p.monthly_paisa end,p_due) returning id into v;
 return v;
end $$;
revoke all on function private.saas_invoice(uuid,text,text,timestamptz) from public,anon,authenticated;
create function public.saas_admin_command(p_request_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); op text:=p_payload->>'op'; t uuid; p public.saas_plans%rowtype; s public.saas_subscriptions%rowtype; i public.saas_invoices%rowtype; prior public.saas_requests%rowtype; v uuid; code text; cyc text; ref text; reason text; term_end timestamptz; start_at timestamptz; tenant_status text;
begin
 if not private.is_platform_admin() then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>5000 then raise exception 'invalid_request'; end if;
 perform pg_advisory_xact_lock(hashtextextended('saas:'||u::text||':'||p_request_id::text,0));
 select * into prior from public.saas_requests where actor_id=u and request_id=p_request_id;
 if found then if prior.payload_hash<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict'; end if; return prior.result; end if;
 if not private.rate_limit_hit('saas.admin:'||u::text,100,3600) then raise exception 'rate_limited'; end if;
 if op='plan_save' then
 code:=p_payload->>'code';
 insert into public.saas_plans(code,name,monthly_paisa,annual_paisa,branch_limit,member_limit,staff_limit,monthly_booking_limit,features,active)
 values(code,btrim(p_payload->>'name'),(p_payload->>'monthlyPaisa')::bigint,(p_payload->>'annualPaisa')::bigint,(p_payload->>'branchLimit')::int,(p_payload->>'memberLimit')::int,(p_payload->>'staffLimit')::int,(p_payload->>'bookingLimit')::int,array(select distinct jsonb_array_elements_text(p_payload->'features')),(p_payload->>'active')::boolean)
 on conflict(code) do update set name=excluded.name,monthly_paisa=excluded.monthly_paisa,annual_paisa=excluded.annual_paisa,branch_limit=excluded.branch_limit,member_limit=excluded.member_limit,staff_limit=excluded.staff_limit,monthly_booking_limit=excluded.monthly_booking_limit,features=excluded.features,active=excluded.active,version=public.saas_plans.version+1,updated_at=now()
 where public.saas_plans.version=(p_payload->>'version')::int;
 if not found then raise exception 'stale_plan'; end if; v:=p_request_id;
 else
 t:=(p_payload->>'tenantId')::uuid;
 select status into tenant_status from public.tenants where id=t for update;
 if not found or tenant_status='closed' then raise exception 'tenant_unavailable'; end if;
 select * into s from public.saas_subscriptions where tenant_id=t for update;
 if op='enroll' then
 if found or tenant_status not in ('trial','active') then raise exception 'already_managed_or_unavailable'; end if;
 code:=p_payload->>'plan';cyc:=p_payload->>'cycle';
 select * into p from public.saas_plans where saas_plans.code=saas_admin_command.code and active for share;
 -- Qualify plan lookup to avoid PL/pgSQL variable ambiguity.
 if p.code is null then raise exception 'plan_unavailable'; end if;
 if not private.saas_fits(t,to_jsonb(p)) then raise exception 'usage_exceeds_plan'; end if;
 if (p_payload->>'trialDays')::int is null or (p_payload->>'trialDays')::int not between 1 and 90 then raise exception 'invalid_trial'; end if;
 term_end:=now()+make_interval(days=>(p_payload->>'trialDays')::int);
 insert into public.saas_subscriptions(tenant_id,plan_code,cycle,state,snapshot,period_start,period_end,grace_until)
 values(t,p.code,cyc,'trial',to_jsonb(p),now(),term_end,term_end+interval '7 days');
 update public.tenants set plan=p.code,status='trial',updated_at=clock_timestamp() where id=t;
 v:=t;
 else
 if not found or s.version is distinct from (p_payload->>'version')::int then raise exception 'stale_subscription'; end if;
 if op='issue' then
 if s.cancel_at_end or s.state='cancelled' then raise exception 'subscription_cancelled'; end if;
 if s.period_end>now() and s.state='active' then raise exception 'wait_until_period_end'; end if;
 v:=private.saas_invoice(t,coalesce(nullif(p_payload->>'plan',''),s.requested_plan,s.plan_code),coalesce(nullif(p_payload->>'cycle',''),s.requested_cycle,s.cycle),greatest(now(),s.period_end));
 elsif op='settle' then
 select * into i from public.saas_invoices where tenant_id=t and id=(p_payload->>'invoiceId')::uuid for update;
 ref:=lower(btrim(p_payload->>'reference'));
 if not found or i.status<>'open' or p_payload->>'confirmed' is distinct from 'true' or ref is null or length(ref) not between 3 and 120 or ref~'[[:cntrl:]]' or i.amount_paisa is distinct from (p_payload->>'amountPaisa')::bigint then raise exception 'verified_payment_required'; end if;
 if s.state='cancelled' or not private.saas_fits(t,i.snapshot) then raise exception 'usage_exceeds_plan_or_cancelled'; end if;
 if s.state='active' and s.period_end>now() then raise exception 'wait_until_period_end'; end if;
 start_at:=now();term_end:=case when i.cycle='annual' then (start_at at time zone 'Asia/Karachi'+interval '1 year') at time zone 'Asia/Karachi' else (start_at at time zone 'Asia/Karachi'+interval '1 month') at time zone 'Asia/Karachi' end;
 insert into public.saas_payments(tenant_id,invoice_id,amount_paisa,method,reference,recorded_by) values(t,i.id,i.amount_paisa,p_payload->>'method',ref,u) returning id into v;
 update public.saas_invoices set status='paid',paid_at=now() where id=i.id;
 update public.saas_subscriptions set state='active',plan_code=i.plan_code,cycle=i.cycle,snapshot=i.snapshot,period_start=start_at,period_end=term_end,grace_until=term_end+interval '7 days',requested_plan=null,requested_cycle=null,billing_suspended=false,cancel_at_end=false,version=version+1,updated_at=now() where tenant_id=t;
 update public.tenants set plan=i.plan_code,status=case when status='suspended' and not s.billing_suspended then 'suspended' else 'active' end,updated_at=clock_timestamp() where id=t;
 elsif op='void' then
 update public.saas_invoices set status='void' where tenant_id=t and id=(p_payload->>'invoiceId')::uuid and status='open' returning id into v;
 if not found then raise exception 'invoice_not_open'; end if;
 elsif op in ('cancel_at_end','resume_renewal') then
 if s.state='cancelled' then raise exception 'subscription_cancelled'; end if;
 update public.saas_subscriptions set cancel_at_end=(op='cancel_at_end'),version=version+1,updated_at=now() where tenant_id=t;
 if op='cancel_at_end' then update public.saas_invoices set status='void' where tenant_id=t and status='open'; end if; v:=t;
 elsif op in ('suspend','reactivate') then
 reason:=btrim(coalesce(p_payload->>'reason','')); if length(reason) not between 5 and 250 then raise exception 'reason_required'; end if;
 if op='reactivate' and (s.state not in ('active','trial') or s.period_end<=now()) then raise exception 'subscription_not_current'; end if;
 update public.saas_subscriptions set billing_suspended=false,version=version+1,updated_at=now() where tenant_id=t;
 update public.tenants set status=case when op='suspend' then 'suspended' when s.state='trial' then 'trial' else 'active' end,updated_at=clock_timestamp() where id=t;
 v:=t;
 else raise exception 'invalid_operation'; end if;
 end if;
 end if;
 insert into public.saas_requests values(u,p_request_id,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v);
 perform private.log_audit_event('platform.billing.changed',t,'saas_billing',v::text,'success',jsonb_build_object('operation',op,'reason',reason),null,'platform_admin',u);
 return v;
end $$;
revoke all on function public.saas_admin_command(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.saas_admin_command(uuid,jsonb) to authenticated;
create function public.saas_owner_view(p_slug text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t uuid; s public.saas_subscriptions%rowtype;
begin
 select id into t from public.tenants where slug=p_slug;
 if not private.saas_owner(t) then raise exception 'forbidden' using errcode='42501'; end if;
 select * into s from public.saas_subscriptions where tenant_id=t;
 return jsonb_build_object('managed',s.tenant_id is not null,'business',(select name from public.tenants where id=t),'subscription',to_jsonb(s),'usage',private.saas_usage(t),
 'plans',(select coalesce(jsonb_agg(to_jsonb(p) order by p.monthly_paisa),'[]') from public.saas_plans p where active),
 'invoices',(select coalesce(jsonb_agg(to_jsonb(i)),'[]') from (select id,plan_code,cycle,amount_paisa,status,issued_at,due_at,paid_at from public.saas_invoices where tenant_id=t order by issued_at desc limit 100) i));
end $$;
revoke all on function public.saas_owner_view(text) from public,anon,authenticated;
grant execute on function public.saas_owner_view(text) to authenticated;
create function public.saas_request_change(p_slug text,p_plan text,p_cycle text,p_version int) returns boolean language plpgsql security definer set search_path='' as $$
declare t uuid;
begin
 select id into t from public.tenants where slug=p_slug for update;
 if not private.saas_owner(t) then raise exception 'forbidden' using errcode='42501'; end if;
 if not private.rate_limit_hit('saas.owner:'||auth.uid()::text,20,3600) then raise exception 'rate_limited'; end if;
 if p_cycle not in ('monthly','annual') or not exists(select 1 from public.saas_plans where code=p_plan and active) or exists(select 1 from public.saas_invoices where tenant_id=t and status='open') then raise exception 'change_unavailable'; end if;
 update public.saas_subscriptions set requested_plan=p_plan,requested_cycle=p_cycle,version=version+1,updated_at=now() where tenant_id=t and version=p_version and state<>'cancelled' and not cancel_at_end;
 if not found then raise exception 'stale_subscription'; end if;
 perform private.log_audit_event('platform.billing.requested',t,'saas_billing',t::text,'success','{}');
 return true;
end $$;
revoke all on function public.saas_request_change(text,text,text,int) from public,anon,authenticated;
grant execute on function public.saas_request_change(text,text,text,int) to authenticated;
create function public.saas_platform_summary() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not private.is_platform_admin() then raise exception 'forbidden' using errcode='42501'; end if;
 return jsonb_build_object('managed',(select count(*) from public.saas_subscriptions),'trials',(select count(*) from public.saas_subscriptions where state='trial'),'past_due',(select count(*) from public.saas_subscriptions where state='past_due'),'mrr_paisa',(select coalesce(sum(case when s.cycle='annual' then (s.snapshot->>'annual_paisa')::numeric/12 else (s.snapshot->>'monthly_paisa')::numeric end),0) from public.saas_subscriptions s join public.tenants t on t.id=s.tenant_id where s.state='active' and s.period_end>now() and t.status='active'),
 'outstanding_paisa',(select coalesce(sum(amount_paisa),0) from public.saas_invoices where status='open'),'collected_paisa',(select coalesce(sum(amount_paisa),0) from public.saas_payments));
end $$;
revoke all on function public.saas_platform_summary() from public,anon,authenticated;
grant execute on function public.saas_platform_summary() to authenticated;
-- Bounded expiry/renewal worker. No charging, no email, no change to unmanaged tenants.
create function public.saas_tick(p_limit int default 25) returns int language plpgsql security definer set search_path='' as $$
declare t record; s public.saas_subscriptions%rowtype; n int:=0;
begin
 for t in select a.id,a.status from public.tenants a join public.saas_subscriptions q on q.tenant_id=a.id where a.status<>'closed' and ((q.state in ('trial','active') and q.period_end<=now()) or (q.state='past_due' and (q.grace_until<=now() or not exists(select 1 from public.saas_invoices i where i.tenant_id=a.id and i.status='open')))) order by q.period_end,a.id limit greatest(1,least(coalesce(p_limit,25),100)) for update of a skip locked loop
 select * into s from public.saas_subscriptions where tenant_id=t.id for update;
 if s.cancel_at_end then
 update public.saas_subscriptions set state='cancelled',billing_suspended=(t.status in ('trial','active')),version=version+1,updated_at=now() where tenant_id=t.id;
 update public.saas_invoices set status='void' where tenant_id=t.id and status='open';
 update public.tenants set status='suspended',updated_at=clock_timestamp() where id=t.id and status in ('trial','active');
 elsif s.grace_until<=now() then
 update public.saas_subscriptions set state='expired',billing_suspended=(t.status in ('trial','active')),version=version+1,updated_at=now() where tenant_id=t.id;
 update public.tenants set status='suspended',updated_at=clock_timestamp() where id=t.id and status in ('trial','active');
 else
 if s.state<>'past_due' then update public.saas_subscriptions set state='past_due',version=version+1,updated_at=now() where tenant_id=t.id; end if;
 if not exists(select 1 from public.saas_invoices where tenant_id=t.id and status='open') then
 begin perform private.saas_invoice(t.id,coalesce(s.requested_plan,s.plan_code),coalesce(s.requested_cycle,s.cycle),s.period_end);
 exception when others then raise warning 'SaaS renewal invoice refused: %',sqlstate; end;
 end if;
 end if;
 n:=n+1;
 end loop;return n;
end $$;
revoke all on function public.saas_tick(int) from public,anon,authenticated;
grant execute on function public.saas_tick(int) to service_role;

CREATE OR REPLACE FUNCTION private.branch_ids_with_permission(perm text)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select b.id
    from public.branches b
   where b.status = 'active'
     and b.tenant_id in (select private.org_tenant_ids_with_permission(perm))
  union
  select b.id
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
    join public.roles r on r.id = mr.role_id and r.status = 'active' and r.scope = 'branch'
                       and (r.tenant_id is null or r.tenant_id = m.tenant_id)
    join public.role_permissions rp on rp.role_id = r.id
    join public.branches b on b.tenant_id = mr.tenant_id and b.id = mr.branch_id and b.status = 'active'
   where m.user_id = auth.uid()
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and rp.permission_code = perm
     and private.mfa_satisfied()
     and private.permission_usable(perm)
     and private.saas_permission(m.tenant_id,perm);
$function$
;
CREATE OR REPLACE FUNCTION private.org_tenant_ids_with_permission(perm text)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select distinct m.tenant_id
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
    join public.roles r on r.id = mr.role_id and r.status = 'active' and r.scope = 'organization'
                       and (r.tenant_id is null or r.tenant_id = m.tenant_id)
    join public.role_permissions rp on rp.role_id = r.id
   where m.user_id = auth.uid()
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and rp.permission_code = perm
     and private.mfa_satisfied()
     and private.permission_usable(perm)
     and private.saas_permission(m.tenant_id,perm);
$function$
;
CREATE OR REPLACE FUNCTION private.tenant_ids_with_permission(perm text)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select distinct m.tenant_id
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
    join public.roles r on r.id = mr.role_id and r.status = 'active' and (r.tenant_id is null or r.tenant_id = m.tenant_id)
    join public.role_permissions rp on rp.role_id = r.id
    left join public.branches b on b.tenant_id = mr.tenant_id and b.id = mr.branch_id
   where m.user_id = auth.uid()
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and rp.permission_code = perm
     and (mr.branch_id is null or b.status = 'active')
     and private.mfa_satisfied()
     and private.permission_usable(perm)
     and private.saas_permission(m.tenant_id,perm);
$function$
;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('serviceops-saas-billing','*/5 * * * *','select public.saas_tick(25)');
