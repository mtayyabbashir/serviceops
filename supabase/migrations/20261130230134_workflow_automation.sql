-- Durable event queue with versioned rule snapshots; no arbitrary code or external side effects.
create table public.workflow_rules(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
 name text not null check(length(btrim(name)) between 1 and 100),
 trigger_event text not null check(trigger_event in ('appointment.created','appointment.status_changed','payment.recorded','leave.requested','leave.approved','leave.rejected','customer.created','lead.changed','package.changed','inventory.changed')),
 event_value text not null default '' check(length(event_value)<=32),
 branch_id uuid references public.branches(id), action_kind text not null check(action_kind in ('create_task','alert')),
 title text not null check(length(btrim(title)) between 1 and 150),
 body text not null default '' check(length(body)<=500), priority text not null check(priority in ('low','medium','high','urgent')),
 assignee_id uuid not null references auth.users(id), delay_minutes int not null default 0 check(delay_minutes between 0 and 10080),
 due_hours int not null default 24 check(due_hours between 1 and 720),
 requires_approval boolean not null default false, task_requires_approval boolean not null default false,
 enabled boolean not null default false, archived boolean not null default false, version int not null default 1,
 created_by uuid not null references auth.users(id), updated_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(tenant_id,id), foreign key(tenant_id,branch_id) references public.branches(tenant_id,id)
);
create table public.workflow_runs(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
 rule_id uuid not null, rule_version int not null, audit_id bigint not null references public.audit_events(id),
 trigger_event text not null, resource_id uuid not null, branch_id uuid, event_value text not null,
 rule_snapshot jsonb not null, status text not null check(status in ('queued','awaiting_approval','succeeded','failed','rejected','cancelled')),
 scheduled_at timestamptz not null, created_at timestamptz not null default now(), finished_at timestamptz,
 approved_by uuid references auth.users(id), decision_note text, error_code text, attempts int not null default 0,
 result_id uuid, unique(rule_id,audit_id), unique(tenant_id,id),
 foreign key(tenant_id,rule_id) references public.workflow_rules(tenant_id,id), foreign key(tenant_id,branch_id) references public.branches(tenant_id,id)
);
create table public.workflow_requests(
 tenant_id uuid not null references public.tenants(id), request_id uuid not null, actor_id uuid not null references auth.users(id),
 payload_hash text not null,result uuid not null,primary key(tenant_id,request_id)
);
create index workflow_event_idx on public.workflow_rules(tenant_id,trigger_event) where enabled and not archived;
create index workflow_due_idx on public.workflow_runs(scheduled_at,id) where status='queued';
create index workflow_history_idx on public.workflow_runs(tenant_id,created_at desc);
do $$ declare t text; begin foreach t in array array['workflow_rules','workflow_runs','workflow_requests'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 end loop; end $$;
-- A dedicated org-level authorization predicate with live grant checks for background work.
create function private.workflow_actor(p_tenant uuid,p_user uuid,p_perm text,p_branch uuid default null)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.memberships m join public.tenants t on t.id=m.tenant_id and t.status in ('active','trial')
 join public.membership_roles mr on mr.tenant_id=m.tenant_id and mr.membership_id=m.id
 join public.roles r on r.id=mr.role_id and r.status='active' and (r.tenant_id is null or r.tenant_id=m.tenant_id)
 join public.role_permissions rp on rp.role_id=r.id and rp.permission_code=p_perm
 join auth.users u on u.id=m.user_id and (u.banned_until is null or u.banned_until<=now())
 where m.tenant_id=p_tenant and m.user_id=p_user and m.status='active'
 and ((mr.branch_id is null and r.scope='organization') or (p_branch is not null and mr.branch_id=p_branch and r.scope='branch'))
 and (p_branch is null or exists(select 1 from public.branches b where b.tenant_id=p_tenant and b.id=p_branch and b.status='active')));
