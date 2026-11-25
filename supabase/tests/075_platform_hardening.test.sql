-- FEAT-008a Stage 8 review: factor required (M1), audit scope (M2), reason normalisation (m1),
-- bootstrap edge cases (m5), transitions and limits not covered in 070 (m7).
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

insert into auth.users (id, email, aud, role) values
  ('f6000000-0000-0000-0000-000000000001', 'platform.h@test.local', 'authenticated', 'authenticated'),
  ('f6000000-0000-0000-0000-000000000002', 'nofactor.h@test.local', 'authenticated', 'authenticated'),
  ('f6000000-0000-0000-0000-000000000003', 'banned.h@test.local', 'authenticated', 'authenticated');
update auth.users set banned_until = now() + interval '1 day' where id = 'f6000000-0000-0000-0000-000000000003';
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values ('f6500000-0000-0000-0000-000000000001', 'f6000000-0000-0000-0000-000000000001', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.platform_admins (user_id) values ('f6000000-0000-0000-0000-000000000001'), ('f6000000-0000-0000-0000-000000000002');
insert into public.tenants (id, slug, name, industry, status, plan) values
  ('f7000000-0000-0000-0000-00000000000a', 'hardening-trial', 'Hardening Trial', 'Dental Clinic', 'trial', 'starter'),
  ('f7000000-0000-0000-0000-00000000000b', 'hardening-active', 'Hardening Active', 'Dental Clinic', 'active', 'starter');
insert into public.audit_events (tenant_id, actor_type, action) values
  ('f7000000-0000-0000-0000-00000000000a', 'system', 'role.created');
delete from private.rate_limits;

create function pg_temp.as_user(p_sub text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
create function pg_temp.ver(p_id text) returns timestamptz language sql as $$
  select updated_at from public.tenants where id = p_id::uuid;
$$;
grant execute on function pg_temp.ver(text) to authenticated;

set local role authenticated;

-- M1: a grant + aal2 token without a verified factor opens nothing --------------------------------
select pg_temp.as_user('f6000000-0000-0000-0000-000000000002');
select ok(public.my_platform_access(), 'control: the factor-less holder has a grant');
select is((select count(*)::int from public.platform_tenant_directory()), 0, 'M1: no directory without a verified factor, even at aal2');
select throws_ok($$select public.platform_update_tenant('f7000000-0000-0000-0000-00000000000a', 'growth', 'trial', null, pg_temp.ver('f7000000-0000-0000-0000-00000000000a'))$$,
  'P0001', 'forbidden', 'M1: no changes without a verified factor');

-- M2: audit scope ----------------------------------------------------------------------------------
select pg_temp.as_user('f6000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.audit_events where tenant_id = 'f7000000-0000-0000-0000-00000000000a' and action = 'role.created'), 0,
  'M2: platform admins cannot read a business''s internal audit events');
select ok((select count(*) from public.audit_events where tenant_id is null) > 0, 'M2: platform-level events stay visible');

-- Transitions and validation (m7, m1) ---------------------------------------------------------------
select throws_ok($$select public.platform_update_tenant('f7000000-0000-0000-0000-00000000000b', 'starter', 'trial', null, pg_temp.ver('f7000000-0000-0000-0000-00000000000b'))$$,
  'P0001', 'status_transition_not_allowed', 'D8-2: active cannot go back to trial');
select throws_ok($$select public.platform_update_tenant('f7000000-0000-0000-0000-00000000000b', 'premium', 'active', null, pg_temp.ver('f7000000-0000-0000-0000-00000000000b'))$$,
  'P0001', 'invalid_input', 'unknown plans are refused');
select throws_ok($$select public.platform_update_tenant('f7000000-0000-0000-0000-00000000000b', 'starter', 'suspended', repeat('x', 501), pg_temp.ver('f7000000-0000-0000-0000-00000000000b'))$$,
  'P0001', 'invalid_reason', 'reasons longer than 500 characters are refused');
select is((select status from public.platform_update_tenant('f7000000-0000-0000-0000-00000000000b', 'starter', 'suspended', E'Unpaid\ninvoice\t2026', pg_temp.ver('f7000000-0000-0000-0000-00000000000b'))), 'suspended',
  'm1: a reason with line breaks is accepted');
select is((select metadata ->> 'reason' from public.audit_events where action = 'platform.tenant.updated' and tenant_id = 'f7000000-0000-0000-0000-00000000000b' order by id desc limit 1),
  'Unpaid invoice 2026', 'm1: ... and stored with whitespace collapsed');
select is((select status from public.platform_update_tenant('f7000000-0000-0000-0000-00000000000a', 'starter', 'closed', 'Signed up by mistake', pg_temp.ver('f7000000-0000-0000-0000-00000000000a'))), 'closed',
  'D8-2: a trial business can be closed with a reason');
select is((select count(*)::int from public.audit_events where action = 'platform.tenant.updated' and tenant_id = 'f7000000-0000-0000-0000-00000000000b'), 1,
  'a no-op save (same plan and status) writes nothing');

-- Rate limit (m7) ------------------------------------------------------------------------------------
reset role;
insert into private.rate_limits (key, window_start, count)
values ('platform.tenant.write:f6000000-0000-0000-0000-000000000001', to_timestamp(floor(extract(epoch from now()) / 3600) * 3600), 60)
on conflict (key, window_start) do update set count = 60;
set local role authenticated;
select throws_ok($$select public.platform_update_tenant('f7000000-0000-0000-0000-00000000000b', 'growth', 'suspended', null, pg_temp.ver('f7000000-0000-0000-0000-00000000000b'))$$,
  'P0001', 'rate_limited', 'the 61st change in an hour is refused');

-- Revocation (m7) ----------------------------------------------------------------------------------------
reset role;
update public.platform_admins set revoked_at = now() where user_id = 'f6000000-0000-0000-0000-000000000001';
set local role authenticated;
select ok(not public.my_platform_access(), 'a revoked grant is reported as no access');
select is((select count(*)::int from public.platform_tenant_directory()), 0, 'a revoked admin at aal2 with a factor sees nothing');

-- Bootstrap edge cases (m5) ------------------------------------------------------------------------------
reset role;
update public.platform_admins set revoked_at = now() where revoked_at is null;
select throws_ok($$select public.bootstrap_platform_admin('f6000000-0000-0000-0000-000000000003')$$,
  'P0001', 'unknown_user', 'm5: banned users cannot be bootstrapped');
select lives_ok($$select public.bootstrap_platform_admin('f6000000-0000-0000-0000-000000000001')$$,
  'm5: a previously revoked admin can be restored when no admin is active');
select ok((select metadata ? 'restored_grant_revoked_at' from public.audit_events where action = 'platform.admin.bootstrapped'
            and resource_id = 'f6000000-0000-0000-0000-000000000001' order by id desc limit 1),
  'm5: the audit event says a revoked grant was restored');

select * from finish();
rollback;
