begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select lives_ok($verify$
do $test$
declare
 u uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); m uuid:=gen_random_uuid();
 s uuid; k uuid:=gen_random_uuid(); payload jsonb; next_run timestamptz; msg uuid; dispatched int;
begin
 begin
  insert into auth.users(id,email,aud,role,email_confirmed_at) values(u,u::text||'@report-test.invalid','authenticated','authenticated',now()),(outsider,outsider::text||'@report-test.invalid','authenticated','authenticated',now());
  insert into public.tenants(id,slug,name,industry,status) values(t,'schedule-test-'||left(t::text,8),'Synthetic schedule test','Dental Clinic','active');
  insert into public.branches(id,tenant_id,name,city,status) values(b,t,'Synthetic branch','Lahore','active');
  insert into public.memberships(id,tenant_id,user_id) values(m,t,u);
  insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m,id,null from public.roles where tenant_id is null and key='business_admin';
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','aal','aal2')::text,true);
  execute 'set local role authenticated';
  payload:=jsonb_build_object('op','create','frequency','daily','branchId',b,'timeZone','Asia/Karachi','localTime','10:15');
  s:=public.report_schedule_command(t,k,payload);
  if public.report_schedule_command(t,k,payload)<>s or (select count(*) from public.report_schedules where tenant_id=t)<>1 then raise exception 'idempotency failed'; end if;
  select next_run_at into next_run from public.report_schedules where id=s;
  if next_run<=now() or (next_run at time zone 'Asia/Karachi')::time<>'10:15'::time then raise exception 'local time calculation failed'; end if;
  perform public.report_schedule_command(t,gen_random_uuid(),jsonb_build_object('op','pause','scheduleId',s,'version',1));
  if (select active from public.report_schedules where id=s) then raise exception 'pause failed'; end if;
  perform public.report_schedule_command(t,gen_random_uuid(),jsonb_build_object('op','resume','scheduleId',s,'version',2));
  perform public.report_schedule_command(t,gen_random_uuid(),payload||jsonb_build_object('op','edit','scheduleId',s,'version',3,'frequency','weekly','dayOfWeek',3));
  if extract(isodow from ((select next_run_at from public.report_schedules where id=s) at time zone 'Asia/Karachi'))<>3 then raise exception 'weekly schedule failed'; end if;
  perform public.report_schedule_command(t,gen_random_uuid(),payload||jsonb_build_object('op','edit','scheduleId',s,'version',4,'frequency','monthly','dayOfMonth',15));
  if extract(day from ((select next_run_at from public.report_schedules where id=s) at time zone 'Asia/Karachi'))<>15 then raise exception 'monthly schedule failed'; end if;
  begin perform public.report_dispatch_due(1); raise exception 'user worker access accepted'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','aal','aal2')::text,true);
  if exists(select 1 from public.report_schedules where tenant_id=t) then raise exception 'outsider read accepted'; end if;
  execute 'reset role';
  if exists(select 1 from public.report_schedules where tenant_id<>t and active and next_run_at<=now()) then raise exception 'test blocked by existing due schedules'; end if;
  update public.report_schedules set next_run_at=now()-interval '2 minutes' where id=s;
  dispatched:=public.report_dispatch_due(1);
  if dispatched<>1 then raise exception 'dispatch failed'; end if;
  select message_id into msg from public.report_schedule_runs where schedule_id=s;
  if msg is null or not exists(select 1 from public.email_messages where id=msg and recipient_user_id=u and status='queued') then raise exception 'email outbox missing'; end if;
  if public.report_dispatch_due(1)<>0 then raise exception 'duplicate dispatch'; end if;
  if not exists(select 1 from private.email_payloads where message_id=msg and variables->>'reportPath' like '/app/%/analytics?from=%') then raise exception 'report link missing'; end if;
  update public.report_schedules set next_run_at=now()-interval '1 minute' where id=s;
  update public.memberships set status='suspended' where id=m;
  if private.report_schedule_eligible(t,u,b) then raise exception 'suspended member still eligible'; end if;
  dispatched:=public.report_dispatch_due(1);
  if dispatched<>1 then raise exception 'revoked dispatch count %',dispatched; end if;
  if not exists(select 1 from public.report_schedule_runs where schedule_id=s and outcome='access_revoked') then raise exception 'revoked access not blocked'; end if;
  raise exception using errcode='PT999',message='rollback synthetic report schedules';
 exception when sqlstate 'PT999' then if sqlerrm<>'rollback synthetic report schedules' then raise; end if;
 end;
end $test$;
$verify$, 'Schedule lifecycle, email queue, deduplication and revoked access');
select * from finish();
rollback;
