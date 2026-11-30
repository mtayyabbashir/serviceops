-- CRM: tenant-wide leads per the approved permission catalogue; booking remains branch scoped.
create table public.crm_stages (
  tenant_id uuid not null references public.tenants(id),
  id uuid not null default gen_random_uuid(),
  name text not null check(length(btrim(name)) between 1 and 60),
  position integer not null check(position between 1 and 1000),
  active boolean not null default true,
  primary key(tenant_id,id),
  unique(tenant_id,name)
);
create table public.crm_leads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  stage_id uuid not null,
  branch_id uuid,
  assignee_id uuid,
  name text not null check(length(btrim(name)) between 1 and 120),
  phone text,
  email text check(length(email)<=254),
  source text not null check(source in ('whatsapp','website','walk_in','referral','social','phone','other')),
  status text not null default 'open' check(status in ('open','won','lost','archived')),
  value_paisa bigint not null default 0 check(value_paisa between 0 and 100000000000),
  probability integer not null default 0 check(probability between 0 and 100),
  lost_reason text check(length(lost_reason)<=250),
  customer_id uuid,
  appointment_id uuid,
  converted_at timestamptz,
  version integer not null default 1,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(tenant_id,stage_id) references public.crm_stages(tenant_id,id),
  foreign key(tenant_id,branch_id) references public.branches(tenant_id,id),
  foreign key(tenant_id,customer_id) references public.customers(tenant_id,id),
  foreign key(tenant_id,appointment_id) references public.appointments(tenant_id,id),
  unique(tenant_id,id),
  check(status<>'won' or (customer_id is not null and converted_at is not null)),
  check(status<>'lost' or lost_reason is not null)
);
create table public.crm_activities (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  lead_id uuid not null,
  kind text not null check(kind in ('note','call','meeting','email','whatsapp','system')),
  body text not null check(length(btrim(body)) between 1 and 1000),
  actor_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key(tenant_id,lead_id) references public.crm_leads(tenant_id,id)
);
create table public.crm_followups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  lead_id uuid not null,
  title text not null check(length(btrim(title)) between 1 and 150),
  due_at timestamptz not null,
  status text not null default 'pending' check(status in ('pending','done','cancelled')),
  created_by uuid not null references auth.users(id),
  completed_by uuid references auth.users(id),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key(tenant_id,lead_id) references public.crm_leads(tenant_id,id)
);
create table public.crm_requests (
  tenant_id uuid not null references public.tenants(id),
  request_id uuid not null,
  actor_id uuid not null references auth.users(id),
  payload_hash text not null,
  result uuid not null,
  primary key(tenant_id,request_id)
);
do $$
declare t text;
begin
  foreach t in array array['crm_stages','crm_leads','crm_activities','crm_followups','crm_requests'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    if t<>'crm_requests' then
      execute format('grant select on public.%I to authenticated',t);
      execute format('create policy crm_read on public.%I for select to authenticated using ((select private.mfa_satisfied()) and private.has_permission(tenant_id,''lead.manage''))',t);
    end if;
  end loop;
end $$;
create index crm_leads_tenant_idx on public.crm_leads(tenant_id,status,stage_id,created_at desc);
create index crm_activity_idx on public.crm_activities(tenant_id,lead_id,created_at desc);
create index crm_followups_due_idx on public.crm_followups(tenant_id,status,due_at);
-- Existing tenant permission, with an organization-only stage configuration guard.
create function public.crm_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  u uuid:=auth.uid();
  op text:=p_payload->>'op';
  v_id uuid;
  l public.crm_leads%rowtype;
  prior public.crm_requests%rowtype;
  b uuid;
  a uuid;
  st uuid;
  c uuid;
  ap uuid;
  ph text;
  nm text;
  em text;
  reason text;
  result jsonb;
  f public.crm_followups%rowtype;
begin
  if u is null or not coalesce(private.mfa_satisfied(),false) or not private.has_permission(p_tenant_id,'lead.manage') then raise exception 'forbidden' using errcode='42501'; end if;
  if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>8000 then raise exception 'invalid_crm_command'; end if;
  -- Tenant lock serializes stage initialization, lead changes and retry handling.
  perform 1 from public.tenants where id=p_tenant_id and status in ('active','trial') for update;
  if not found or not private.has_permission(p_tenant_id,'lead.manage') then raise exception 'forbidden' using errcode='42501'; end if;
  select * into prior from public.crm_requests where tenant_id=p_tenant_id and request_id=p_request_id;
  if found then
    if prior.actor_id<>u or prior.payload_hash<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict'; end if;
    return prior.result;
  end if;
  if not private.rate_limit_hit('crm.command:'||u::text,200,3600) then raise exception 'rate_limited'; end if;
  if not exists(select 1 from public.crm_stages where tenant_id=p_tenant_id) then
    insert into public.crm_stages(tenant_id,name,position) values
      (p_tenant_id,'New lead',10),(p_tenant_id,'Contacted',20),(p_tenant_id,'Qualified',30),(p_tenant_id,'Appointment offered',40);
  end if;
  if op='initialize' then
    select id into v_id from public.crm_stages where tenant_id=p_tenant_id order by position,id limit 1;
  elsif op in ('stage_create','stage_edit','stage_archive') then
    if not private.holds_org_permission(p_tenant_id,'lead.manage') then raise exception 'forbidden' using errcode='42501'; end if;
    if op='stage_create' then
      insert into public.crm_stages(tenant_id,name,position) values(p_tenant_id,btrim(p_payload->>'name'),(p_payload->>'position')::int) returning id into v_id;
    elsif op='stage_edit' then
      update public.crm_stages set name=btrim(p_payload->>'name'),position=(p_payload->>'position')::int where tenant_id=p_tenant_id and id=(p_payload->>'stageId')::uuid and active returning id into v_id;
      if not found then raise exception 'invalid_stage'; end if;
    else
      st:=(p_payload->>'stageId')::uuid;
      if (select count(*) from public.crm_stages where tenant_id=p_tenant_id and active)<=1
        or exists(select 1 from public.crm_leads where tenant_id=p_tenant_id and stage_id=st and status='open') then raise exception 'stage_in_use'; end if;
      update public.crm_stages set active=false where tenant_id=p_tenant_id and id=st and active returning id into v_id;
      if not found then raise exception 'invalid_stage'; end if;
    end if;
  elsif op in ('create','edit') then
    nm:=regexp_replace(btrim(coalesce(p_payload->>'name','')),'\s+',' ','g');
    ph:=private.normalize_pk_phone(p_payload->>'phone');
    em:=nullif(lower(btrim(coalesce(p_payload->>'email',''))),'');
    if length(nm) not between 1 and 120 or (ph is null and nullif(btrim(coalesce(p_payload->>'phone','')),'') is not null)
      or (em is not null and (length(em)>254 or em !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')) then raise exception 'invalid_contact'; end if;
    b:=nullif(p_payload->>'branchId','')::uuid;
    a:=nullif(p_payload->>'assigneeId','')::uuid;
    st:=nullif(p_payload->>'stageId','')::uuid;
    if b is not null and not exists(select 1 from public.branches where tenant_id=p_tenant_id and id=b and status='active') then raise exception 'invalid_branch'; end if;
    if a is not null and not exists(select 1 from public.memberships m join public.membership_roles mr on mr.membership_id=m.id and mr.tenant_id=m.tenant_id
      join public.role_permissions rp on rp.role_id=mr.role_id and rp.permission_code='lead.manage'
      join public.roles r on r.id=mr.role_id and r.status='active'
      left join public.branches br on br.id=mr.branch_id and br.tenant_id=m.tenant_id
      where m.tenant_id=p_tenant_id and m.user_id=a and m.status='active' and (mr.branch_id is null or br.status='active')) then raise exception 'invalid_assignee'; end if;
    if st is null then select id into st from public.crm_stages where tenant_id=p_tenant_id and active order by position,id limit 1; end if;
    if not exists(select 1 from public.crm_stages where tenant_id=p_tenant_id and id=st and active) then raise exception 'invalid_stage'; end if;
    if op='create' then
      insert into public.crm_leads(tenant_id,stage_id,branch_id,assignee_id,name,phone,email,source,value_paisa,probability,created_by)
      values(p_tenant_id,st,b,a,nm,ph,em,p_payload->>'source',(p_payload->>'valuePaisa')::bigint,(p_payload->>'probability')::int,u) returning id into v_id;
    else
      update public.crm_leads set stage_id=st,branch_id=b,assignee_id=a,name=nm,phone=ph,email=em,source=p_payload->>'source',
        value_paisa=(p_payload->>'valuePaisa')::bigint,probability=(p_payload->>'probability')::int,version=version+1,updated_at=now()
        where tenant_id=p_tenant_id and id=(p_payload->>'leadId')::uuid and status='open' and version=(p_payload->>'version')::int returning id into v_id;
      if not found then raise exception 'stale_or_closed_lead'; end if;
    end if;
  elsif op='finish_followup' then
    select * into f from public.crm_followups where tenant_id=p_tenant_id and id=(p_payload->>'followupId')::uuid for update;
    if not found or f.status<>'pending' or p_payload->>'status' not in ('done','cancelled') then raise exception 'invalid_followup'; end if;
    update public.crm_followups set status=p_payload->>'status',completed_by=u,completed_at=now() where id=f.id;
    v_id:=f.lead_id;
  else
    select * into l from public.crm_leads where tenant_id=p_tenant_id and id=(p_payload->>'leadId')::uuid for update;
    if not found then raise exception 'forbidden' using errcode='42501'; end if;
    v_id:=l.id;
    if op in ('move','lose','archive','reactivate','convert','book') and l.version is distinct from (p_payload->>'version')::int then raise exception 'stale_lead'; end if;
    if op='move' and l.status='open' then
      st:=(p_payload->>'stageId')::uuid;
      if not exists(select 1 from public.crm_stages where tenant_id=p_tenant_id and id=st and active) then raise exception 'invalid_stage'; end if;
      update public.crm_leads set stage_id=st,version=version+1,updated_at=now() where id=l.id;
    elsif op='lose' and l.status='open' then
      reason:=btrim(p_payload->>'reason');
      if reason is null or length(reason) not between 3 and 250 then raise exception 'lost_reason_required'; end if;
      update public.crm_leads set status='lost',lost_reason=reason,version=version+1,updated_at=now() where id=l.id;
      update public.crm_followups set status='cancelled',completed_by=u,completed_at=now() where lead_id=l.id and status='pending';
    elsif op='archive' and l.status in ('open','lost') then
      update public.crm_leads set status='archived',version=version+1,updated_at=now() where id=l.id;
      update public.crm_followups set status='cancelled',completed_by=u,completed_at=now() where lead_id=l.id and status='pending';
    elsif op='reactivate' and l.status in ('lost','archived') and l.customer_id is null then
      select id into st from public.crm_stages where tenant_id=p_tenant_id and active order by position,id limit 1;
      update public.crm_leads set status='open',lost_reason=null,stage_id=st,version=version+1,updated_at=now() where id=l.id;
    elsif op='activity' and l.status<>'archived' then
      if p_payload->>'kind' not in ('note','call','meeting','email','whatsapp') then raise exception 'invalid_activity'; end if;
      insert into public.crm_activities(tenant_id,lead_id,kind,body,actor_id) values(p_tenant_id,l.id,p_payload->>'kind',btrim(p_payload->>'body'),u);
    elsif op='followup' and l.status='open' then
      if (p_payload->>'dueAt')::timestamptz not between now()-interval '1 minute' and now()+interval '366 days' then raise exception 'invalid_due_date'; end if;
      insert into public.crm_followups(tenant_id,lead_id,title,due_at,created_by) values(p_tenant_id,l.id,btrim(p_payload->>'title'),(p_payload->>'dueAt')::timestamptz,u);
    elsif op='convert' and l.status='open' then
      if not private.has_permission(p_tenant_id,'customer.create') then raise exception 'forbidden' using errcode='42501'; end if;
      c:=nullif(p_payload->>'customerId','')::uuid;
      if c is not null then
        if not private.has_permission(p_tenant_id,'customer.view') or not exists(select 1 from public.customers where tenant_id=p_tenant_id and id=c and status='active' and phone_e164=l.phone) then raise exception 'customer_mismatch'; end if;
      else
        result:=public.create_customer(p_tenant_id,l.name,l.phone,l.email);
        if result->>'status'<>'created' then raise exception 'customer_match_required'; end if;
        c:=(result->'customer'->>'id')::uuid;
      end if;
      update public.crm_leads set status='won',customer_id=c,converted_at=now(),version=version+1,updated_at=now() where id=l.id;
      update public.crm_followups set status='cancelled',completed_by=u,completed_at=now() where lead_id=l.id and status='pending';
    elsif op='book' and l.status='won' and l.appointment_id is null then
      b:=(p_payload->>'branchId')::uuid;
      ap:=public.create_appointment(p_tenant_id,b,l.customer_id,(p_payload->>'serviceId')::uuid,
        (p_payload->>'staffId')::uuid,(p_payload->>'startsAt')::timestamptz,'reception',null);
      update public.crm_leads set appointment_id=ap,version=version+1,updated_at=now() where id=l.id;
    else raise exception 'invalid_lead_transition'; end if;
  end if;
  if exists(select 1 from public.crm_leads where tenant_id=p_tenant_id and id=v_id) and op not in ('activity','followup') then
    insert into public.crm_activities(tenant_id,lead_id,kind,body,actor_id) values(p_tenant_id,v_id,'system','Operation: '||op,u);
  end if;
  -- Retry fingerprint is not a second store of contact details.
  insert into public.crm_requests(tenant_id,request_id,actor_id,payload_hash,result)
    values(p_tenant_id,p_request_id,u,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v_id);
  perform private.log_audit_event('lead.changed',p_tenant_id,'crm',v_id::text,'success',jsonb_build_object('operation',op));
  return v_id;
end $$;
revoke all on function public.crm_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crm_command(uuid,uuid,jsonb) to authenticated;

create function public.crm_summary(p_tenant_id uuid)
returns table(open_leads bigint,won_leads bigint,lost_leads bigint,pipeline_paisa bigint,weighted_paisa bigint,due_followups bigint)
language sql stable security invoker set search_path='' as $$
  select count(*) filter(where status='open'),count(*) filter(where status='won'),count(*) filter(where status='lost'),
    coalesce(sum(value_paisa) filter(where status='open'),0)::bigint,
    coalesce(sum(round(value_paisa::numeric*probability/100)) filter(where status='open'),0)::bigint,
    (select count(*) from public.crm_followups where tenant_id=p_tenant_id and status='pending' and due_at<=now())
  from public.crm_leads where tenant_id=p_tenant_id;
$$;
revoke all on function public.crm_summary(uuid) from public,anon,authenticated;
grant execute on function public.crm_summary(uuid) to authenticated;
create function public.crm_assignees(p_tenant_id uuid)
returns table(user_id uuid,display_name text)
language sql stable security definer set search_path='' as $$
  select distinct m.user_id,coalesce(nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),''),'Team member')
  from public.memberships m join public.membership_roles mr on mr.membership_id=m.id and mr.tenant_id=m.tenant_id
  join public.role_permissions rp on rp.role_id=mr.role_id and rp.permission_code='lead.manage'
  join public.roles r on r.id=mr.role_id and r.status='active'
  left join public.branches br on br.id=mr.branch_id and br.tenant_id=m.tenant_id
  left join public.profiles p on p.id=m.user_id
  where auth.uid() is not null and private.mfa_satisfied() and private.has_permission(p_tenant_id,'lead.manage')
    and m.tenant_id=p_tenant_id and m.status='active' and (mr.branch_id is null or br.status='active');
$$;
revoke all on function public.crm_assignees(uuid) from public,anon,authenticated;
grant execute on function public.crm_assignees(uuid) to authenticated;
create function public.crm_performance(p_tenant_id uuid)
returns table(assignee_id uuid,open_leads bigint,won_leads bigint,lost_leads bigint,pipeline_paisa bigint)
language sql stable security invoker set search_path='' as $$
  select l.assignee_id,count(*) filter(where l.status='open'),count(*) filter(where l.status='won'),
    count(*) filter(where l.status='lost'),coalesce(sum(l.value_paisa) filter(where l.status='open'),0)::bigint
  from public.crm_leads l where l.tenant_id=p_tenant_id group by l.assignee_id;
$$;
revoke all on function public.crm_performance(uuid) from public,anon,authenticated;
grant execute on function public.crm_performance(uuid) to authenticated;
