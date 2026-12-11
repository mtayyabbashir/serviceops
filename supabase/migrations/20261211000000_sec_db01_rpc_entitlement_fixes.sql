-- SEC-DB-01 per-RPC entitlement review (2026-12-11): fixes for the six Low findings.
--  1. create_invitation: the tenant-wide daily counter and the denial audit ran before the
--     user.invite check, so any signed-in account could use up a business's 100/day invite
--     budget and write audit rows into it. Permission is now checked first; denials are audited
--     only for the business's own members.
--  2. platform_assign_demo_user: restricted to the three synthetic staging businesses.
--  3. change_member_status: per-user rate limit (60/h), returns 'rate_limited'.
--  4. portal_admin approve: refuses a link request raised by the approver or by any member of
--     the business (any membership status), and refuses an approver who set the record's email
--     or phone in the last 30 days (separation of duties: edit the contact details or approve).
--  5. portal_admin settings: switching the portal on or off is a business-wide setting and now
--     needs settings.manage held organization-wide (docs/PERMISSIONS.md scope semantics).
--  6. saas_request_change: authorizes and rate-limits before taking the tenant row lock.

create or replace function public.create_invitation(
  p_tenant_id uuid,
  p_email text,
  p_first_name text,
  p_last_name text,
  p_role_id uuid,
  p_branch_id uuid,
  p_message text
) returns table (result text, invitation_id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_first text := private.invitation_clean_line(p_first_name, 80);
  v_last text := private.invitation_clean_line(p_last_name, 80);
  v_message text := nullif(btrim(replace(replace(coalesce(p_message, ''), E'\r\n', E'\n'), E'\r', E'\n')), '');
  v_refusal text;
  v_member text;
  v_token record;
  v_row public.invitations;
  v_stale uuid;
begin
  if v_uid is null then
    return query select 'forbidden'::text, null::uuid;
    return;
  end if;
  -- The caller's own counter covers every attempt, refusals included.
  if not private.rate_limit_hit('invite.create:' || v_uid::text, 20, 3600) then
    return query select 'rate_limited'::text, null::uuid;
    return;
  end if;
  if p_tenant_id is null or not private.has_permission(p_tenant_id, 'user.invite') then
    -- SEC-DB-01: only a business's own members leave denial rows in its audit trail.
    if p_tenant_id is not null and exists (select 1 from public.memberships m
                                           where m.tenant_id = p_tenant_id and m.user_id = v_uid) then
      perform private.invitation_audit_denied('invitation.create_denied', p_tenant_id, null, 'forbidden',
                                              jsonb_build_object('role_id', p_role_id, 'branch_id', p_branch_id));
    end if;
    return query select 'forbidden'::text, null::uuid;
    return;
  end if;
  -- The business-wide daily budget is spent only by callers allowed to invite into it.
  if not private.rate_limit_hit('invite.tenant:' || p_tenant_id::text, 100, 86400) then
    return query select 'rate_limited'::text, null::uuid;
    return;
  end if;

  if length(v_email) > 254 or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$' then
    return query select 'invalid_email'::text, null::uuid;
    return;
  end if;
  if v_first = '!' or v_last = '!' then
    return query select 'invalid_name'::text, null::uuid;
    return;
  end if;
  if v_message is not null and (length(v_message) > 500 or v_message ~ '[\x01-\x09\x0b-\x1f\x7f]') then
    return query select 'invalid_message'::text, null::uuid;
    return;
  end if;

  v_refusal := private.invitation_refusal(p_tenant_id, p_role_id, p_branch_id);
  if v_refusal is not null then
    perform private.invitation_audit_denied('invitation.create_denied', p_tenant_id, null, v_refusal,
                                            jsonb_build_object('role_id', p_role_id, 'branch_id', p_branch_id));
    return query select v_refusal, null::uuid;
    return;
  end if;

  v_member := private.membership_status_for_email(p_tenant_id, v_email);
  if v_member = 'active' then
    return query select 'already_member'::text, null::uuid;
    return;
  elsif v_member is not null then
    return query select 'member_inactive'::text, null::uuid;
    return;
  end if;

  for v_stale in
    select i.id from public.invitations i
     where i.tenant_id = p_tenant_id and i.email = v_email::extensions.citext and i.status = 'pending' and i.expires_at <= now()
     for update
  loop
    perform private.invitation_mark_expired(v_stale);
  end loop;
  if exists (select 1 from public.invitations i
              where i.tenant_id = p_tenant_id and i.email = v_email::extensions.citext and i.status = 'pending') then
    return query select 'invitation_pending'::text, null::uuid;
    return;
  end if;

  select * into v_token from private.invitation_new_token();
  begin
    insert into public.invitations (tenant_id, email, first_name, last_name, role_id, branch_id, personal_message,
                                    invited_by, last_sent_by, token_hash, expires_at)
    values (p_tenant_id, v_email, v_first, v_last, p_role_id, p_branch_id, v_message, v_uid, v_uid, v_token.token_hash,
            now() + private.invitation_ttl())
    returning * into v_row;
  exception when unique_violation then
    return query select 'invitation_pending'::text, null::uuid;  -- concurrent duplicate
    return;
  end;

  perform private.invitation_enqueue_email(v_row, v_token.token);
  perform private.log_audit_event('invitation.created', p_tenant_id, 'invitation', v_row.id::text, 'success',
    jsonb_build_object('role_id', v_row.role_id, 'branch_id', v_row.branch_id, 'expires_at', v_row.expires_at));
  return query select 'created'::text, v_row.id;
end;
$$;

-- 2. Demo accounts only ever join the synthetic staging businesses.
create or replace function public.platform_assign_demo_user(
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
    and slug in ('elmwood-dental','aura-skin','momentum-physio')  -- SEC-DB-01: synthetic businesses only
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

-- 3. change_member_status: per-user rate limit.
create or replace function public.change_member_status(
  p_tenant_id uuid, p_membership_id uuid, p_expected_version integer,
  p_status text, p_reason text
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  m public.memberships%rowtype;
  perm text;
  v_target_admin boolean;
begin
  if auth.uid() is null or private.session_aal() is distinct from 'aal2' then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active','suspended','deactivated')
     or p_reason is null or length(btrim(p_reason)) not between 3 and 250 then
    raise exception 'Invalid input' using errcode = '22023';
  end if;
  perm := case when p_status = 'suspended' then 'user.suspend' else 'user.manage' end;
  if not private.holds_org_permission(p_tenant_id, perm) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if not private.rate_limit_hit('member.status:' || auth.uid()::text, 60, 3600) then
    return 'rate_limited';
  end if;
  -- Serialize lifecycle changes within the business and recheck permission after locking.
  perform 1 from public.tenants where id = p_tenant_id for update;
  if not private.holds_org_permission(p_tenant_id, perm) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select * into m from public.memberships
    where id = p_membership_id and tenant_id = p_tenant_id for update;
  if not found or m.user_id = auth.uid() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  v_target_admin := exists (select 1 from public.membership_roles mr join public.roles r on r.id = mr.role_id
      where mr.membership_id = m.id and mr.tenant_id = m.tenant_id and r.tenant_id is null and r.key = 'business_admin');
  -- Only a Business Admin manages another Business Admin.
  if v_target_admin and not private.user_is_business_admin(auth.uid(), p_tenant_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  -- Never manage a member with privileges beyond the caller's organization-wide grant.
  if exists (select 1 from public.membership_roles mr join public.role_permissions rp on rp.role_id = mr.role_id
      where mr.membership_id = m.id and mr.tenant_id = m.tenant_id
        and rp.permission_code not in (select private.org_delegable_permissions(p_tenant_id))) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_expected_version is distinct from m.version then return 'conflict'; end if;
  if not ((m.status = 'active' and p_status in ('suspended','deactivated'))
       or (m.status = 'suspended' and p_status in ('active','deactivated'))
       or (m.status = 'deactivated' and p_status = 'active')) then return 'invalid_transition'; end if;
  -- BR-ID-05: never leave the business without an active Business Admin.
  if v_target_admin and m.status = 'active' and p_status <> 'active'
     and private.active_admin_count(p_tenant_id, m.id) = 0 then
    return 'last_admin';
  end if;
  update public.memberships set status = p_status, status_reason = btrim(p_reason),
    suspended_at = case when p_status = 'suspended' then now() else null end,
    deactivated_at = case when p_status = 'deactivated' then now() else null end,
    version = version + 1, updated_at = now()
    where id = m.id and tenant_id = m.tenant_id;
  perform private.log_audit_event('access.membership_status.changed', m.tenant_id,
    'membership', m.id::text, 'success', jsonb_build_object('before',m.status,'after',p_status));
  return 'updated';
end;
$$;

-- 4 and 5. portal_admin: org-wide settings.manage for the business-wide switch; no staff
-- self-linking through the identity review queue.
create or replace function public.portal_admin(p_tenant_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); op text:=p_payload->>'op'; r public.portal_link_requests%rowtype; c public.customers%rowtype; v uuid;
begin
 if u is null or not private.mfa_satisfied() or private.session_aal() is distinct from 'aal2' or not private.has_permission(p_tenant_id,'customer.update') then raise exception 'forbidden' using errcode='42501'; end if;
 if op='settings' and not private.holds_org_permission(p_tenant_id,'settings.manage') then raise exception 'forbidden' using errcode='42501'; end if;
 if not private.rate_limit_hit('portal.admin:'||u::text,60,3600) then raise exception 'rate_limited'; end if;
 if op='settings' then
 insert into public.portal_settings(tenant_id,enabled) values(p_tenant_id,(p_payload->>'enabled')::boolean) on conflict(tenant_id) do update set enabled=excluded.enabled,updated_at=now();
 v:=p_tenant_id;
 elsif op in ('approve','reject') then
 select * into r from public.portal_link_requests where tenant_id=p_tenant_id and id=(p_payload->>'requestId')::uuid and status='pending' for update;
 if not found then raise exception 'invalid_request'; end if;
 if op='approve' then
 if p_payload->>'verified' is distinct from 'true' then raise exception 'verify_identity_first'; end if;
 -- A staff login is never linked to a customer record through this queue, by anyone.
 if r.user_id=u or exists(select 1 from public.memberships m where m.tenant_id=p_tenant_id and m.user_id=r.user_id) then raise exception 'staff_account'; end if;
 select * into c from public.customers where tenant_id=p_tenant_id and id=(p_payload->>'customerId')::uuid and status='active' and lower(email::text)=r.email and phone_e164=r.phone for update;
 if not found or not exists(select 1 from auth.users where id=r.user_id and email_confirmed_at is not null and lower(email)=r.email) then raise exception 'identity_mismatch'; end if;
 -- Separation of duties: whoever set this record's email or phone in the last 30 days (by creating
 -- it or editing those fields) cannot also approve a login onto it; another staff member must.
 if (c.created_by=u and c.created_at>now()-interval '30 days') or exists(select 1 from public.audit_events e
     where e.tenant_id=p_tenant_id and e.action='customer.updated' and e.resource_type='customer' and e.resource_id=c.id::text
       and e.actor_user_id=u and e.occurred_at>now()-interval '30 days' and e.metadata->'fields' ?| array['email','phone']) then
   raise exception 'second_approver_required'; end if;
 insert into public.portal_accounts(tenant_id,user_id,customer_id,verified_email) values(p_tenant_id,r.user_id,c.id,r.email);
 end if;
 update public.portal_link_requests set status=case when op='approve' then 'approved' else 'rejected' end where id=r.id;
 v:=r.id;
 else raise exception 'invalid_operation'; end if;
 perform private.log_audit_event('portal.admin_changed',p_tenant_id,'portal',v::text,'success',jsonb_build_object('operation',op));
 return v;
end $$;

-- 6. saas_request_change: no tenant row lock for callers who are not its owner.
create or replace function public.saas_request_change(p_slug text,p_plan text,p_cycle text,p_version int) returns boolean language plpgsql security definer set search_path='' as $$
declare t uuid;
begin
 select id into t from public.tenants where slug=p_slug;
 if not private.saas_owner(t) then raise exception 'forbidden' using errcode='42501'; end if;
 if not private.rate_limit_hit('saas.owner:'||auth.uid()::text,20,3600) then raise exception 'rate_limited'; end if;
 perform 1 from public.tenants where id=t for update;
 if not private.saas_owner(t) then raise exception 'forbidden' using errcode='42501'; end if;
 if p_cycle not in ('monthly','annual') or not exists(select 1 from public.saas_plans where code=p_plan and active) or exists(select 1 from public.saas_invoices where tenant_id=t and status='open') then raise exception 'change_unavailable'; end if;
 update public.saas_subscriptions set requested_plan=p_plan,requested_cycle=p_cycle,version=version+1,updated_at=now() where tenant_id=t and version=p_version and state<>'cancelled' and not cancel_at_end;
 if not found then raise exception 'stale_subscription'; end if;
 perform private.log_audit_event('platform.billing.requested',t,'saas_billing',t::text,'success','{}');
 return true;
end $$;
