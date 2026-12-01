begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select lives_ok($verify$
do $test$
declare u uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); admin_id uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); run uuid; rows jsonb; result jsonb;
begin
 begin
 insert into auth.users(id,email,aud,role) select x,x::text||'@data-test.invalid','authenticated','authenticated' from unnest(array[u,outsider,admin_id]) x;
 insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) select gen_random_uuid(),x,'totp','verified',now(),now() from unnest(array[u,admin_id]) x;
 insert into public.platform_admins(user_id) values(admin_id);
 insert into public.tenants(id,slug,name,industry,status) values(t,'data-test-'||left(t::text,8),'Synthetic import','Dental Clinic','active'),(t2,'data-test-'||left(t2::text,8),'Other synthetic tenant','Dental Clinic','active');
 insert into public.memberships(id,tenant_id,user_id) values(m,t,u);
 insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m,id,null from public.roles where tenant_id is null and key='business_admin';
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','aal','aal2')::text,true);
 execute 'set local role authenticated';
 rows:='[{"name":"Synthetic one","phone":"03001234567","email":""},{"name":"Synthetic two","phone":"+923001234568","email":"test@example.invalid"}]';
 result:=public.data_import_preview(t,rows);
 if result->0->>'status'<>'ready' or result->1->>'status'<>'ready' then raise exception 'preview failed: %',result;end if;
 if exists(select 1 from public.customers where tenant_id=t) then raise exception 'preview wrote data';end if;
 result:=public.data_import_preview(t,rows||jsonb_build_array(rows->0));
 if result->2->>'status'<>'duplicate_in_file' then raise exception 'duplicate normalization failed';end if;
 begin perform public.data_import_commit(t,gen_random_uuid(),rows||jsonb_build_array(rows->0));raise exception 'invalid batch accepted';exception when sqlstate 'P0001' then if sqlerrm<>'batch_invalid' then raise;end if;end;
 if exists(select 1 from public.customers where tenant_id=t) then raise exception 'invalid batch wrote data';end if;
 run:=public.data_import_commit(t,k,rows);
 if public.data_import_commit(t,k,rows)<>run then raise exception 'retry failed';end if;
 if (select count(*) from public.customers where tenant_id=t)<>2 or exists(select 1 from public.customers where tenant_id=t and marketing_opt_in) then raise exception 'import result incorrect';end if;
 if public.data_import_preview(t,rows)->0->>'status'<>'phone_exists' then raise exception 'existing duplicate missed';end if;
 perform public.data_retention_save(t,365,0);
 if public.data_retention_preview(t)->>'candidates'<>'0' then raise exception 'recent customers eligible';end if;
 execute 'reset role';
 update public.customers set updated_at=now()-interval '400 days' where tenant_id=t;
 execute 'set local role authenticated';
 if public.data_retention_preview(t)->>'candidates'<>'2' then raise exception 'old customers not counted';end if;
 begin perform public.data_platform_metrics(30);raise exception 'tenant platform metrics accepted';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','aal','aal1')::text,true);
 if exists(select 1 from public.data_import_runs where tenant_id=t) then raise exception 'import history leaked';end if;
 begin perform public.data_import_preview(t,rows);raise exception 'cross tenant preview accepted';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated','aal','aal2')::text,true);
 result:=public.data_platform_metrics(30);
 if (result->>'businesses')::int<2 or not (result ? 'daily') then raise exception 'platform metrics incomplete';end if;
 execute 'reset role';
 raise exception using errcode='PT999',message='rollback data fixture';
 exception when sqlstate 'PT999' then if sqlerrm<>'rollback data fixture' then raise;end if;
 end;
end $test$;
$verify$, 'Customer import validation, atomicity, retry, retention preview and platform authorization');
select * from finish();
rollback;
