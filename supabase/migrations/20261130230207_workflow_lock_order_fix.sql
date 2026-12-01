create or replace function public.workflow_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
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
  if op in ('approve','retry') and not exists(select 1 from public.workflow_rules where tenant_id=p_tenant_id and id=j.rule_id and enabled and not archived and version=j.rule_version) then raise exception 'stale_rule'; end if;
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
 -- Stale queued runs cancel at execution; stale approval/retry is refused. No rule-to-run lock inversion.
 insert into public.workflow_requests values(p_tenant_id,p_request_id,u,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v);
 perform private.log_audit_event('workflow.changed',p_tenant_id,'workflow',v::text,'success',jsonb_build_object('operation',op));
 return v;
end $$;
revoke all on function public.workflow_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.workflow_command(uuid,uuid,jsonb) to authenticated;
