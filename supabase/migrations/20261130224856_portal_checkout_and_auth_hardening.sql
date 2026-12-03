-- Portal OTPs must not be used to set or recover privileged workforce passwords.
create or replace function public.portal_auth_eligible(p_slug text,p_email text,p_operation text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare t uuid; u uuid; confirmed boolean;
begin
 select tenant_id into t from public.portal_business(p_slug);
 if t is null or p_email is null or p_operation not in ('signup','setup','recovery') then return false; end if;
 select id,email_confirmed_at is not null into u,confirmed from auth.users where lower(email)=lower(p_email) and (banned_until is null or banned_until<=now());
 if u is null then return p_operation='signup' and not exists(select 1 from auth.users where lower(email)=lower(p_email)); end if;
 if exists(select 1 from public.memberships where user_id=u) or exists(select 1 from public.platform_admins where user_id=u and revoked_at is null) or exists(select 1 from auth.mfa_factors where user_id=u and status='verified') then return false; end if;
 if p_operation='signup' then return not confirmed; end if;
 -- setup is called only after the server successfully consumes a signup OTP.
 if p_operation='setup' then return confirmed and not exists(select 1 from public.portal_accounts where user_id=u); end if;
 -- A confirmed but not-yet-linked account can recover after an interrupted password setup.
 return confirmed and (exists(select 1 from public.portal_accounts a join public.customers c on c.tenant_id=a.tenant_id and c.id=a.customer_id and c.status='active' where a.tenant_id=t and a.user_id=u and a.verified_email=lower(p_email) and lower(c.email::text)=a.verified_email) or not exists(select 1 from public.portal_accounts where user_id=u));
end $$;
revoke all on function public.portal_auth_eligible(text,text,text) from public,anon,authenticated;
grant execute on function public.portal_auth_eligible(text,text,text) to service_role;
-- Customer checkout requests are not payment records; only independently reconciled receipts settle money.
create table public.portal_checkout_requests(
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references public.tenants(id), customer_id uuid not null, user_id uuid not null references auth.users(id),
 branch_id uuid not null, kind text not null check(kind in ('invoice','package')),
 target_id uuid not null, target_version int not null, amount_paisa bigint not null check(amount_paisa between 1 and 1000000000),
 method text not null check(method in ('bank_transfer','jazzcash','easypaisa','card','cash','other')),
 customer_reference text not null check(length(customer_reference) between 3 and 120),
 status text not null default 'pending' check(status in ('pending','fulfilled','rejected','cancelled')),
 verified_reference text, result_id uuid, reviewed_by uuid references auth.users(id), reviewed_at timestamptz,
 created_at timestamptz not null default now(), request_id uuid not null,
 foreign key(tenant_id,customer_id) references public.customers(tenant_id,id),
 foreign key(tenant_id,branch_id) references public.branches(tenant_id,id),
 unique(tenant_id,user_id,request_id)
);
create unique index portal_checkout_pending_target on public.portal_checkout_requests(tenant_id,customer_id,kind,target_id) where status='pending';
create unique index portal_checkout_verified_reference on public.portal_checkout_requests(tenant_id,method,verified_reference) where status='fulfilled';
alter table public.portal_checkout_requests enable row level security;
revoke all on public.portal_checkout_requests from public,anon,authenticated;
grant select on public.portal_checkout_requests to authenticated;
-- Customer data is exposed via an explicit owner-filtered RPC; staff table access is branch-scoped.
create policy portal_checkout_staff on public.portal_checkout_requests for select to authenticated using(private.mfa_satisfied() and private.has_branch_permission(tenant_id,branch_id,'payment.record') and (kind='invoice' or private.has_branch_permission(tenant_id,branch_id,'package.sell')));
create function public.portal_checkout_catalog(p_slug text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t uuid; c uuid; plans jsonb:='[]';
begin
 select tenant_id into t from public.portal_business(p_slug);
 select customer_id into c from public.portal_accounts where tenant_id=t and user_id=auth.uid();
 if not private.portal_owns(t,c) then raise exception 'forbidden' using errcode='42501'; end if;
 if to_regclass('public.package_plans') is not null then
 execute 'select coalesce(jsonb_agg(to_jsonb(p)),''[]'') from (select id,name,kind,sessions,validity_days,price_paisa,version from public.package_plans where tenant_id=$1 and active and price_paisa between 1 and 1000000000 order by name,id limit 100) p' into plans using t;
 end if;
 return jsonb_build_object('plans',plans,'requests',(select coalesce(jsonb_agg(to_jsonb(r)), '[]') from (select id,kind,target_id,branch_id,amount_paisa,method,customer_reference,status,created_at from public.portal_checkout_requests where tenant_id=t and customer_id=c and user_id=auth.uid() order by created_at desc limit 100) r));
end $$;
revoke all on function public.portal_checkout_catalog(text) from public,anon,authenticated;
grant execute on function public.portal_checkout_catalog(text) to authenticated;
create function public.portal_checkout_submit(p_slug text,p_request_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare t uuid; c uuid; u uuid:=auth.uid(); k text:=p_payload->>'kind'; target uuid; b uuid; ver int; amt bigint; meth text:=p_payload->>'method'; ref text:=btrim(p_payload->>'reference'); prior public.portal_checkout_requests%rowtype; i public.invoices%rowtype; new_id uuid; plan_active boolean; expected bigint;
begin
 select tenant_id into t from public.portal_business(p_slug);
 select customer_id into c from public.portal_accounts where tenant_id=t and user_id=u;
 if not private.portal_owns(t,c) then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>2000 then raise exception 'invalid_checkout'; end if;
 if k is null or k not in ('invoice','package') or meth is null or meth not in ('bank_transfer','jazzcash','easypaisa','card','cash','other') or ref is null or length(ref) not between 3 and 120 or ref~'[[:cntrl:]]' then raise exception 'invalid_checkout'; end if;
 target:=(p_payload->>'targetId')::uuid; b:=(p_payload->>'branchId')::uuid; expected:=(p_payload->>'amountPaisa')::bigint;
 if target is null or b is null or expected is null or expected<1 then raise exception 'invalid_checkout'; end if;
 perform pg_advisory_xact_lock(hashtextextended('portal-checkout:'||t::text||':'||u::text,0));
 select * into prior from public.portal_checkout_requests where tenant_id=t and user_id=u and request_id=p_request_id;
 if found then
 if (prior.kind,prior.target_id,prior.branch_id,prior.amount_paisa,prior.method,prior.customer_reference) is distinct from (k,target,b,expected,meth,ref) then raise exception 'idempotency_conflict'; end if;
 return prior.id;
 end if;
 if not private.rate_limit_hit('portal.checkout:'||u::text,10,3600) then raise exception 'rate_limited'; end if;
 if not exists(select 1 from public.branches where tenant_id=t and id=b and status='active') then raise exception 'invalid_branch'; end if;
 if k='invoice' then
 select * into i from public.invoices where tenant_id=t and customer_id=c and branch_id=b and id=target and status in ('open','partial') for share;
 if not found or not exists(select 1 from public.appointments where tenant_id=t and id=i.appointment_id and status not in ('cancelled','no_show')) then raise exception 'invoice_unavailable'; end if;
 amt:=i.total_paisa-i.paid_paisa; ver:=i.version;
 else
 if to_regclass('public.package_plans') is null then raise exception 'packages_unavailable'; end if;
 execute 'select price_paisa,version,active from public.package_plans where tenant_id=$1 and id=$2 for share' into amt,ver,plan_active using t,target;
 if plan_active is distinct from true then raise exception 'plan_unavailable'; end if;
 end if;
 if amt is distinct from expected or ver is distinct from (p_payload->>'version')::int or amt<1 or amt>1000000000 then raise exception 'quote_changed'; end if;
 insert into public.portal_checkout_requests(tenant_id,customer_id,user_id,branch_id,kind,target_id,target_version,amount_paisa,method,customer_reference,request_id)
 values(t,c,u,b,k,target,ver,amt,meth,ref,p_request_id) returning id into new_id;
 perform private.log_audit_event('portal.checkout_requested',t,'portal_checkout',new_id::text,'success',jsonb_build_object('kind',k));
 return new_id;
end $$;
revoke all on function public.portal_checkout_submit(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.portal_checkout_submit(text,uuid,jsonb) to authenticated;
create function public.portal_checkout_review(p_tenant_id uuid,p_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.portal_checkout_requests%rowtype; i public.invoices%rowtype; a public.appointments%rowtype; u uuid:=auth.uid(); op text:=p_payload->>'op'; ref text:=btrim(p_payload->>'verifiedReference'); res uuid; pay jsonb; amt bigint; ver int; active boolean;
begin
 select * into r from public.portal_checkout_requests where tenant_id=p_tenant_id and id=p_id for update;
 if not found or u is null or not private.mfa_satisfied() or private.session_aal() is distinct from 'aal2' or not private.has_branch_permission(p_tenant_id,r.branch_id,'payment.record') or (r.kind='package' and not private.has_branch_permission(p_tenant_id,r.branch_id,'package.sell')) then raise exception 'forbidden' using errcode='42501'; end if;
 if r.status='fulfilled' and op='fulfill' and r.verified_reference=ref then return r.result_id; end if;
 if r.status<>'pending' then raise exception 'checkout_closed'; end if;
 if op='reject' then update public.portal_checkout_requests set status='rejected',reviewed_by=u,reviewed_at=now() where id=r.id; res:=r.id;
 elsif op='fulfill' then
 if p_payload->>'confirmed' is distinct from 'true' or ref is null or length(ref) not between 3 and 120 or ref~'[[:cntrl:]]' then raise exception 'verified_payment_required'; end if;
 if r.kind='invoice' then
 -- Match appointment -> invoice lock order used by portal cancellation.
 select * into a from public.appointments where tenant_id=p_tenant_id and id=(select appointment_id from public.invoices where id=r.target_id and tenant_id=p_tenant_id) for update;
 select * into i from public.invoices where tenant_id=p_tenant_id and id=r.target_id and customer_id=r.customer_id and branch_id=r.branch_id for update;
 if a.id is null or a.status in ('cancelled','no_show') or i.id is null or i.status not in ('open','partial') or i.version<>r.target_version or i.total_paisa-i.paid_paisa<>r.amount_paisa then raise exception 'quote_changed'; end if;
 pay:=public.record_appointment_payment(a.id,r.amount_paisa,r.method,r.id,ref);
 res:=(pay->>'payment_id')::uuid;
 else
 if to_regprocedure('public.package_command(uuid,uuid,jsonb)') is null then raise exception 'packages_unavailable'; end if;
 execute 'select price_paisa,version,active from public.package_plans where tenant_id=$1 and id=$2 for share' into amt,ver,active using p_tenant_id,r.target_id;
 if active is distinct from true or amt is distinct from r.amount_paisa or ver is distinct from r.target_version then raise exception 'quote_changed'; end if;
 execute 'select public.package_command($1,$2,$3)' into res using p_tenant_id,r.id,jsonb_build_object('op','sell','branchId',r.branch_id,'customerId',r.customer_id,'planId',r.target_id,'version',ver,'method',r.method,'reference',ref,'confirmed',true);
 end if;
 if res is null then raise exception 'settlement_failed'; end if;
 update public.portal_checkout_requests set status='fulfilled',verified_reference=ref,result_id=res,reviewed_by=u,reviewed_at=now() where id=r.id;
 else raise exception 'invalid_review'; end if;
 perform private.log_audit_event('portal.checkout_reviewed',p_tenant_id,'portal_checkout',r.id::text,'success',jsonb_build_object('operation',op));
 return res;
end $$;
revoke all on function public.portal_checkout_review(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.portal_checkout_review(uuid,uuid,jsonb) to authenticated;
create function public.portal_checkout_cancel(p_slug text,p_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare t uuid; c uuid;
begin
 select tenant_id into t from public.portal_business(p_slug);
 select customer_id into c from public.portal_accounts where tenant_id=t and user_id=auth.uid();
 if not private.portal_owns(t,c) then raise exception 'forbidden' using errcode='42501'; end if;
 update public.portal_checkout_requests set status='cancelled' where tenant_id=t and customer_id=c and user_id=auth.uid() and id=p_id and status='pending';
 return found;
end $$;
revoke all on function public.portal_checkout_cancel(text,uuid) from public,anon,authenticated;
grant execute on function public.portal_checkout_cancel(text,uuid) to authenticated;
