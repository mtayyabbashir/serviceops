-- SEC-PORTAL-01 (release handover): portal registration tells a caller whether an unverified phone
-- number matches an existing customer of the business (for a clinic, whether someone is a patient).
-- The agreed launch mitigation is to keep the customer portal off until registration gives a uniform
-- result or verifies phone ownership first. The app hides the portal outside its module list (D-15), but
-- the portal RPCs stay callable through the Data API; this enforces "off" in the database.
-- Forward-only.
--
-- Every portal entry point resolves the business through public.portal_business (registration,
-- sign-up eligibility, enrolment, catalogue, slots, booking, checkout, dashboard, phone verification),
-- so the platform switch below closes all of them. It is a platform setting (private.app_settings),
-- changed only by a migration or a platform operator, never by a business.

insert into private.app_settings (key, value) values ('customer_portal_enabled', 'false'::jsonb)
on conflict (key) do nothing;

create or replace function public.portal_business(p_slug text) returns table(tenant_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name
    from public.tenants t
    join public.portal_settings s on s.tenant_id = t.id and s.enabled
   where t.slug::text = p_slug and t.status in ('active', 'trial')
     and coalesce((select a.value = 'true'::jsonb from private.app_settings a where a.key = 'customer_portal_enabled'), false);
$$;
