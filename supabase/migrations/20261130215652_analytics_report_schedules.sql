-- Scheduled reports are secure links, not emailed financial or customer data.
-- Dispatch uses current active grants and the owner's verified account email; access is checked again at click time.
create table public.report_schedules (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references public.tenants(id),
 owner_id uuid not null references auth.users(id),
 branch_id uuid,
 frequency text not null check(frequency in ('daily','weekly','monthly')),
 local_time time without time zone not null check(extract(second from local_time)=0),
 time_zone text not null check(length(time_zone) between 1 and 100),
 day_of_week integer check(day_of_week between 1 and 7),
 day_of_month integer check(day_of_month between 1 and 28),
 active boolean not null default true,
 next_run_at timestamptz not null,
 version integer not null default 1,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(tenant_id,branch_id) references public.branches(tenant_id,id),
 unique(tenant_id,id),
 check((frequency='weekly')=(day_of_week is not null)),
 check((frequency='monthly')=(day_of_month is not null))
);
create table public.report_schedule_runs (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null,
 schedule_id uuid not null,
 scheduled_for timestamptz not null,
 period_from date not null,
 period_to date not null,
 message_id uuid references public.email_messages(id) on delete set null,
 outcome text not null check(outcome in ('queued','access_revoked','no_verified_email','suppressed')),
 created_at timestamptz not null default now(),
 foreign key(tenant_id,schedule_id) references public.report_schedules(tenant_id,id),
 unique(schedule_id,scheduled_for)
);
create table public.report_schedule_requests (
 tenant_id uuid not null references public.tenants(id),
 request_id uuid not null,
 owner_id uuid not null references auth.users(id),
 payload_hash text not null,
 result uuid not null,
 primary key(tenant_id,request_id)
);
alter table public.report_schedules enable row level security;
alter table public.report_schedule_runs enable row level security;
alter table public.report_schedule_requests enable row level security;
revoke all on public.report_schedules,public.report_schedule_runs,public.report_schedule_requests from public,anon,authenticated;
grant select on public.report_schedules,public.report_schedule_runs to authenticated;
create policy own_schedules on public.report_schedules for select to authenticated using(owner_id=(select auth.uid()) and (select private.mfa_satisfied()) and private.has_permission(tenant_id,'analytics.view'));
create policy own_schedule_runs on public.report_schedule_runs for select to authenticated using(exists(select 1 from public.report_schedules s where s.id=schedule_id and s.tenant_id=report_schedule_runs.tenant_id));
create index report_schedules_due on public.report_schedules(next_run_at) where active;
create index report_schedules_owner on public.report_schedules(tenant_id,owner_id);
-- Search over local calendar days, not 24-hour UTC increments. PostgreSQL resolves DST gaps/folds.
create function private.report_next_run(p_after timestamptz,p_frequency text,p_time time,p_zone text,p_dow int,p_dom int)
returns timestamptz language sql stable set search_path='' as $$
 select min((d::date+p_time) at time zone p_zone)
 from generate_series((p_after at time zone p_zone)::date::timestamp,((p_after at time zone p_zone)::date+62)::timestamp,interval '1 day') d
 where ((d::date+p_time) at time zone p_zone)>p_after
 and (p_frequency='daily' or (p_frequency='weekly' and extract(isodow from d)=p_dow) or (p_frequency='monthly' and extract(day from d)=p_dom));
$$;
revoke all on function private.report_next_run(timestamptz,text,time,text,int,int) from public,anon,authenticated;
create function public.report_schedule_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 u uuid:=auth.uid(); op text:=p_payload->>'op'; s public.report_schedules%rowtype; prior public.report_schedule_requests%rowtype;
 b uuid; f text; z text; tm time; dow int; dom int; n timestamptz; v_id uuid;
begin
 if u is null or not coalesce(private.mfa_satisfied(),false) or not private.has_permission(p_tenant_id,'analytics.view') then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>3000 then raise exception 'invalid_schedule'; end if;
 perform pg_advisory_xact_lock(hashtextextended('report:'||p_tenant_id::text||':'||u::text,0));
 select * into prior from public.report_schedule_requests where tenant_id=p_tenant_id and request_id=p_request_id;
 if found then
  if prior.owner_id<>u or prior.payload_hash<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict'; end if;
  return prior.result;
 end if;
 if not private.rate_limit_hit('report.schedule:'||u::text,50,3600) then raise exception 'rate_limited'; end if;
 if op<>'create' then
  select * into s from public.report_schedules where tenant_id=p_tenant_id and owner_id=u and id=(p_payload->>'scheduleId')::uuid for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  if s.version is distinct from (p_payload->>'version')::int then raise exception 'stale_schedule'; end if;
  v_id:=s.id;
 end if;
 if op in ('create','edit','resume') then
  if not exists(select 1 from auth.users where id=u and email_confirmed_at is not null and email is not null) then raise exception 'verified_email_required'; end if;
  if op='resume' then b:=s.branch_id; f:=s.frequency; z:=s.time_zone; tm:=s.local_time; dow:=s.day_of_week; dom:=s.day_of_month;
  else
   b:=nullif(p_payload->>'branchId','')::uuid; f:=p_payload->>'frequency'; z:=p_payload->>'timeZone';
   tm:=(p_payload->>'localTime')::time; dow:=nullif(p_payload->>'dayOfWeek','')::int; dom:=nullif(p_payload->>'dayOfMonth','')::int;
  end if;
  if f is null or f not in ('daily','weekly','monthly') or tm is null or extract(second from tm)<>0 or tm>='24:00'::time
    or z is null or not exists(select 1 from pg_timezone_names where name=z and (name like '%/%' or name='UTC'))
    or (f='weekly' and (dow is null or dow not between 1 and 7)) or (f='monthly' and (dom is null or dom not between 1 and 28))
    or (f<>'weekly' and dow is not null) or (f<>'monthly' and dom is not null) then raise exception 'invalid_schedule'; end if;
  if b is not null and not private.has_branch_permission(p_tenant_id,b,'analytics.view') then raise exception 'forbidden' using errcode='42501'; end if;
  if not exists(select 1 from public.branches where tenant_id=p_tenant_id and (b is null or id=b) and private.has_branch_permission(p_tenant_id,id,'analytics.view')) then raise exception 'no_report_scope'; end if;
  n:=private.report_next_run(now(),f,tm,z,dow,dom);
  if op='create' then
   if (select count(*) from public.report_schedules where tenant_id=p_tenant_id and owner_id=u)>=25 then raise exception 'schedule_limit'; end if;
   insert into public.report_schedules(tenant_id,owner_id,branch_id,frequency,local_time,time_zone,day_of_week,day_of_month,next_run_at)
   values(p_tenant_id,u,b,f,tm,z,dow,dom,n) returning id into v_id;
  else
   update public.report_schedules set branch_id=b,frequency=f,local_time=tm,time_zone=z,day_of_week=dow,day_of_month=dom,next_run_at=n,
    active=case when op='resume' then true else active end,version=version+1,updated_at=now() where id=v_id;
  end if;
 elsif op='pause' then
  update public.report_schedules set active=false,version=version+1,updated_at=now() where id=v_id;
 else raise exception 'invalid_schedule'; end if;
 insert into public.report_schedule_requests(tenant_id,request_id,owner_id,payload_hash,result) values(p_tenant_id,p_request_id,u,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v_id);
 perform private.log_audit_event('report.schedule_changed',p_tenant_id,'report_schedule',v_id::text,'success',jsonb_build_object('operation',op));
 return v_id;
