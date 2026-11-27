-- FEAT-018: atomic new-business onboarding with initial owner invitation.
-- Platform administrator must have a verified AAL2 session; tenants, branch and invite
-- are committed together. One-time invitation token is returned only to that verified admin.
create function public.platform_onboard_business(
  p_name text, p_slug text, p_industry text, p_plan text,
  p_branch_name text, p_branch_city text, p_branch_address text,
  p_owner_email text, p_owner_first text, p_owner_last text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := auth.uid();
  v_name text := private.clean_line(p_name);
  v_slug text := lower(btrim(coalesce(p_slug,'')));
  v_industry text := private.clean_line(p_industry);
  v_branch text := private.clean_line(p_branch_name);
  v_city text := private.clean_line(p_branch_city);
  v_address text := private.clean_line(p_branch_address);
  v_email text := lower(btrim(coalesce(p_owner_email,'')));
  v_first text := private.invitation_clean_line(p_owner_first,80);
  v_last text := private.invitation_clean_line(p_owner_last,80);
  v_tenant public.tenants;
  v_role uuid;
  v_token record;
  v_inv public.invitations;
begin
  if v_admin is null or not private.is_platform_admin()
     or not private.mfa_satisfied() then
    raise exception 'forbidden' using errcode='P0001';
  end if;
  if not private.rate_limit_hit('platform.onboard:'||v_admin::text,20,3600)
    then raise exception 'rate_limited' using errcode='P0001'; end if;
  if v_name is null or length(v_name) not between 2 and 120
     or v_slug !~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$'
     or v_industry is null or length(v_industry) not between 2 and 80
     or p_plan is null or p_plan not in ('starter','growth','enterprise')
     or v_branch is null or length(v_branch) not between 2 and 120
     or v_city is null or length(v_city) not between 2 and 80
     or (v_address is not null and length(v_address)>300)
     or v_first is null or v_first='!' or v_last is null or v_last='!'
     or length(v_email)>254
     or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$'
  then raise exception 'invalid_input' using errcode='P0001'; end if;
  if not private.invitation_valid_origin(private.invitation_origin()) then
    raise exception 'invitation_not_configured' using errcode='P0001';
  end if;
  select id into v_role from public.roles
   where tenant_id is null and key='business_admin' and status='active';
  if v_role is null then
    raise exception 'owner_role_missing' using errcode='P0001';
  end if;
  begin
    insert into public.tenants(name,slug,industry,plan,status,created_by)
    values(v_name,v_slug,v_industry,p_plan,'trial',v_admin)
    returning * into v_tenant;
  exception when unique_violation then
    raise exception 'business_exists' using errcode='P0001';
  end;
  insert into public.branches(tenant_id,name,city,address,status)
   values(v_tenant.id,v_branch,v_city,v_address,'active');
  select * into v_token from private.invitation_new_token();
  insert into public.invitations(
    tenant_id,email,first_name,last_name,role_id,branch_id,
    invited_by,token_hash,expires_at)
  values(v_tenant.id,v_email,v_first,v_last,v_role,null,
         v_admin,v_token.token_hash,now()+interval '7 days')
  returning * into v_inv;
  perform private.invitation_enqueue_email(v_inv,v_token.token);
  perform private.log_audit_event('platform.tenant.created',v_tenant.id,'tenant',
    v_tenant.id::text,'success',
    jsonb_build_object('slug',v_slug,'plan',p_plan,'branch_id',
       (select id from public.branches where tenant_id=v_tenant.id limit 1),
       'owner_invitation_id',v_inv.id));
  perform private.log_audit_event('invitation.created',v_tenant.id,'invitation',
    v_inv.id::text,'success',jsonb_build_object('role_id',v_role,'source','platform_onboarding'));
  return jsonb_build_object(
    'tenantId',v_tenant.id,
    'slug',v_tenant.slug::text,
    'invitationId',v_inv.id,
    'invitationUrl',private.invitation_origin()||'/invite/'||v_token.token);
end;
$$;
revoke all on function public.platform_onboard_business(
 text,text,text,text,text,text,text,text,text,text) from public,anon;
grant execute on function public.platform_onboard_business(
 text,text,text,text,text,text,text,text,text,text) to authenticated;
comment on function public.platform_onboard_business(text,text,text,text,text,text,text,text,text,text)
 is 'Verified platform admin creates trial tenant, first branch, and first Business Admin invitation atomically. Link returned once to authorized caller.';

-- Update the current (review-hardened) invitation acceptance function. Normal
-- invitation delegation checks remain unchanged for all other invites.
create or replace function public.accept_invitation(p_token_hash text, p_user_id uuid)
returns table (result text, tenant_slug text, membership_id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_inv public.invitations;
  v_tenant public.tenants;
  v_user auth.users;
  v_membership public.memberships;
  v_sender uuid;
  v_deny text;
  v_detail text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_user_id is null then
    return query select 'invalid'::text, null::text, null::uuid;
    return;
  end if;
  select * into v_inv from public.invitations where token_hash = decode(p_token_hash, 'hex') for update;
  if not found then
    return query select 'invalid'::text, null::text, null::uuid;
    return;
  end if;
  select * into v_tenant from public.tenants where id = v_inv.tenant_id;
  select * into v_user from auth.users where id = p_user_id;
  v_sender := coalesce(v_inv.last_sent_by, v_inv.invited_by);

  if v_inv.status = 'accepted' then
    v_deny := 'used';
  elsif v_inv.status = 'revoked' then
    v_deny := 'revoked';
  elsif v_inv.status = 'expired' then
    v_deny := 'expired';
  elsif v_inv.expires_at <= now() then
    perform private.invitation_mark_expired(v_inv.id);
    v_deny := 'expired';
  elsif v_tenant.status not in ('trial', 'active') then
    v_deny := 'unavailable';
  elsif v_user.id is null or v_user.email_confirmed_at is null or lower(v_user.email) <> v_inv.email::text then
    v_deny := 'email_mismatch';
  elsif not exists (select 1 from public.roles r where r.id = v_inv.role_id and r.status = 'active')
     or (v_inv.branch_id is not null
         and not exists (select 1 from public.branches b where b.id = v_inv.branch_id and b.status = 'active')) then
    v_deny := 'unavailable';
  else
    -- The sender must still be allowed to delegate exactly this role/branch (demotion, departure, role edits).
    v_detail := private.invitation_refusal_for_user(v_sender, v_inv.tenant_id, v_inv.role_id, v_inv.branch_id);
    if v_detail is not null and not (
      -- The very first business owner can be invited by the platform administrator
      -- who created the tenant. No ordinary platform- or staff-originated invitation
      -- acquires this exemption; the sender must still hold the active platform grant.
      v_inv.branch_id is null
      and v_sender = v_inv.invited_by
      and v_tenant.created_by = v_sender
      and exists (select 1 from public.platform_admins pa
                  where pa.user_id = v_sender and pa.revoked_at is null)
      and exists (select 1 from public.roles r
                  where r.id = v_inv.role_id and r.tenant_id is null
                    and r.key = 'business_admin' and r.status = 'active')
    ) then
      v_deny := 'inviter_no_longer_authorised';
    end if;
  end if;

  if v_deny is null then
    select * into v_membership from public.memberships m where m.tenant_id = v_inv.tenant_id and m.user_id = p_user_id;
    if found and v_membership.status <> 'active' then
      v_deny := 'membership_inactive';
    end if;
  end if;

  if v_deny is not null then
    perform private.log_audit_event('invitation.accept_denied', v_inv.tenant_id, 'invitation', v_inv.id::text, 'denied',
                                    jsonb_strip_nulls(jsonb_build_object('reason', v_deny, 'sender_refusal', v_detail)),
                                    null, 'user', p_user_id);
    return query select v_deny, null::text, null::uuid;
    return;
  end if;

  if v_membership.id is not null then
    update public.invitations set status = 'accepted', accepted_at = now(), accepted_by = p_user_id,
           membership_id = v_membership.id
     where id = v_inv.id;
    perform private.log_audit_event('invitation.accepted', v_inv.tenant_id, 'invitation', v_inv.id::text, 'success',
                                    jsonb_build_object('membership_id', v_membership.id, 'already_member', true),
                                    null, 'user', p_user_id);
    return query select 'already_member'::text, v_tenant.slug::text, v_membership.id;
    return;
  end if;

  insert into public.memberships (tenant_id, user_id, status, invitation_id, activated_at)
  values (v_inv.tenant_id, p_user_id, 'active', v_inv.id, now())
  returning * into v_membership;
  insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id, assigned_by)
  values (v_inv.tenant_id, v_membership.id, v_inv.role_id, v_inv.branch_id, v_sender);
  update public.invitations set status = 'accepted', accepted_at = now(), accepted_by = p_user_id,
         membership_id = v_membership.id
   where id = v_inv.id;
  update public.profiles
     set first_name = coalesce(first_name, v_inv.first_name), last_name = coalesce(last_name, v_inv.last_name)
   where id = p_user_id and (first_name is null or last_name is null);
  perform private.log_audit_event('invitation.accepted', v_inv.tenant_id, 'invitation', v_inv.id::text, 'success',
                                  jsonb_build_object('membership_id', v_membership.id, 'role_id', v_inv.role_id,
                                                     'branch_id', v_inv.branch_id, 'sender', v_sender),
                                  null, 'user', p_user_id);
  return query select 'accepted'::text, v_tenant.slug::text, v_membership.id;
end;
$$;
