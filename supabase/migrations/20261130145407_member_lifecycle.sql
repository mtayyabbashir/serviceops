-- Tenant-scoped membership lifecycle. No global Auth account changes.
create function public.change_member_status(
  p_tenant_id uuid, p_membership_id uuid, p_expected_version integer,
  p_status text, p_reason text
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  m public.memberships%rowtype;
  perm text;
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
  -- Owner accounts are deliberately excluded from this first lifecycle release.
  if exists (select 1 from public.membership_roles mr join public.roles r on r.id = mr.role_id
      where mr.membership_id = m.id and mr.tenant_id = m.tenant_id and r.key = 'business_admin') then
    raise exception 'Owner membership protected' using errcode = '42501';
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
revoke all on function public.change_member_status(uuid,uuid,integer,text,text) from public, anon, authenticated;
grant execute on function public.change_member_status(uuid,uuid,integer,text,text) to authenticated;
