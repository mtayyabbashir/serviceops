-- Branch-scoped tasks, own work queue and maker/checker completion approval.
create table public.work_tasks (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null,
 branch_id uuid not null,
 title text not null check(length(btrim(title)) between 1 and 150),
 description text not null default '' check(length(description)<=2000),
 assignee_id uuid not null references auth.users(id),
 priority text not null check(priority in ('low','medium','high','urgent')),
 due_at timestamptz not null,
 requires_approval boolean not null default false,
 status text not null default 'open' check(status in ('open','in_progress','pending_approval','completed','cancelled')),
 version integer not null default 1,
 created_by uuid not null references auth.users(id),
 submitted_by uuid references auth.users(id),
 submitted_at timestamptz,
 completed_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(tenant_id,branch_id) references public.branches(tenant_id,id),
 unique(tenant_id,branch_id,id)
);
create table public.work_task_events (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null,
 branch_id uuid not null,
 task_id uuid not null,
 actor_id uuid not null references auth.users(id),
 action text not null check(action in ('create','edit','start','submit','approve','reject','cancel','reopen','comment')),
 note text not null default '' check(length(note)<=1000),
 created_at timestamptz not null default now(),
 foreign key(tenant_id,branch_id,task_id) references public.work_tasks(tenant_id,branch_id,id)
);
create table public.work_task_requests (
 tenant_id uuid not null references public.tenants(id),
 request_id uuid not null,
 actor_id uuid not null references auth.users(id),
 payload_hash text not null,
 result uuid not null,
 primary key(tenant_id,request_id)
);
alter table public.work_tasks enable row level security;
alter table public.work_task_events enable row level security;
alter table public.work_task_requests enable row level security;
revoke all on public.work_tasks,public.work_task_events,public.work_task_requests from public,anon,authenticated;
grant select on public.work_tasks,public.work_task_events to authenticated;
create policy task_read on public.work_tasks for select to authenticated using (
 (select private.mfa_satisfied()) and (private.has_branch_permission(tenant_id,branch_id,'task.manage') or
 (assignee_id=(select auth.uid()) and private.has_branch_permission(tenant_id,branch_id,'task.view_own')))
);
create policy task_events_read on public.work_task_events for select to authenticated using (
 exists(select 1 from public.work_tasks t where t.id=task_id and t.tenant_id=work_task_events.tenant_id and t.branch_id=work_task_events.branch_id)
);
create index work_tasks_branch_due on public.work_tasks(tenant_id,branch_id,status,due_at);
create index work_tasks_own_due on public.work_tasks(assignee_id,tenant_id,status,due_at);
create index work_task_events_task on public.work_task_events(task_id,created_at desc);

-- This internal lookup deliberately checks the target member's actual active branch grants,
-- not the caller's grants. No user PII other than display name is returned.
create function private.task_eligible(p_tenant uuid,p_branch uuid,p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(
 select 1 from public.memberships m
 join public.membership_roles mr on mr.membership_id=m.id and mr.tenant_id=m.tenant_id
 join public.roles r on r.id=mr.role_id and r.status='active'
 join public.role_permissions rp on rp.role_id=r.id and rp.permission_code in ('task.view_own','task.manage')
 join public.branches b on b.id=p_branch and b.tenant_id=m.tenant_id and b.status='active'
 where m.tenant_id=p_tenant and m.user_id=p_user and m.status='active' and (mr.branch_id=p_branch or (mr.branch_id is null and r.scope='organization'))
 );
$$;
revoke all on function private.task_eligible(uuid,uuid,uuid) from public,anon,authenticated;
create function public.task_assignees(p_tenant_id uuid,p_branch_id uuid)
returns table(user_id uuid,display_name text)
language sql stable security definer set search_path='' as $$
 select distinct m.user_id,coalesce(nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),''),'Team member')
 from public.memberships m left join public.profiles p on p.id=m.user_id
 where auth.uid() is not null and private.mfa_satisfied() and private.has_branch_permission(p_tenant_id,p_branch_id,'task.manage')
 and m.tenant_id=p_tenant_id and private.task_eligible(p_tenant_id,p_branch_id,m.user_id);
$$;
revoke all on function public.task_assignees(uuid,uuid) from public,anon,authenticated;
grant execute on function public.task_assignees(uuid,uuid) to authenticated;

create function public.task_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 u uuid:=auth.uid();
 op text:=p_payload->>'op';
 t public.work_tasks%rowtype;
 prior public.work_task_requests%rowtype;
 b uuid; a uuid; v_id uuid; manager boolean; own boolean;
 note text:=btrim(coalesce(p_payload->>'note',''));
 due timestamptz;
