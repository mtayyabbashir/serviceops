-- FEAT-011 D11-7 / BR-WF-05: real reference counts for services and resources.
-- FEAT-011 shipped placeholders returning 0 and expected FEAT-014 to replace them; it never did.
-- With the placeholders, remove_service / remove_resource tried a hard delete of a service or
-- resource used by bookings and failed on a foreign key instead of archiving it. Package plans and
-- purchases hold service ids in arrays without a foreign key, so a delete there left dangling ids.
-- Referenced rows are archived/retired, never deleted. Forward-only; signatures and grants unchanged.
create or replace function private.service_reference_count(p_service_id uuid) returns integer
language sql stable set search_path = '' as $$
  select (
      (select count(*) from public.appointments a where a.service_id = p_service_id)
    + (select count(*) from public.industry_service_rules r where r.service_id = p_service_id)
    + (select count(*) from public.package_plans p where p_service_id = any (p.service_ids))
    + (select count(*) from public.package_purchases p where p_service_id = any (p.service_ids))
  )::integer;
$$;

create or replace function private.resource_reference_count(p_resource_id uuid) returns integer
language sql stable set search_path = '' as $$
  select (select count(*) from public.appointment_resources ar where ar.resource_id = p_resource_id)::integer;
$$;

revoke all on function private.service_reference_count(uuid), private.resource_reference_count(uuid)
  from public, anon, authenticated;
