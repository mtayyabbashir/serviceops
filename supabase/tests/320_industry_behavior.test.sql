begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select lives_ok($verify$
do $test$
declare
 u uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); cat uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid();
 a uuid; a2 uuid; k uuid:=gen_random_uuid(); payload jsonb; dt timestamptz:=now()+interval '3 days'; n int;
begin
 begin
 insert into auth.users(id,email,aud,role) select x,x::text||'@industry-test.invalid','authenticated','authenticated' from unnest(array[u,other]) x;
 insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values(gen_random_uuid(),u,'totp','verified',now(),now());
 insert into public.tenants(id,slug,name,industry,status) values(t,'industry-test-'||left(t::text,8),'Synthetic industry','Dental Clinic','active'),(t2,'industry-test-'||left(t2::text,8),'Other synthetic industry','Dental Clinic','active');
 insert into public.branches(id,tenant_id,name,city,status) values(b,t,'Test branch','Lahore','active');
 insert into public.memberships(id,tenant_id,user_id) values(m,t,u),(m2,t2,other);
 insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m,id,null from public.roles where tenant_id is null and key='business_admin';
 insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t2,m2,id,null from public.roles where tenant_id is null and key='business_admin';
 insert into public.customers(id,tenant_id,full_name,phone_e164) values(c,t,'Synthetic customer','+923001234567');
 insert into public.service_categories(id,tenant_id,name) values(cat,t,'Test category');
 insert into public.services(id,tenant_id,category_id,name,duration_minutes,price_paisa) values(s,t,cat,'Test service',30,500000);
 insert into public.service_branches(tenant_id,service_id,branch_id) values(t,s,b);
 insert into public.staff_profiles(id,tenant_id,display_name,bookable) values(staff,t,'Test provider',true);
 insert into public.staff_branches(tenant_id,staff_id,branch_id) values(t,staff,b);
 -- Existing booking has no checklist and remains unchanged when pack enabled.
 insert into public.appointments(tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa,status,source,created_by) values(t,b,c,s,staff,dt,dt+interval '30 minutes',dt,dt+interval '30 minutes',500000,'confirmed','reception',u) returning id into a2;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','aal','aal2')::text,true);
 execute 'set local role authenticated';
 if (select count(*) from public.industry_packs)<>8 then raise exception 'pack library missing';end if;
 payload:=jsonb_build_object('op','configure','pack','dental','enabled',true,'customerLabel','Patient','providerLabel','Dentist','visitLabel','Visit','version',0);
 if public.industry_command(t,k,payload)<>t or public.industry_command(t,k,payload)<>t then raise exception 'config idempotency failed';end if;
 payload:=jsonb_build_object('op','service_rule','serviceId',s,'enabled',true,'noticeMinutes',120,'onlineAllowed',false,'checks',jsonb_build_array('room_ready','equipment_ready'),'version',0);
 perform public.industry_command(t,gen_random_uuid(),payload);
 begin perform public.industry_command(t,gen_random_uuid(),payload||jsonb_build_object('version',1,'checks',jsonb_build_array('facility_rules_acknowledged')));raise exception 'invalid pack check accepted';exception when sqlstate 'P0001' then if sqlerrm<>'invalid_checklist' then raise;end if;end;
 execute 'reset role';
 begin
 insert into public.appointments(tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa,status,source,created_by) values(t,b,c,s,staff,now()+interval '1 hour',now()+interval '90 minutes',now()+interval '1 hour',now()+interval '90 minutes',500000,'confirmed','reception',u);
 raise exception 'notice bypass';
 exception when sqlstate 'P0001' then if sqlerrm<>'industry_minimum_notice' then raise;end if;end;
 begin
 insert into public.appointments(tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa,status,source,created_by) values(t,b,c,s,staff,dt+interval '2 hours',dt+interval '150 minutes',dt+interval '2 hours',dt+interval '150 minutes',500000,'confirmed','online',u);
 raise exception 'online bypass';
 exception when sqlstate 'P0001' then if sqlerrm<>'industry_online_disabled' then raise;end if;end;
 insert into public.appointments(tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa,status,source,created_by) values(t,b,c,s,staff,dt+interval '3 hours',dt+interval '210 minutes',dt+interval '3 hours',dt+interval '210 minutes',500000,'confirmed','reception',u) returning id into a;
 -- Check-in is only allowed on the booking's day: move it to now, setting aside the notice rule it already passed.
 update public.industry_service_rules set minimum_notice_minutes=0 where tenant_id=t and service_id=s;
 update public.appointments set starts_at=now(),ends_at=now()+interval '30 minutes',occupied_from=now(),occupied_until=now()+interval '30 minutes' where id=a;
 update public.industry_service_rules set minimum_notice_minutes=120 where tenant_id=t and service_id=s;
 if (select count(*) from public.industry_appointment_checks where appointment_id=a)<>2 or exists(select 1 from public.industry_appointment_checks where appointment_id=a2) then raise exception 'snapshot incorrect';end if;
 execute 'set local role authenticated';
 perform public.change_appointment_status(a,'checked_in',1);
 begin perform public.change_appointment_status(a,'in_service',2);raise exception 'checklist bypass';exception when sqlstate 'P0001' then if sqlerrm<>'industry_checklist_incomplete' then raise;end if;end;
 perform public.industry_command(t,gen_random_uuid(),jsonb_build_object('op','check','appointmentId',a,'checkCode','room_ready','done',true,'version',1));
 perform public.industry_command(t,gen_random_uuid(),jsonb_build_object('op','check','appointmentId',a,'checkCode','equipment_ready','done',true,'version',1));
 perform public.change_appointment_status(a,'in_service',2);
 perform public.change_appointment_status(a,'completed',3);
 if (select status from public.appointments where id=a)<>'completed' then raise exception 'completion failed';end if;
 begin perform public.industry_command(t,gen_random_uuid(),jsonb_build_object('op','check','appointmentId',a,'checkCode','room_ready','done',false,'version',2));raise exception 'completed check editable';exception when sqlstate 'P0001' then if sqlerrm<>'checklist_locked' then raise;end if;end;
 perform public.industry_command(t,gen_random_uuid(),jsonb_build_object('op','configure','pack','salon','enabled',true,'customerLabel','Client','providerLabel','Stylist','visitLabel','Visit','version',1));
 if (select enabled from public.industry_service_rules where tenant_id=t and service_id=s) then raise exception 'old rule enabled after pack switch';end if;
 if (select count(*) from public.industry_appointment_checks where appointment_id=a and pack_code='dental')<>2 then raise exception 'historic snapshot changed';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',other,'role','authenticated','aal','aal1')::text,true);
 if exists(select 1 from public.industry_settings where tenant_id=t) or exists(select 1 from public.industry_appointment_checks where tenant_id=t) then raise exception 'tenant isolation failed';end if;
 begin perform public.industry_command(t,gen_random_uuid(),jsonb_build_object('op','check','appointmentId',a,'checkCode','room_ready','done',false,'version',2));raise exception 'cross tenant update accepted';exception when insufficient_privilege then null;end;
 execute 'reset role';
 raise exception using errcode='PT999',message='rollback industry fixture';
 exception when sqlstate 'PT999' then if sqlerrm<>'rollback industry fixture' then raise;end if;
 end;
end $test$;
$verify$, 'Industry configuration, booking policy, required checklists, lifecycle and tenant isolation');
select * from finish();
rollback;
