-- FEAT-018b: opt-in test-account provisioning. Disabled by default in every environment.
-- Only active AAL2 platform admins can assign synthetic Auth users with verified,
-- non-user-editable app_metadata.is_demo. No end-user can grant a role with this function.
insert into private.app_settings(key,value)
  values('demo_provisioning_enabled','false'::jsonb)
  on conflict(key) do nothing;

create function public.platform_assign_demo_user(
  p_user_id uuid, p_tenant_slug text, p_role_key text, p_branch_name text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  v_tenant public.tenants;
  v_role public.roles;
  v_branch public.branches;
  v_user auth.users;
  v_member uuid;
begin
  if auth.uid() is null or not private.is_platform_admin()
     or not private.mfa_satisfied() then
    raise exception 'forbidden' using errcode='P0001'; end if;
  if coalesce((select value::text='true' from private.app_settings
               where key='demo_provisioning_enabled'),false) is not true then
    raise exception 'demo_disabled' using errcode='P0001'; end if;
  if not private.rate_limit_hit('platform.demo:'||auth.uid()::text,30,3600) then
    raise exception 'rate_limited' using errcode='P0001'; end if;
  select * into v_user from auth.users
    where id=p_user_id and email_confirmed_at is not null
      and raw_app_meta_data->>'is_demo'='true'
      and email ~* '^[a-z0-9._+%-]+@[a-z0-9.-]+\.test$'
      and deleted_at is null;
  if v_user.id is null then raise exception 'invalid_demo_user' using errcode='P0001'; end if;
  select * into v_tenant from public.tenants where slug=p_tenant_slug
    and status in ('trial','active') for update;
  if v_tenant.id is null then raise exception 'invalid_tenant' using errcode='P0001'; end if;
  select * into v_role from public.roles where tenant_id is null and key=p_role_key
    and key in ('business_admin','branch_manager','receptionist','cashier',
                'service_provider','mobile_booking_agent')
    and status='active';
  if v_role.id is null then raise exception 'invalid_role' using errcode='P0001'; end if;
  if v_role.scope='branch' then
    select * into v_branch from public.branches
      where tenant_id=v_tenant.id and name=p_branch_name and status='active';
    if v_branch.id is null then raise exception 'invalid_branch' using errcode='P0001'; end if;
  elsif p_branch_name is not null then
    raise exception 'invalid_branch' using errcode='P0001';
  end if;
  if (select count(*) from public.memberships m join auth.users u on u.id=m.user_id
      where m.tenant_id=v_tenant.id and u.raw_app_meta_data->>'is_demo'='true') >= 20 then
    raise exception 'demo_limit' using errcode='P0001'; end if;
  select id into v_member from public.memberships m
    where m.user_id=v_user.id and m.tenant_id=v_tenant.id;
  if v_member is not null then
    if exists (select 1 from public.membership_roles mr
               where mr.membership_id=v_member and mr.role_id=v_role.id
                 and mr.branch_id is not distinct from v_branch.id)
       and exists(select 1 from public.memberships m
                  where m.id=v_member and m.status='active') then
      return v_member; -- idempotent; permits rotating only this synthetic account's password
    end if;
    raise exception 'already_member' using errcode='P0001';
  end if;
  insert into public.memberships (tenant_id,user_id,status,activated_at)
     values (v_tenant.id,v_user.id,'active',now()) returning id into v_member;
  insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id,assigned_by)
     values (v_tenant.id,v_member,v_role.id,v_branch.id,auth.uid());
  perform private.log_audit_event('platform.demo_user.created',v_tenant.id,'user',
    v_user.id::text,'success',jsonb_build_object('role',v_role.key,'branch',p_branch_name));
  return v_member;
end;
$$;
revoke all on function public.platform_assign_demo_user(uuid,text,text,text) from public,anon;
grant execute on function public.platform_assign_demo_user(uuid,text,text,text) to authenticated;
comment on function public.platform_assign_demo_user(uuid,text,text,text)
  is 'Staging-only verified platform admin assigns pre-created synthetic test user to a pre-existing tenant role; disabled by default.';