$$;
revoke all on function private.workflow_actor(uuid,uuid,text,uuid) from public,anon,authenticated;
create function private.workflow_source_permission(p_event text) returns text language sql immutable set search_path='' as $$
 select case when p_event like 'appointment.%' then 'appointment.view' when p_event='payment.recorded' then 'finance.view'
 when p_event like 'leave.%' then 'leave.approve' when p_event='customer.created' then 'customer.view'
 when p_event='lead.changed' then 'lead.manage' when p_event='package.changed' then 'package.sell' when p_event='inventory.changed' then 'inventory.manage' end;
$$;
revoke all on function private.workflow_source_permission(text) from public,anon,authenticated;
-- RLS: only organization-level workflow managers, with MFA.
grant select on public.workflow_rules,public.workflow_runs to authenticated;
create policy workflow_rules_read on public.workflow_rules for select to authenticated using(private.mfa_satisfied() and tenant_id in (select private.org_tenant_ids_with_permission('workflow.manage')));
create policy workflow_runs_read on public.workflow_runs for select to authenticated using(private.mfa_satisfied() and tenant_id in (select private.org_tenant_ids_with_permission('workflow.manage')));
create function public.workflow_assignees(p_tenant_id uuid,p_branch_id uuid) returns table(user_id uuid,display_name text)
language plpgsql stable security definer set search_path='' as $$
begin
 if not private.holds_org_permission(p_tenant_id,'workflow.manage') then raise exception 'forbidden' using errcode='42501'; end if;
 return query select m.user_id,coalesce(nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),''),'Team member '||left(m.user_id::text,8))
 from public.memberships m left join public.profiles p on p.id=m.user_id where m.tenant_id=p_tenant_id and m.status='active'
 and (private.workflow_actor(p_tenant_id,m.user_id,'task.view_own',p_branch_id) or private.workflow_actor(p_tenant_id,m.user_id,'task.manage',p_branch_id) or private.workflow_actor(p_tenant_id,m.user_id,'workflow.manage',null)) order by 2,1;
end $$;
revoke all on function public.workflow_assignees(uuid,uuid) from public,anon,authenticated;
grant execute on function public.workflow_assignees(uuid,uuid) to authenticated;
-- Source events are validated against actual same-tenant records; optional growth modules use guarded dynamic queries.
create function private.workflow_enqueue() returns trigger language plpgsql security definer set search_path='' as $$
declare rid uuid; b uuid; v text:=''; valid boolean:=false; r public.workflow_rules%rowtype; job uuid;
begin
 if new.tenant_id is null or new.outcome<>'success' or new.resource_id is null or new.resource_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' or private.workflow_source_permission(new.action) is null then return new; end if;
 if not exists(select 1 from public.workflow_rules where tenant_id=new.tenant_id and trigger_event=new.action and enabled and not archived) then return new; end if;
 rid:=new.resource_id::uuid;
 if new.action in ('appointment.created','appointment.status_changed') then select branch_id,status,true into b,v,valid from public.appointments where tenant_id=new.tenant_id and id=rid;
 elsif new.action='payment.recorded' then select i.branch_id,r.method,true into b,v,valid from public.payment_records r join public.invoices i on i.id=r.invoice_id and i.tenant_id=r.tenant_id where r.tenant_id=new.tenant_id and r.id=rid;
 elsif new.action='customer.created' then select null::uuid,segment,true into b,v,valid from public.customers where tenant_id=new.tenant_id and id=rid;
 elsif new.action in ('leave.requested','leave.approved','leave.rejected') then select null::uuid,status,true into b,v,valid from public.leave_requests where tenant_id=new.tenant_id and id=rid;
 elsif new.action='lead.changed' and to_regclass('public.crm_leads') is not null then execute 'select branch_id,status,true from public.crm_leads where tenant_id=$1 and id=$2' into b,v,valid using new.tenant_id,rid;
 elsif new.action='package.changed' and to_regclass('public.package_purchases') is not null then execute 'select branch_id,status,true from public.package_purchases where tenant_id=$1 and id=$2' into b,v,valid using new.tenant_id,rid;
 elsif new.action='inventory.changed' and to_regclass('public.inventory_items') is not null then execute 'select branch_id,case when on_hand<=reorder_level then ''low_stock'' else ''in_stock'' end,true from public.inventory_items where tenant_id=$1 and id=$2 and active' into b,v,valid using new.tenant_id,rid;
 end if;
 if valid is distinct from true then return new; end if;
 for r in select * from public.workflow_rules where tenant_id=new.tenant_id and trigger_event=new.action and enabled and not archived and (branch_id is null or b is null or branch_id=b) and (event_value='' or event_value=v) order by id limit 20 loop
  if not private.workflow_actor(r.tenant_id,r.updated_by,'workflow.manage',null) or not private.workflow_actor(r.tenant_id,r.updated_by,private.workflow_source_permission(new.action),b) then continue; end if;
  insert into public.workflow_runs(tenant_id,rule_id,rule_version,audit_id,trigger_event,resource_id,branch_id,event_value,rule_snapshot,status,scheduled_at)
  values(r.tenant_id,r.id,r.version,new.id,new.action,rid,coalesce(b,r.branch_id),v,jsonb_build_object('action',r.action_kind,'title',r.title,'body',r.body,'priority',r.priority,'assignee',r.assignee_id,'owner',r.updated_by,'dueHours',r.due_hours,'taskApproval',r.task_requires_approval,'sourceBranch',b),case when r.requires_approval then 'awaiting_approval' else 'queued' end,now()+make_interval(mins=>r.delay_minutes))
  on conflict(rule_id,audit_id) do nothing returning id into job;
 end loop;
 return new;