begin
 if u is null or not coalesce(private.mfa_satisfied(),false) or not (private.has_permission(p_tenant_id,'task.manage') or private.has_permission(p_tenant_id,'task.view_own')) then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>7000 or length(note)>1000 then raise exception 'invalid_task_command'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text||p_request_id::text,0));
 select * into prior from public.work_task_requests where tenant_id=p_tenant_id and request_id=p_request_id;
 if found then
  if prior.actor_id<>u or prior.payload_hash<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict'; end if;
  if not exists(select 1 from public.work_tasks wt where wt.id=prior.result and wt.tenant_id=p_tenant_id and (private.has_branch_permission(p_tenant_id,wt.branch_id,'task.manage') or (wt.assignee_id=u and private.has_branch_permission(p_tenant_id,wt.branch_id,'task.view_own')))) then raise exception 'forbidden' using errcode='42501'; end if;
  return prior.result;
 end if;
 if not private.rate_limit_hit('task.command:'||u::text,200,3600) then raise exception 'rate_limited'; end if;
 if op='create' then
  b:=(p_payload->>'branchId')::uuid;
  if not private.has_branch_permission(p_tenant_id,b,'task.manage') then raise exception 'forbidden' using errcode='42501'; end if;
  a:=(p_payload->>'assigneeId')::uuid;
  due:=(p_payload->>'dueAt')::timestamptz;
  if not private.task_eligible(p_tenant_id,b,a) then raise exception 'invalid_assignee'; end if;
  if due is null or due<now()-interval '1 minute' or due>now()+interval '366 days' then raise exception 'invalid_due'; end if;
  insert into public.work_tasks(tenant_id,branch_id,title,description,assignee_id,priority,due_at,requires_approval,created_by)
  values(p_tenant_id,b,btrim(p_payload->>'title'),btrim(coalesce(p_payload->>'description','')),a,p_payload->>'priority',due,coalesce((p_payload->>'requiresApproval')::boolean,false),u) returning id into v_id;
 else
  select * into t from public.work_tasks where tenant_id=p_tenant_id and id=(p_payload->>'taskId')::uuid for update;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  b:=t.branch_id; v_id:=t.id;
  manager:=private.has_branch_permission(p_tenant_id,b,'task.manage');
  own:=t.assignee_id=u and private.has_branch_permission(p_tenant_id,b,'task.view_own');
  if not(manager or own) then raise exception 'forbidden' using errcode='42501'; end if;
  if op<>'comment' and t.version is distinct from (p_payload->>'version')::int then raise exception 'stale_task'; end if;
  if op='edit' and manager and t.status in ('open','in_progress') then
   a:=(p_payload->>'assigneeId')::uuid; due:=(p_payload->>'dueAt')::timestamptz;
   if not private.task_eligible(p_tenant_id,b,a) then raise exception 'invalid_assignee'; end if;
   if due is null or (due is distinct from t.due_at and (due<now()-interval '1 minute' or due>now()+interval '366 days')) then raise exception 'invalid_due'; end if;
   update public.work_tasks set title=btrim(p_payload->>'title'),description=btrim(coalesce(p_payload->>'description','')),assignee_id=a,priority=p_payload->>'priority',due_at=due,requires_approval=coalesce((p_payload->>'requiresApproval')::boolean,false),status=case when a<>t.assignee_id then 'open' else t.status end,version=version+1,updated_at=now() where id=v_id;
  elsif op='start' and (own or (manager and t.assignee_id=u)) and t.status='open' then
   update public.work_tasks set status='in_progress',version=version+1,updated_at=now() where id=v_id;
  elsif op='submit' and (own or (manager and t.assignee_id=u)) and t.status in ('open','in_progress') then
   update public.work_tasks set status=case when requires_approval then 'pending_approval' else 'completed' end,
   submitted_by=u,submitted_at=now(),completed_at=case when requires_approval then null else now() end,version=version+1,updated_at=now() where id=v_id;
  elsif op in ('approve','reject') and manager and t.status='pending_approval' then
   if u=t.submitted_by or u=t.assignee_id then raise exception 'self_approval_forbidden' using errcode='42501'; end if;
   if op='reject' and length(note)<3 then raise exception 'reason_required'; end if;
   update public.work_tasks set status=case when op='approve' then 'completed' else 'in_progress' end,
    completed_at=case when op='approve' then now() else null end,version=version+1,updated_at=now() where id=v_id;
  elsif op='cancel' and manager and t.status in ('open','in_progress','pending_approval') then
   if length(note)<3 then raise exception 'reason_required'; end if;
   update public.work_tasks set status='cancelled',version=version+1,updated_at=now() where id=v_id;
  elsif op='reopen' and manager and t.status in ('completed','cancelled') then
   if length(note)<3 or not private.task_eligible(p_tenant_id,b,t.assignee_id) then raise exception 'reason_or_assignee_invalid'; end if;
   update public.work_tasks set status='open',submitted_by=null,submitted_at=null,completed_at=null,version=version+1,updated_at=now() where id=v_id;
  elsif op='comment' and length(note)>0 then null;
  else raise exception 'invalid_task_transition';
  end if;
 end if;
 insert into public.work_task_events(tenant_id,branch_id,task_id,actor_id,action,note) values(p_tenant_id,b,v_id,u,op,note);
 insert into public.work_task_requests(tenant_id,request_id,actor_id,payload_hash,result) values(p_tenant_id,p_request_id,u,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v_id);
 perform private.log_audit_event('task.changed',p_tenant_id,'task',v_id::text,'success',jsonb_build_object('operation',op,'branch_id',b));
 return v_id;
end $$;
revoke all on function public.task_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.task_command(uuid,uuid,jsonb) to authenticated;
create function public.task_summary(p_tenant_id uuid)
returns table(open_tasks bigint,overdue bigint,pending_approval bigint,completed bigint)
language sql stable security invoker set search_path='' as $$
 select count(*) filter(where status in ('open','in_progress')),
 count(*) filter(where status in ('open','in_progress','pending_approval') and due_at<now()),
 count(*) filter(where status='pending_approval'),count(*) filter(where status='completed')
 from public.work_tasks where tenant_id=p_tenant_id;
$$;
revoke all on function public.task_summary(uuid) from public,anon,authenticated;
grant execute on function public.task_summary(uuid) to authenticated;
