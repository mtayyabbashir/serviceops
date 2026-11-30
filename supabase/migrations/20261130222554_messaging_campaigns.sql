-- Email campaigns: explicit address-bound opt-in, immutable audience and content snapshots.
create table public.campaign_templates(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
 name text not null check(length(btrim(name)) between 1 and 100),
 subject text not null check(length(btrim(subject)) between 1 and 120 and subject !~ '[[:cntrl:]]'),
 body text not null check(length(btrim(body)) between 1 and 1800),
 active boolean not null default true, version int not null default 1, created_at timestamptz not null default now(),
 unique(tenant_id,id)
);
create table public.campaign_consents(
 tenant_id uuid not null, customer_id uuid not null, email text not null,
 opted_in boolean not null, source text not null check(source in ('written','online','verbal','withdrawal')),
 recorded_by uuid references auth.users(id), updated_at timestamptz not null default now(),
 primary key(tenant_id,customer_id), foreign key(tenant_id,customer_id) references public.customers(tenant_id,id)
);
create table public.campaigns(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
 name text not null check(length(btrim(name)) between 1 and 100),
 template_id uuid not null, segment text not null check(segment in ('all','standard','returning','vip','lapsed')),
 branch_id uuid, status text not null default 'draft' check(status in ('draft','scheduled','dispatching','dispatched','cancelled')),
 scheduled_at timestamptz, subject text, body text, business_name text,
 created_by uuid not null references auth.users(id), version int not null default 1, created_at timestamptz not null default now(),
 foreign key(tenant_id,template_id) references public.campaign_templates(tenant_id,id),
 foreign key(tenant_id,branch_id) references public.branches(tenant_id,id), unique(tenant_id,id)
);
create table public.campaign_recipients(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null, campaign_id uuid not null, customer_id uuid not null,
 email text not null, unsubscribe_token uuid not null default gen_random_uuid() unique,
 message_id uuid references public.email_messages(id) on delete set null,
 status text not null default 'pending' check(status in ('pending','queued','skipped','cancelled')),
 created_at timestamptz not null default now(), unique(campaign_id,email),
 foreign key(tenant_id,campaign_id) references public.campaigns(tenant_id,id),
 foreign key(tenant_id,customer_id) references public.customers(tenant_id,id)
);
create table public.campaign_requests(
 tenant_id uuid not null references public.tenants(id), request_id uuid not null, actor_id uuid not null references auth.users(id),
 payload_hash text not null, result uuid not null, primary key(tenant_id,request_id)
);
do $$ declare t text; begin
 foreach t in array array['campaign_templates','campaign_consents','campaigns','campaign_recipients','campaign_requests'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  if t in ('campaign_templates','campaign_consents','campaigns') then
   execute format('grant select on public.%I to authenticated',t);
   execute format('create policy campaign_read on public.%I for select to authenticated using ((select private.mfa_satisfied()) and private.has_permission(tenant_id,''messaging.manage''))',t);
  end if;
 end loop;
end $$;
create index campaign_due_idx on public.campaigns(scheduled_at) where status in ('scheduled','dispatching');
create index campaign_pending_idx on public.campaign_recipients(campaign_id,id) where status='pending';
-- Recipient snapshot is private: only aggregates exposed to business users.
create function private.campaign_audience(p_tenant uuid,p_segment text,p_branch uuid)
returns table(customer_id uuid,email text) language sql stable security definer set search_path='' as $$
 select distinct on (lower(c.email::text)) c.id,lower(c.email::text)
 from public.customers c join public.campaign_consents o on o.tenant_id=c.tenant_id and o.customer_id=c.id and o.opted_in and o.email=lower(c.email::text)
 where c.tenant_id=p_tenant and c.status='active' and c.marketing_opt_in and c.email is not null
 and (p_segment='all' or c.segment=p_segment) and (p_branch is null or c.preferred_branch_id=p_branch)
 and not exists(select 1 from public.campaign_consents revoked where revoked.tenant_id=c.tenant_id and revoked.email=lower(c.email::text) and not revoked.opted_in)
 and not exists(select 1 from public.email_suppressions es where es.email=c.email and es.lifted_at is null)
 order by lower(c.email::text),c.id;
$$;
revoke all on function private.campaign_audience(uuid,text,uuid) from public,anon,authenticated;
create function public.campaign_preview(p_tenant_id uuid,p_segment text,p_branch_id uuid default null)
returns bigint language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.mfa_satisfied() or not private.has_permission(p_tenant_id,'messaging.manage') then raise exception 'forbidden' using errcode='42501'; end if;
 if p_segment not in ('all','standard','returning','vip','lapsed') or (p_branch_id is not null and not exists(select 1 from public.branches where tenant_id=p_tenant_id and id=p_branch_id and status='active')) then raise exception 'invalid_audience'; end if;
 return (select count(*) from private.campaign_audience(p_tenant_id,p_segment,p_branch_id));
end $$;
revoke all on function public.campaign_preview(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.campaign_preview(uuid,text,uuid) to authenticated;
create function public.campaign_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); op text:=p_payload->>'op'; v_id uuid; c public.campaigns%rowtype; tm public.campaign_templates%rowtype; cust public.customers%rowtype; prior public.campaign_requests%rowtype; b uuid; seg text; opt boolean; n bigint; dt timestamptz;
begin
 if u is null or not private.mfa_satisfied() or private.session_aal() is distinct from 'aal2' or not private.has_permission(p_tenant_id,'messaging.manage') then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>8000 then raise exception 'invalid_campaign'; end if;
 perform pg_advisory_xact_lock(hashtextextended('campaign:'||p_tenant_id::text,0));
 select * into prior from public.campaign_requests where tenant_id=p_tenant_id and request_id=p_request_id;
 if found then
  if prior.actor_id<>u or prior.payload_hash<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict'; end if;
  return prior.result;
 end if;
 if not private.rate_limit_hit('campaign.command:'||u::text,100,3600) then raise exception 'rate_limited'; end if;
 if op='consent' then
  if not private.has_permission(p_tenant_id,'customer.update') then raise exception 'forbidden' using errcode='42501'; end if;
  select * into cust from public.customers where tenant_id=p_tenant_id and id=(p_payload->>'customerId')::uuid and status='active' for update;
  opt:=(p_payload->>'optedIn')::boolean;
  if not found or cust.email is null or opt is null or (opt and (not cust.marketing_opt_in or p_payload->>'confirmed' is distinct from 'true' or coalesce(p_payload->>'source','') not in ('written','online','verbal'))) then raise exception 'consent_required'; end if;
  insert into public.campaign_consents(tenant_id,customer_id,email,opted_in,source,recorded_by) values(p_tenant_id,cust.id,lower(cust.email::text),opt,case when opt then p_payload->>'source' else 'withdrawal' end,u)
   on conflict(tenant_id,customer_id) do update set email=excluded.email,opted_in=excluded.opted_in,source=excluded.source,recorded_by=u,updated_at=now();
  v_id:=cust.id;
 elsif op='template_create' then
  insert into public.campaign_templates(tenant_id,name,subject,body) values(p_tenant_id,btrim(p_payload->>'name'),btrim(p_payload->>'subject'),btrim(p_payload->>'body')) returning id into v_id;
 elsif op in ('template_edit','template_archive') then
  update public.campaign_templates set name=case when op='template_edit' then btrim(p_payload->>'name') else name end,subject=case when op='template_edit' then btrim(p_payload->>'subject') else subject end,body=case when op='template_edit' then btrim(p_payload->>'body') else body end,active=op<>'template_archive',version=version+1 where tenant_id=p_tenant_id and id=(p_payload->>'templateId')::uuid and active and version=(p_payload->>'version')::int returning id into v_id;
  if not found then raise exception 'stale_template'; end if;
 elsif op in ('create','edit') then
  b:=nullif(p_payload->>'branchId','')::uuid; seg:=p_payload->>'segment';
  if seg is null or seg not in ('all','standard','returning','vip','lapsed') or (b is not null and not exists(select 1 from public.branches where tenant_id=p_tenant_id and id=b and status='active')) then raise exception 'invalid_audience'; end if;
  select * into tm from public.campaign_templates where tenant_id=p_tenant_id and id=(p_payload->>'templateId')::uuid and active;
  if not found then raise exception 'invalid_template'; end if;
  if op='create' then
   insert into public.campaigns(tenant_id,name,template_id,segment,branch_id,created_by) values(p_tenant_id,btrim(p_payload->>'name'),tm.id,seg,b,u) returning id into v_id;
  else
   update public.campaigns set name=btrim(p_payload->>'name'),template_id=tm.id,segment=seg,branch_id=b,version=version+1 where tenant_id=p_tenant_id and id=(p_payload->>'campaignId')::uuid and status='draft' and version=(p_payload->>'version')::int returning id into v_id;
   if not found then raise exception 'stale_campaign'; end if;
  end if;
 elsif op in ('schedule','cancel') then
  select * into c from public.campaigns where tenant_id=p_tenant_id and id=(p_payload->>'campaignId')::uuid for update;
  if not found or c.version is distinct from (p_payload->>'version')::int then raise exception 'stale_campaign'; end if;
  v_id:=c.id;
  if op='schedule' then
   dt:=(p_payload->>'scheduledAt')::timestamptz;
   if c.status<>'draft' or dt is null or dt<now()-interval '1 minute' or dt>now()+interval '90 days' or p_payload->>'confirmed' is distinct from 'true' then raise exception 'invalid_schedule'; end if;
   select * into tm from public.campaign_templates where tenant_id=p_tenant_id and id=c.template_id and active;
   if not found then raise exception 'invalid_template'; end if;
   insert into public.campaign_recipients(tenant_id,campaign_id,customer_id,email) select p_tenant_id,c.id,a.customer_id,a.email from private.campaign_audience(p_tenant_id,c.segment,c.branch_id) a limit 501;
   get diagnostics n=row_count;
   if n=0 or n>500 or n is distinct from (p_payload->>'expectedCount')::bigint then raise exception 'audience_changed_or_limit'; end if;
   update public.campaigns set status='scheduled',scheduled_at=dt,subject=tm.subject,body=tm.body,business_name=(select name from public.tenants where id=p_tenant_id),version=version+1 where id=c.id;
  else
   if c.status not in ('draft','scheduled','dispatching') then raise exception 'invalid_campaign_state'; end if;
   update public.campaigns set status='cancelled',version=version+1 where id=c.id;
   update public.campaign_recipients set status='cancelled' where campaign_id=c.id and status='pending';
  end if;
 else raise exception 'invalid_campaign'; end if;
 insert into public.campaign_requests(tenant_id,request_id,actor_id,payload_hash,result) values(p_tenant_id,p_request_id,u,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v_id);
 perform private.log_audit_event('campaign.changed',p_tenant_id,'campaign',v_id::text,'success',jsonb_build_object('operation',op));
 return v_id;
end $$;
revoke all on function public.campaign_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.campaign_command(uuid,uuid,jsonb) to authenticated;
-- Service-only check used immediately before each email send; rechecks current customer, consent and cancellation.
create function public.campaign_send_allowed(p_message_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.campaign_recipients r join public.campaigns c on c.id=r.campaign_id and c.tenant_id=r.tenant_id
 join public.tenants t on t.id=c.tenant_id and t.status in ('active','trial')
 join public.customers cu on cu.id=r.customer_id and cu.tenant_id=r.tenant_id
 join public.campaign_consents o on o.tenant_id=cu.tenant_id and o.customer_id=cu.id and o.email=r.email and o.opted_in
 where r.message_id=p_message_id and c.status in ('dispatching','dispatched') and r.status='queued' and cu.status='active' and cu.marketing_opt_in and lower(cu.email::text)=r.email
 and not exists(select 1 from public.campaign_consents x where x.tenant_id=r.tenant_id and x.email=r.email and not x.opted_in)
 and not exists(select 1 from public.email_suppressions es where es.email=cu.email and es.lifted_at is null));
$$;
revoke all on function public.campaign_send_allowed(uuid) from public,anon,authenticated;
grant execute on function public.campaign_send_allowed(uuid) to service_role;
-- Unsubscribe is authenticated by an unguessable, recipient-specific token. No recipient data returned.
create function public.campaign_unsubscribe(p_token uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare r public.campaign_recipients%rowtype;
begin
 select * into r from public.campaign_recipients where unsubscribe_token=p_token;
 if not found then return false; end if;
 update public.campaign_consents set opted_in=false,source='withdrawal',updated_at=now() where tenant_id=r.tenant_id and email=r.email;
 return true;
end $$;
revoke all on function public.campaign_unsubscribe(uuid) from public,anon,authenticated;
grant execute on function public.campaign_unsubscribe(uuid) to service_role;
create function public.campaign_stats(p_tenant_id uuid) returns table(campaign_id uuid,status text,total bigint)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.mfa_satisfied() or not private.has_permission(p_tenant_id,'messaging.manage') then raise exception 'forbidden' using errcode='42501'; end if;
 return query select r.campaign_id,coalesce(e.status,r.status),count(*) from public.campaign_recipients r left join public.email_messages e on e.id=r.message_id and e.tenant_id=r.tenant_id where r.tenant_id=p_tenant_id group by 1,2;
end $$;
revoke all on function public.campaign_stats(uuid) from public,anon,authenticated;
grant execute on function public.campaign_stats(uuid) to authenticated;
