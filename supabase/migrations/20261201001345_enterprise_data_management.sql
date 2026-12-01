-- Data operations deliberately reuse the existing customer write and export authorization.
create table public.data_import_runs(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),actor_id uuid not null references auth.users(id),
 request_id uuid not null,fingerprint text not null,row_count int not null check(row_count between 1 and 50),created_at timestamptz not null default now(),
 unique(tenant_id,actor_id,request_id)
);
create table public.data_retention_policies(
 tenant_id uuid primary key references public.tenants(id),inactive_days int not null check(inactive_days between 90 and 3650),
 version int not null default 1,updated_by uuid not null references auth.users(id),updated_at timestamptz not null default now()
);
alter table public.data_import_runs enable row level security;
alter table public.data_retention_policies enable row level security;
revoke all on public.data_import_runs,public.data_retention_policies from public,anon,authenticated;
grant select on public.data_import_runs,public.data_retention_policies to authenticated;
create policy data_runs_read on public.data_import_runs for select to authenticated using(private.mfa_satisfied() and tenant_id in (select private.org_tenant_ids_with_permission('settings.manage')));
create policy data_policy_read on public.data_retention_policies for select to authenticated using(private.mfa_satisfied() and tenant_id in (select private.org_tenant_ids_with_permission('settings.manage')));
create function private.data_admin(t uuid,perm text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and private.session_aal()='aal2' and private.has_verified_factor() and private.holds_org_permission(t,'settings.manage') and private.holds_org_permission(t,perm);
$$;
revoke all on function private.data_admin(uuid,text) from public,anon,authenticated;
create function private.data_import_validate(t uuid,rows jsonb) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare item jsonb; idx int:=0; phone text; name text; email text; seen text[]:='{}'; code text; result jsonb:='[]';
begin
 if jsonb_typeof(rows) is distinct from 'array' or jsonb_array_length(rows) not between 1 and 50 or octet_length(rows::text)>60000 then raise exception 'invalid_batch';end if;
 for item in select value from jsonb_array_elements(rows) loop
 idx:=idx+1;code:='ready';
 phone:=private.normalize_pk_phone(item->>'phone');name:=regexp_replace(btrim(coalesce(item->>'name','')),'\s+',' ','g');email:=nullif(lower(btrim(coalesce(item->>'email',''))),'');
 if jsonb_typeof(item) is distinct from 'object' or phone is null or length(name) not between 2 and 120 then code:='invalid_fields';
 else
 begin perform private.customer_validate(t,name,email,'standard','{}',null,null);
 exception when others then code:='invalid_fields';end;
 if code='ready' then
 if phone=any(seen) then code:='duplicate_in_file';
 elsif exists(select 1 from public.customers c where c.tenant_id=t and c.phone_e164=phone) then code:='phone_exists';end if;
 end if;
 end if;
 if phone is not null then seen:=array_append(seen,phone);end if;
 result:=result||jsonb_build_array(jsonb_build_object('row',idx,'status',code));
 end loop;
 return result;
end $$;
revoke all on function private.data_import_validate(uuid,jsonb) from public,anon,authenticated;
create function public.data_import_preview(p_tenant_id uuid,p_rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not private.data_admin(p_tenant_id,'customer.create') or not private.holds_org_permission(p_tenant_id,'customer.view') then raise exception 'forbidden' using errcode='42501';end if;
 if not private.rate_limit_hit('data.preview:'||auth.uid()::text,20,3600) then raise exception 'rate_limited';end if;
 return private.data_import_validate(p_tenant_id,p_rows);
end $$;
revoke all on function public.data_import_preview(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.data_import_preview(uuid,jsonb) to authenticated;
create function public.data_import_commit(p_tenant_id uuid,p_request_id uuid,p_rows jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); prior public.data_import_runs%rowtype; validation jsonb; row_item jsonb; out jsonb; v uuid; phone text;
begin
 if not private.data_admin(p_tenant_id,'customer.create') or not private.holds_org_permission(p_tenant_id,'customer.view') then raise exception 'forbidden' using errcode='42501';end if;
 if p_request_id is null or p_rows is null then raise exception 'invalid_batch';end if;
 perform pg_advisory_xact_lock(hashtextextended('data.import:'||p_tenant_id::text,0));
 select * into prior from public.data_import_runs where tenant_id=p_tenant_id and actor_id=u and request_id=p_request_id;
 if found then if prior.fingerprint<>encode(extensions.digest(p_rows::text,'sha256'),'hex') then raise exception 'idempotency_conflict';end if;return prior.id;end if;
 if not private.rate_limit_hit('data.commit:'||u::text,4,3600) then raise exception 'rate_limited';end if;
 validation:=private.data_import_validate(p_tenant_id,p_rows);
 if exists(select 1 from jsonb_array_elements(validation) x where x->>'status'<>'ready') then raise exception 'batch_invalid';end if;
 -- Consistent lock order for concurrent manual customer creation.
 for row_item in select value from jsonb_array_elements(p_rows) order by private.normalize_pk_phone(value->>'phone') loop
 out:=public.create_customer(p_tenant_id,row_item->>'name',row_item->>'phone',nullif(row_item->>'email',''),'standard','{}',null,false,null,false);
 if out->>'status' is distinct from 'created' then raise exception 'batch_conflict';end if;
 end loop;
 insert into public.data_import_runs(tenant_id,actor_id,request_id,fingerprint,row_count) values(p_tenant_id,u,p_request_id,encode(extensions.digest(p_rows::text,'sha256'),'hex'),jsonb_array_length(p_rows)) returning id into v;
 perform private.log_audit_event('data.imported',p_tenant_id,'data_import',v::text,'success',jsonb_build_object('rows',jsonb_array_length(p_rows)));
 return v;
end $$;
revoke all on function public.data_import_commit(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.data_import_commit(uuid,uuid,jsonb) to authenticated;
create function public.data_retention_save(p_tenant_id uuid,p_days int,p_version int) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not private.data_admin(p_tenant_id,'customer.update') then raise exception 'forbidden' using errcode='42501';end if;
 if not private.rate_limit_hit('data.retention:'||auth.uid()::text,20,3600) then raise exception 'rate_limited';end if;
 if p_days is null or p_days not between 90 and 3650 then raise exception 'invalid_days';end if;
 perform pg_advisory_xact_lock(hashtextextended('data.retention:'||p_tenant_id::text,0));
 if coalesce((select version from public.data_retention_policies where tenant_id=p_tenant_id),0) is distinct from p_version then raise exception 'stale_policy';end if;
 insert into public.data_retention_policies(tenant_id,inactive_days,updated_by) values(p_tenant_id,p_days,auth.uid()) on conflict(tenant_id) do update set inactive_days=excluded.inactive_days,updated_by=auth.uid(),version=data_retention_policies.version+1,updated_at=now();
 perform private.log_audit_event('data.retention_configured',p_tenant_id,'data_retention',p_tenant_id::text,'success',jsonb_build_object('days',p_days));
 return true;
end $$;
revoke all on function public.data_retention_save(uuid,int,int) from public,anon,authenticated;
grant execute on function public.data_retention_save(uuid,int,int) to authenticated;
create function public.data_retention_preview(p_tenant_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare days int; result jsonb;
begin
 if not private.data_admin(p_tenant_id,'customer.view') then raise exception 'forbidden' using errcode='42501';end if;
 if not private.rate_limit_hit('data.retention.preview:'||auth.uid()::text,30,3600) then raise exception 'rate_limited';end if;
 select inactive_days into days from public.data_retention_policies where tenant_id=p_tenant_id;
 if days is null then return jsonb_build_object('configured',false,'candidates',0);end if;
 select jsonb_build_object('configured',true,'candidates',count(*)) into result from public.customers c where c.tenant_id=p_tenant_id and c.status='active' and c.updated_at<now()-make_interval(days=>days) and not exists(select 1 from public.appointments a where a.tenant_id=c.tenant_id and a.customer_id=c.id and (a.starts_at>=now()-make_interval(days=>days) or a.status in ('confirmed','checked_in','in_service')));
 return result;
end $$;
revoke all on function public.data_retention_preview(uuid) from public,anon,authenticated;
grant execute on function public.data_retention_preview(uuid) to authenticated;
-- Platform-only aggregates; never return customer or employee identities.
create function public.data_platform_metrics(p_days int default 30) returns jsonb language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz; result jsonb; optional jsonb:='{}';
begin
 if not private.is_platform_admin() then raise exception 'forbidden' using errcode='42501';end if;
 if p_days is null or p_days not in (7,30,90) then raise exception 'invalid_period';end if;
 if not private.rate_limit_hit('data.platform:'||auth.uid()::text,120,3600) then raise exception 'rate_limited';end if;
 cutoff:=now()-make_interval(days=>p_days);
 select jsonb_build_object('businesses',(select count(*) from public.tenants),'active_businesses',(select count(*) from public.tenants where status='active'),'trial_businesses',(select count(*) from public.tenants where status='trial'),'new_businesses',(select count(*) from public.tenants where created_at>=cutoff),'active_branches',(select count(*) from public.branches where status='active'),'active_members',(select count(*) from public.memberships where status='active'),'bookings',(select count(*) from public.appointments where created_at>=cutoff),'booking_active_businesses',(select count(distinct tenant_id) from public.appointments where created_at>=cutoff),'prior_booking_active_businesses',(select count(distinct tenant_id) from public.appointments where created_at>=cutoff-make_interval(days=>p_days) and created_at<cutoff),'repeat_booking_businesses',(select count(*) from (select tenant_id from public.appointments where created_at>=cutoff group by tenant_id intersect select tenant_id from public.appointments where created_at>=cutoff-make_interval(days=>p_days) and created_at<cutoff group by tenant_id) x),
 'industries',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select industry,count(*) as businesses from public.tenants group by industry order by count(*) desc,industry limit 100) x),
 'daily',(select coalesce(jsonb_agg(to_jsonb(x) order by day),'[]') from (select (created_at at time zone 'Asia/Karachi')::date as day,count(*) as bookings from public.appointments where created_at>=cutoff group by 1) x),
 'usage',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select t.id,t.name,t.status,(select count(*) from public.branches b where b.tenant_id=t.id and b.status='active') branches,(select count(*) from public.memberships m where m.tenant_id=t.id and m.status='active') members,(select count(*) from public.appointments a where a.tenant_id=t.id and a.created_at>=cutoff) bookings from public.tenants t order by bookings desc,t.id limit 100) x),
 'email_queue',(select count(*) from public.email_messages where status in ('queued','pending')),'email_failed',(select count(*) from public.email_messages where status='failed' and created_at>=cutoff)) into result;
 if to_regclass('public.workflow_runs') is not null then execute 'select jsonb_build_object(''workflow_failed'',count(*) filter(where status=''failed''),''workflow_queued'',count(*) filter(where status=''queued'')) from public.workflow_runs' into optional;end if;
 return result||optional;
end $$;
revoke all on function public.data_platform_metrics(int) from public,anon,authenticated;
grant execute on function public.data_platform_metrics(int) to authenticated;
