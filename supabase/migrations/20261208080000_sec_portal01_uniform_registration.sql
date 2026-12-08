-- SEC-PORTAL-01: portal registration must not reveal whether a phone number belongs to a customer.
--
-- Before: portal_register answered 'review_required' whenever the typed phone matched an existing
-- customer, before the caller had proved they own that phone. Anyone with a verified email could
-- learn whether a number is a patient or client of a business.
--
-- Now the answer depends only on facts the caller has already proved or typed in full:
--   * a customer with the caller's own verified email exists  -> 'review_required' (as before);
--   * otherwise a new customer record is created for the caller, even when another customer shares
--     the phone (shared family numbers are normal, and the business can merge duplicates later).
--     The only remaining 'review_required' case is a customer with the same phone AND the same
--     normalised name (the unique key), where the caller already knows both values.
-- The caller never gains access to the existing record; linking still needs staff review.
--
-- Also: portal_catalog (branches, services, staff display names) is now limited to registered
-- portal customers of that business, not every authenticated account.

create or replace function public.portal_register(p_slug text, p_name text, p_phone text)
returns text language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); t uuid; e text; c uuid;
begin
  select tenant_id into t from public.portal_business(p_slug);
  select lower(email) into e from auth.users
   where id = u and email_confirmed_at is not null and (banned_until is null or banned_until <= now());
  if t is null or e is null or not private.mfa_satisfied() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_name is null or length(btrim(p_name)) not between 2 and 120 or p_name ~ '[[:cntrl:]]'
     or private.customer_has_hidden_chars(p_name) or p_phone is null or p_phone !~ '^\+92[1-9][0-9]{8,9}$' then
    raise exception 'invalid_profile';
  end if;
  if not private.rate_limit_hit('portal.register:' || u::text, 10, 3600) then raise exception 'rate_limited'; end if;
  perform pg_advisory_xact_lock(hashtextextended('portal-register:' || t::text, 0));
  if exists (select 1 from public.portal_accounts where tenant_id = t and user_id = u) then return 'registered'; end if;

  -- Never claim existing records automatically (including archived records). Only the caller's own
  -- verified email, or the full phone + name pair they typed, can route to staff review.
  if exists (select 1 from public.customers where tenant_id = t and lower(email::text) = e)
     or exists (select 1 from public.customers
                 where tenant_id = t and phone_e164 = p_phone
                   and name_normalized = lower(regexp_replace(btrim(p_name), '\s+', ' ', 'g'))) then
    insert into public.portal_link_requests (tenant_id, user_id, name, phone, email)
    values (t, u, btrim(p_name), p_phone, e)
    on conflict (tenant_id, user_id) do nothing;
    return 'review_required';
  end if;

  insert into public.customers (tenant_id, full_name, phone_e164, email, created_by)
  values (t, btrim(p_name), p_phone, e, u) returning id into c;
  insert into public.portal_accounts (tenant_id, user_id, customer_id, verified_email) values (t, u, c, e);
  perform private.log_audit_event('portal.registered', t, 'customer', c::text, 'success', '{}');
  return 'registered';
end $$;
revoke all on function public.portal_register(text, text, text) from public, anon, authenticated;
grant execute on function public.portal_register(text, text, text) to authenticated;

create or replace function public.portal_catalog(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t uuid; c uuid;
begin
  select tenant_id into t from public.portal_business(p_slug);
  if t is null then raise exception 'unavailable'; end if;
  select customer_id into c from public.portal_accounts where tenant_id = t and user_id = auth.uid();
  if not private.portal_owns(t, c) then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'branches', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'timezone', time_zone) order by name), '[]')
                   from public.branches where tenant_id = t and status = 'active'),
    'services', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'price', s.price_paisa,
                                   'duration', s.duration_minutes, 'branchId', sb.branch_id) order by s.name), '[]')
                   from public.services s
                   join public.service_branches sb on sb.tenant_id = s.tenant_id and sb.service_id = s.id
                   join public.branches b on b.id = sb.branch_id and b.tenant_id = t and b.status = 'active'
                  where s.tenant_id = t and s.status = 'active' and s.online_bookable and coalesce(s.deposit_paisa, 0) = 0),
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name, 'branchId', sb.branch_id)
                                   order by s.display_name), '[]')
                from public.staff_profiles s
                join public.staff_branches sb on sb.staff_id = s.id and sb.tenant_id = s.tenant_id
               where s.tenant_id = t and s.status = 'active' and s.bookable));
end $$;
revoke all on function public.portal_catalog(text) from public, anon, authenticated;
grant execute on function public.portal_catalog(text) to authenticated;
