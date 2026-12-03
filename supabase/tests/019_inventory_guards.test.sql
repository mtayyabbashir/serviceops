begin;
create extension if not exists pgtap with schema extensions;
select plan(5);
select ok(not has_table_privilege('authenticated','public.inventory_items','update'), 'no direct stock updates');
select ok(not has_table_privilege('authenticated','public.inventory_movements','insert'), 'no direct ledger writes');
select ok(not has_table_privilege('authenticated','public.inventory_orders','update'), 'no direct order updates');
select ok(not has_function_privilege('anon','public.inventory_command(uuid,uuid,uuid,jsonb)','execute'), 'anonymous cannot run inventory commands');
select throws_ok(
  $$select public.inventory_command(null,null,null,'{}'::jsonb)$$,
  '42501','forbidden','unauthenticated command refused'
);
select * from finish();
rollback;
