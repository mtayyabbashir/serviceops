-- KI-04: assigning a role locks the role row (FOR SHARE) so a concurrent scope change or archive cannot slip
-- past the consistency checks. The race itself was checked with two live sessions (see the PR); here the
-- lock is pinned and the checks behave as before. Synthetic data.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

insert into auth.users(id,email,aud,role) values
 ('e4200000-0000-4000-8000-000000000001','staff@ki04.test','authenticated','authenticated');
insert into public.tenants(id,slug,name,industry,status) values
 ('e4210000-0000-4000-8000-000000000001','test-ki04','Role lock','Salon','active');
insert into public.branches(id,tenant_id,name,city,opens_at,closes_at) values
 ('e4220000-0000-4000-8000-000000000001','e4210000-0000-4000-8000-000000000001','Main','Lahore','09:00','20:00');
insert into public.memberships(id,tenant_id,user_id) values
 ('e4230000-0000-4000-8000-000000000001','e4210000-0000-4000-8000-000000000001','e4200000-0000-4000-8000-000000000001');

select ok(pg_get_functiondef('private.check_membership_role()'::regprocedure) ~* 'from public\.roles where id = new\.role_id for share',
  'the assignment check locks the role row');

select lives_ok($$insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
  select 'e4210000-0000-4000-8000-000000000001','e4230000-0000-4000-8000-000000000001',r.id,'e4220000-0000-4000-8000-000000000001'
    from public.roles r where r.tenant_id is null and r.key='receptionist'$$,
  'a branch role is assigned at a branch');

select throws_ok($$insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
  select 'e4210000-0000-4000-8000-000000000001','e4230000-0000-4000-8000-000000000001',r.id,'e4220000-0000-4000-8000-000000000001'
    from public.roles r where r.tenant_id is null and r.key='business_admin'$$,
  '23514', 'organization-scoped role must not have a branch', 'an organization role cannot be given a branch');

select throws_ok($$insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
  select 'e4210000-0000-4000-8000-000000000001','e4230000-0000-4000-8000-000000000001',r.id,null
    from public.roles r where r.tenant_id is null and r.key='branch_manager'$$,
  '23514', 'branch-scoped role requires a branch', 'a branch role needs a branch');

select throws_ok($$insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
  values ('e4210000-0000-4000-8000-000000000001','e4230000-0000-4000-8000-000000000001','e42f0000-0000-4000-8000-000000000001',null)$$,
  '23503', 'role not found', 'an unknown role is refused');

insert into public.roles(id,tenant_id,key,name,scope,status) values
 ('e4240000-0000-4000-8000-000000000001','e4210000-0000-4000-8000-000000000001','old_desk','Old desk','branch','archived');
select throws_ok($$insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
  values ('e4210000-0000-4000-8000-000000000001','e4230000-0000-4000-8000-000000000001','e4240000-0000-4000-8000-000000000001','e4220000-0000-4000-8000-000000000001')$$,
  '23514', 'role is archived', 'an archived role cannot be assigned');

select * from finish();
rollback;