exception when others then
 -- An automation failure must never roll back a booking/payment. No sensitive payload in server log.
 raise warning 'workflow enqueue failed: %',sqlstate; return new;
end $$;
revoke all on function private.workflow_enqueue() from public,anon,authenticated;
create trigger workflow_on_audit after insert on public.audit_events for each row execute function private.workflow_enqueue();
-- Execute one job under its own transaction savepoint. Rule edits/disable invalidate outstanding snapshots.
create function private.workflow_execute(p_run uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare j public.workflow_runs%rowtype; r public.workflow_rules%rowtype; owner_id uuid; recipient uuid; source_branch uuid; perm text; result uuid; err text;
begin
 select * into j from public.workflow_runs where id=p_run and status='queued' and scheduled_at<=now() for update;
 if not found then return false; end if;
 select * into r from public.workflow_rules where tenant_id=j.tenant_id and id=j.rule_id for share;
 if not found or not r.enabled or r.archived or r.version<>j.rule_version then
 update public.workflow_runs set status='cancelled',finished_at=now(),error_code='rule_changed' where id=j.id; return true; end if;
 owner_id:=(j.rule_snapshot->>'owner')::uuid; recipient:=(j.rule_snapshot->>'assignee')::uuid; source_branch:=(j.rule_snapshot->>'sourceBranch')::uuid; perm:=private.workflow_source_permission(j.trigger_event);
 if not private.workflow_actor(j.tenant_id,owner_id,'workflow.manage',null) or not private.workflow_actor(j.tenant_id,owner_id,perm,source_branch) or not private.workflow_actor(j.tenant_id,recipient,perm,source_branch) then
 update public.workflow_runs set status='cancelled',finished_at=now(),error_code='access_revoked' where id=j.id; return true; end if;
 begin
  if j.rule_snapshot->>'action'='create_task' then
   if to_regclass('public.work_tasks') is null then raise exception 'tasks_unavailable'; end if;
   if j.branch_id is null or not private.workflow_actor(j.tenant_id,owner_id,'task.manage',j.branch_id) or not (private.workflow_actor(j.tenant_id,recipient,'task.view_own',j.branch_id) or private.workflow_actor(j.tenant_id,recipient,'task.manage',j.branch_id)) then raise exception 'task_access_denied'; end if;
   execute 'insert into public.work_tasks(tenant_id,branch_id,title,description,assignee_id,priority,due_at,requires_approval,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id' into result using j.tenant_id,j.branch_id,j.rule_snapshot->>'title',j.rule_snapshot->>'body',recipient,j.rule_snapshot->>'priority',now()+make_interval(hours=>(j.rule_snapshot->>'dueHours')::int),(j.rule_snapshot->>'taskApproval')::boolean,owner_id;
   if to_regclass('public.work_task_events') is not null then execute 'insert into public.work_task_events(tenant_id,branch_id,task_id,actor_id,action,note) values($1,$2,$3,$4,''create'',''Created by workflow automation'')' using j.tenant_id,j.branch_id,result,owner_id; end if;
   perform private.log_audit_event('task.changed',j.tenant_id,'task',result::text,'success',jsonb_build_object('operation','create','branch_id',j.branch_id,'workflow_run',j.id),null,'system');
  else
   -- Durable alert is visible in execution history; optional notification centre also receives an in-app alert.
   if not private.workflow_actor(j.tenant_id,recipient,'workflow.manage',null) then raise exception 'alert_recipient_not_manager'; end if;
   if to_regprocedure('private.notification_emit(uuid,uuid,uuid,text,text,text,text,text,text,uuid,text)') is not null and j.trigger_event in ('appointment.created','appointment.status_changed','payment.recorded','lead.changed','package.changed','inventory.changed') then
    execute 'select private.notification_emit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)' using j.tenant_id,source_branch,recipient,perm,
    case when j.trigger_event like 'appointment.%' then 'appointments' when j.trigger_event='payment.recorded' then 'finance' when j.trigger_event='lead.changed' then 'crm' when j.trigger_event='package.changed' then 'packages' else 'inventory' end,
    case when j.rule_snapshot->>'priority'='medium' then 'normal' else j.rule_snapshot->>'priority' end,
    j.rule_snapshot->>'title',coalesce(nullif(j.rule_snapshot->>'body',''),'Review the workflow execution history.'),
    case when j.trigger_event like 'appointment.%' then 'appointments' when j.trigger_event='payment.recorded' then 'payments' when j.trigger_event='lead.changed' then 'leads' when j.trigger_event='package.changed' then 'packages' else 'inventory' end,j.resource_id,'workflow:'||j.id::text;
   end if;
   result:=j.id;
  end if;
  update public.workflow_runs set status='succeeded',attempts=attempts+1,result_id=result,finished_at=now(),error_code=null where id=j.id;
  perform private.log_audit_event('workflow.executed',j.tenant_id,'workflow_run',j.id::text,'success','{}',null,'system');
 exception when others then
  err:=case when sqlerrm in ('tasks_unavailable','task_access_denied','alert_recipient_not_manager') then sqlerrm else 'action_failed:'||sqlstate end;
  update public.workflow_runs set status='failed',attempts=attempts+1,error_code=err,finished_at=now() where id=j.id;
 end;
 return true;
end $$;
revoke all on function private.workflow_execute(uuid) from public,anon,authenticated;
create function public.workflow_process(p_tenant_id uuid default null,p_limit int default 25) returns int language plpgsql security definer set search_path='' as $$
declare j record;n int:=0;
begin
 if p_tenant_id is null then
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role' and coalesce(auth.jwt()->>'role','')<>'service_role' and session_user not in ('postgres','supabase_admin') then raise exception 'forbidden' using errcode='42501'; end if;
 else
  if not private.holds_org_permission(p_tenant_id,'workflow.manage') or private.session_aal() is distinct from 'aal2' then raise exception 'forbidden' using errcode='42501'; end if;
  if not private.rate_limit_hit('workflow.process:'||auth.uid()::text,30,3600) then raise exception 'rate_limited'; end if;
 end if;
 for j in select id from public.workflow_runs where status='queued' and scheduled_at<=now() and (p_tenant_id is null or tenant_id=p_tenant_id) order by scheduled_at,id limit greatest(1,least(coalesce(p_limit,25),50)) for update skip locked loop
  if private.workflow_execute(j.id) then n:=n+1; end if;
 end loop;
 return n;
end $$;
revoke all on function public.workflow_process(uuid,int) from public,anon,authenticated;
grant execute on function public.workflow_process(uuid,int) to service_role;
-- Separate scoped wrapper to prevent authenticated callers from invoking global processing.
create function public.workflow_process_tenant(p_tenant_id uuid) returns int language plpgsql security definer set search_path='' as $$
begin
 if p_tenant_id is null or not private.holds_org_permission(p_tenant_id,'workflow.manage') or private.session_aal() is distinct from 'aal2' then raise exception 'forbidden' using errcode='42501'; end if;
 return public.workflow_process(p_tenant_id,25);
end $$;
revoke all on function public.workflow_process_tenant(uuid) from public,anon,authenticated;
grant execute on function public.workflow_process_tenant(uuid) to authenticated;
create function public.workflow_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); op text:=p_payload->>'op'; r public.workflow_rules%rowtype; j public.workflow_runs%rowtype; prior public.workflow_requests%rowtype; v uuid; b uuid; a uuid; ev text; val text; kind text; note text; enabled_value boolean;
begin
 if not private.holds_org_permission(p_tenant_id,'workflow.manage') or private.session_aal() is distinct from 'aal2' then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>6000 then raise exception 'invalid_request'; end if;
 perform pg_advisory_xact_lock(hashtextextended('workflow:'||p_tenant_id::text,0));
 select * into prior from public.workflow_requests where tenant_id=p_tenant_id and request_id=p_request_id;
 if found then if prior.actor_id<>u or prior.payload_hash<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict'; end if; return prior.result; end if;
 if not private.rate_limit_hit('workflow.command:'||u::text,100,3600) then raise exception 'rate_limited'; end if;
 if op in ('create','edit') then
  b:=nullif(p_payload->>'branchId','')::uuid; a:=(p_payload->>'assigneeId')::uuid; ev:=p_payload->>'event'; val:=coalesce(p_payload->>'eventValue',''); kind:=p_payload->>'action';
  if private.workflow_source_permission(ev) is null or not private.workflow_actor(p_tenant_id,u,private.workflow_source_permission(ev),null) then raise exception 'source_access_denied'; end if;
  if b is not null and not exists(select 1 from public.branches where tenant_id=p_tenant_id and id=b and status='active') then raise exception 'invalid_branch'; end if;
  if kind='create_task' and (b is null or not private.has_branch_permission(p_tenant_id,b,'task.manage') or not (private.workflow_actor(p_tenant_id,a,'task.view_own',b) or private.workflow_actor(p_tenant_id,a,'task.manage',b))) then raise exception 'invalid_task_assignee'; end if;
  if kind='alert' and not private.workflow_actor(p_tenant_id,a,'workflow.manage',null) then raise exception 'invalid_alert_assignee'; end if;
  if not private.workflow_actor(p_tenant_id,a,private.workflow_source_permission(ev),b) then raise exception 'invalid_source_recipient'; end if;
  if val<>'' and not (case when ev like 'appointment.%' then val in ('confirmed','checked_in','in_service','completed','cancelled','no_show') when ev='payment.recorded' then val in ('cash','card','bank_transfer','jazzcash','easypaisa','other') when ev='customer.created' then val in ('standard','returning','vip','lapsed') when ev like 'leave.%' then val in ('pending','approved','rejected','cancelled') when ev='lead.changed' then val in ('open','won','lost','archived') when ev='package.changed' then val in ('active','suspended','cancelled','refunded') when ev='inventory.changed' then val in ('low_stock','in_stock') else false end) then raise exception 'invalid_condition'; end if;
  if op='create' then
   if (select count(*) from public.workflow_rules where tenant_id=p_tenant_id and not archived)>=20 then raise exception 'rule_limit'; end if;
   insert into public.workflow_rules(tenant_id,name,trigger_event,event_value,branch_id,action_kind,title,body,priority,assignee_id,delay_minutes,due_hours,requires_approval,task_requires_approval,created_by,updated_by)
   values(p_tenant_id,btrim(p_payload->>'name'),ev,val,b,kind,btrim(p_payload->>'title'),coalesce(p_payload->>'body',''),p_payload->>'priority',a,(p_payload->>'delayMinutes')::int,(p_payload->>'dueHours')::int,(p_payload->>'requiresApproval')::boolean,(p_payload->>'taskRequiresApproval')::boolean,u,u) returning id into v;
  else
   update public.workflow_rules set name=btrim(p_payload->>'name'),trigger_event=ev,event_value=val,branch_id=b,action_kind=kind,title=btrim(p_payload->>'title'),body=coalesce(p_payload->>'body',''),priority=p_payload->>'priority',assignee_id=a,delay_minutes=(p_payload->>'delayMinutes')::int,due_hours=(p_payload->>'dueHours')::int,requires_approval=(p_payload->>'requiresApproval')::boolean,task_requires_approval=(p_payload->>'taskRequiresApproval')::boolean,enabled=false,version=version+1,updated_by=u,updated_at=now() where tenant_id=p_tenant_id and id=(p_payload->>'ruleId')::uuid and not archived and version=(p_payload->>'version')::int returning id into v;
   if not found then raise exception 'stale_rule'; end if;
  end if;
 elsif op in ('enable','disable','archive') then
  select * into r from public.workflow_rules where tenant_id=p_tenant_id and id=(p_payload->>'ruleId')::uuid and not archived and version=(p_payload->>'version')::int for update;
  if not found then raise exception 'stale_rule'; end if;
  if op='enable' and (not private.workflow_actor(p_tenant_id,u,private.workflow_source_permission(r.trigger_event),null) or not private.workflow_actor(p_tenant_id,r.assignee_id,private.workflow_source_permission(r.trigger_event),r.branch_id) or (r.action_kind='create_task' and not private.has_branch_permission(p_tenant_id,r.branch_id,'task.manage'))) then raise exception 'access_revoked'; end if;
  update public.workflow_rules set enabled=(op='enable'),archived=(op='archive'),version=version+1,updated_by=u,updated_at=now() where id=r.id; v:=r.id;
 elsif op in ('approve','reject','retry','cancel') then
  select * into j from public.workflow_runs where tenant_id=p_tenant_id and id=(p_payload->>'runId')::uuid for update;
  if not found then raise exception 'invalid_run'; end if;
  note:=btrim(coalesce(p_payload->>'note','')); if length(note)>250 then raise exception 'invalid_note'; end if;
  if op in ('approve','reject') and j.status='awaiting_approval' then
   if u=(j.rule_snapshot->>'owner')::uuid or u=(j.rule_snapshot->>'assignee')::uuid then raise exception 'independent_approval_required' using errcode='42501'; end if;
   if op='reject' and length(note)<3 then raise exception 'reason_required'; end if;
   update public.workflow_runs set status=case when op='approve' then 'queued' else 'rejected' end,approved_by=u,decision_note=note,finished_at=case when op='reject' then now() else null end where id=j.id;
  elsif op='retry' and j.status='failed' and j.attempts<3 then update public.workflow_runs set status='queued',scheduled_at=now(),finished_at=null,error_code=null where id=j.id;
  elsif op='cancel' and j.status in ('queued','awaiting_approval','failed') then update public.workflow_runs set status='cancelled',finished_at=now(),decision_note=note where id=j.id;
  else raise exception 'invalid_run_transition'; end if;
  v:=j.id;
 else raise exception 'invalid_operation'; end if;
 if op in ('edit','enable','disable','archive') then update public.workflow_runs set status='cancelled',finished_at=now(),error_code='rule_changed' where tenant_id=p_tenant_id and rule_id=v and status in ('queued','awaiting_approval','failed'); end if;
 insert into public.workflow_requests values(p_tenant_id,p_request_id,u,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v);
 perform private.log_audit_event('workflow.changed',p_tenant_id,'workflow',v::text,'success',jsonb_build_object('operation',op));
 return v;
end $$;
revoke all on function public.workflow_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.workflow_command(uuid,uuid,jsonb) to authenticated;
