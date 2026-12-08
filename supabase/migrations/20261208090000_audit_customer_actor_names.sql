-- UI audit 2026-12-08: the activity log showed "Former member" for things customers did themselves in
-- the customer portal (registering, booking, checkout), because actor names came from memberships only.
--
-- SECURITY DEFINER (reason: portal_accounts and customers are read across RLS for audit.view holders,
-- who may not otherwise read every customer). Limits:
--   * audit.view in that tenant is required (as audit_actor_names);
--   * only for user ids the caller passes (at most 1000; the ids already on the audit page), never a list;
--   * the customer's name is shown only to callers who also hold customer.view, otherwise "Online customer";
--   * members are excluded, so a staff member is never labelled as a customer.
create function public.audit_customer_actor_names(p_tenant_id uuid, p_user_ids uuid[])
returns table (user_id uuid, display_name text)
language sql stable security definer set search_path = '' as $$
  select a.user_id,
         case when private.has_permission(p_tenant_id, 'customer.view')
              then coalesce(nullif(btrim(c.full_name), ''), 'Customer') || ' (online customer)'
              else 'Online customer' end
    from public.portal_accounts a
    join public.customers c on c.tenant_id = a.tenant_id and c.id = a.customer_id
   where a.tenant_id = p_tenant_id
     and p_user_ids is not null and cardinality(p_user_ids) <= 1000
     and a.user_id = any (p_user_ids)
     and private.has_permission(p_tenant_id, 'audit.view')
     and not exists (select 1 from public.memberships m where m.tenant_id = a.tenant_id and m.user_id = a.user_id);
$$;
comment on function public.audit_customer_actor_names(uuid, uuid[]) is
  'SECURITY DEFINER (UI audit 2026-12-08): names of portal customers among the given audit actors, for audit.view holders of that tenant; name only with customer.view.';
revoke all on function public.audit_customer_actor_names(uuid, uuid[]) from public, anon;
grant execute on function public.audit_customer_actor_names(uuid, uuid[]) to authenticated;