end $$;
revoke all on function public.report_schedule_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.report_schedule_command(uuid,uuid,jsonb) to authenticated;
-- No fabricated user JWT: worker checks actual active membership, role and branch records.
create function private.report_schedule_eligible(p_tenant uuid,p_user uuid,p_branch uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.memberships m join public.tenants t on t.id=m.tenant_id and t.status in ('trial','active')
 join public.membership_roles mr on mr.membership_id=m.id and mr.tenant_id=m.tenant_id
 join public.roles r on r.id=mr.role_id and r.status='active' and (r.tenant_id is null or r.tenant_id=m.tenant_id)
 join public.role_permissions rp on rp.role_id=r.id and rp.permission_code='analytics.view'
 join public.branches b on b.tenant_id=m.tenant_id and b.status='active' and (p_branch is null or b.id=p_branch)
 where m.tenant_id=p_tenant and m.user_id=p_user and m.status='active'
 and ((r.scope='organization' and mr.branch_id is null) or (r.scope='branch' and mr.branch_id=b.id)));
$$;
revoke all on function private.report_schedule_eligible(uuid,uuid,uuid) from public,anon,authenticated;
-- Service-only bounded worker; enqueue + advance in one transaction. No external calls in DB.
create function public.report_dispatch_due(p_limit int default 25)
returns int language plpgsql security definer set search_path='' as $$
declare s public.report_schedules%rowtype; email text; slug text; run_day date; from_day date; to_day date; msg uuid; state text; n int:=0; path text;
begin
 for s in select * from public.report_schedules where active and next_run_at<=now() order by next_run_at,id limit greatest(1,least(coalesce(p_limit,25),50)) for update skip locked loop
  run_day:=(s.next_run_at at time zone s.time_zone)::date;
  to_day:=run_day-1;
  from_day:=case s.frequency when 'daily' then to_day when 'weekly' then run_day-7 else (date_trunc('month',run_day::timestamp)-interval '1 month')::date end;
  if s.frequency='monthly' then to_day:=date_trunc('month',run_day::timestamp)::date-1; end if;
  msg:=null; email:=null; state:='queued';
  if not private.report_schedule_eligible(s.tenant_id,s.owner_id,s.branch_id) then state:='access_revoked';
  else
   select lower(btrim(u.email)) into email from auth.users u where u.id=s.owner_id and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now());
   if email is null then state:='no_verified_email';
   else
    select t.slug into slug from public.tenants t where t.id=s.tenant_id;
    path:='/app/'||slug||'/analytics?from='||from_day::text||'&to='||to_day::text||case when s.branch_id is null then '' else '&branch='||s.branch_id::text end;
    msg:=public.email_enqueue('system_notice',email,jsonb_build_object('heading','Your scheduled ServiceOps report','message','Your report is ready. Sign in to ServiceOps to view or export the selected period. Your current access permissions apply.','reportPath',path),
     'report:'||s.id::text||':'||extract(epoch from s.next_run_at)::bigint::text,s.tenant_id,s.owner_id,'report_schedule',s.id,1);
    if exists(select 1 from public.email_messages where id=msg and status='suppressed') then state:='suppressed'; end if;
   end if;
  end if;
  insert into public.report_schedule_runs(tenant_id,schedule_id,scheduled_for,period_from,period_to,message_id,outcome)
   values(s.tenant_id,s.id,s.next_run_at,from_day,to_day,msg,state);
  update public.report_schedules set next_run_at=private.report_next_run(now(),s.frequency,s.local_time,s.time_zone,s.day_of_week,s.day_of_month),
   active=state='queued',version=version+1,updated_at=now() where id=s.id;
  n:=n+1;
 end loop;
 return n;
end $$;
revoke all on function public.report_dispatch_due(int) from public,anon,authenticated;
grant execute on function public.report_dispatch_due(int) to service_role;
