-- SEC-AUTH-03: a revoked session's still-valid access token no longer reaches tenant data, aal2-only
-- operations or the platform console.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

insert into auth.users (id, email, aud, role) values
  ('a3900000-0000-0000-0000-000000000001', 'live@session.test', 'authenticated', 'authenticated'),
  ('a3900000-0000-0000-0000-000000000002', 'other@session.test', 'authenticated', 'authenticated'),
  ('a3900000-0000-0000-0000-000000000003', 'admin@session.test', 'authenticated', 'authenticated');
insert into public.tenants (id, slug, name, industry, status) values
  ('a3900000-0000-0000-0000-00000000000a', 'session-live', 'Session live', 'Salon', 'active');
insert into public.memberships (tenant_id, user_id) values
  ('a3900000-0000-0000-0000-00000000000a', 'a3900000-0000-0000-0000-000000000001');
insert into auth.sessions (id, user_id, created_at, updated_at, aal) values
  ('a3900000-0000-0000-0000-0000000000c1', 'a3900000-0000-0000-0000-000000000001', now(), now(), 'aal1'),
  ('a3900000-0000-0000-0000-0000000000c2', 'a3900000-0000-0000-0000-000000000001', now(), now(), 'aal1');
insert into auth.sessions (id, user_id, created_at, updated_at, aal) values
  ('a3900000-0000-0000-0000-0000000000c3', 'a3900000-0000-0000-0000-000000000002', now(), now(), 'aal1'),
  ('a3900000-0000-0000-0000-0000000000c4', 'a3900000-0000-0000-0000-000000000003', now(), now(), 'aal2');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at) values
  ('a3900000-0000-0000-0000-0000000000f1', 'a3900000-0000-0000-0000-000000000003', 'totp', 'totp', 'verified', now(), now());
insert into public.platform_admins (user_id) values ('a3900000-0000-0000-0000-000000000003');
update auth.sessions set not_after = now() - interval '1 minute' where id = 'a3900000-0000-0000-0000-0000000000c2';

create function pg_temp.as_session(p_session text, p_aal text default 'aal1',
    p_user text default 'a3900000-0000-0000-0000-000000000001') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user,
    'role', 'authenticated', 'aal', p_aal, 'session_id', p_session)::text, true);
$$;
grant execute on function pg_temp.as_session(text, text, text) to authenticated;
set local role authenticated;

select pg_temp.as_session('a3900000-0000-0000-0000-0000000000c1');
select ok(private.session_live(), 'a token of an existing session is live');
select ok(private.mfa_satisfied(), 'and passes the assurance check');
select is((select count(*)::int from public.tenants where id = 'a3900000-0000-0000-0000-00000000000a'), 1,
  'and reads its tenant');
select is(private.session_aal(), 'aal1', 'and reports its assurance level');

select pg_temp.as_session('a3900000-0000-0000-0000-0000000000ff', 'aal2');
select ok(not private.session_live(), 'a token whose session was revoked (deleted) is not live');
select ok(not private.mfa_satisfied(), 'and fails the assurance check');
select is((select count(*)::int from public.tenants where id = 'a3900000-0000-0000-0000-00000000000a'), 0,
  'and no longer reads tenant data');
select is(private.session_aal(), '', 'and its aal2 claim no longer counts');

select pg_temp.as_session('a3900000-0000-0000-0000-0000000000c2');
select ok(not private.session_live(), 'a session past its not_after limit is not live');

select pg_temp.as_session('a3900000-0000-0000-0000-0000000000c3');
select ok(not private.session_live(), 'another user''s session id does not make a token live');

select pg_temp.as_session('not-a-uuid');
select ok(not private.session_live(), 'a malformed session id is not live (and raises no error)');

-- Platform administrator with a verified factor: allowed on a live aal2 session, refused once revoked.
select pg_temp.as_session('a3900000-0000-0000-0000-0000000000c4', 'aal2', 'a3900000-0000-0000-0000-000000000003');
select is(private.session_aal(), 'aal2', 'a live aal2 session reports aal2');
select ok(private.mfa_satisfied(), 'and satisfies the assurance check of an enrolled user');
select ok(private.is_platform_admin(), 'and reaches the platform console');
select pg_temp.as_session('a3900000-0000-0000-0000-0000000000fe', 'aal2', 'a3900000-0000-0000-0000-000000000003');
select ok(not private.mfa_satisfied(), 'a revoked aal2 session of an enrolled user fails the assurance check');
select ok(not private.is_platform_admin(), 'and no longer reaches the platform console');

select set_config('request.jwt.claims', json_build_object('sub', 'a3900000-0000-0000-0000-000000000001',
  'role', 'authenticated', 'aal', 'aal1')::text, true);
select ok(private.session_live(), 'tokens without a session_id (service and test tokens) are unaffected');

select * from finish();
rollback;
