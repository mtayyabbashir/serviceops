begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select lives_ok($verify$
do $test$
declare
 u uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); m uuid:=gen_random_uuid();
 c1 uuid:=gen_random_uuid(); c2 uuid:=gen_random_uuid(); c3 uuid:=gen_random_uuid();
 tmpl uuid; camp uuid; token uuid; mid uuid; k uuid:=gen_random_uuid(); p jsonb; n bigint;
begin
 begin
  insert into auth.users(id,email,aud,role) values(u,u::text||'@campaign-test.invalid','authenticated','authenticated'),(outsider,outsider::text||'@campaign-test.invalid','authenticated','authenticated');
  insert into public.tenants(id,slug,name,industry,status) values(t,'campaign-test-'||left(t::text,8),'Synthetic Campaign Test','Dental Clinic','active');
  insert into public.branches(id,tenant_id,name,city,status) values(b,t,'Test branch','Lahore','active');
  insert into public.memberships(id,tenant_id,user_id) values(m,t,u);
  insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m,id,null from public.roles where tenant_id is null and key='business_admin';
  insert into public.customers(id,tenant_id,full_name,phone_e164,email,segment,preferred_branch_id,marketing_opt_in,marketing_opt_in_at)
  values(c1,t,'Synthetic One','+923001234561',c1::text||'@campaign-test.invalid','vip',b,true,now()),
  (c2,t,'Synthetic Two','+923001234562',c2::text||'@campaign-test.invalid','vip',b,true,now()),
  (c3,t,'Synthetic Three','+923001234563',c3::text||'@campaign-test.invalid','standard',b,false,null);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','aal','aal2')::text,true);
  execute 'set local role authenticated';
  if public.campaign_preview(t,'vip',b)<>0 then raise exception 'unconsented audience'; end if;
  perform public.campaign_command(t,gen_random_uuid(),jsonb_build_object('op','consent','customerId',c1,'optedIn',true,'source','written','confirmed',true));
  perform public.campaign_command(t,gen_random_uuid(),jsonb_build_object('op','consent','customerId',c2,'optedIn',true,'source','online','confirmed',true));
  begin
   perform public.campaign_command(t,gen_random_uuid(),jsonb_build_object('op','consent','customerId',c3,'optedIn',true,'source','online','confirmed',true));
   raise exception 'consent accepted without marketing opt in';
  exception when sqlstate 'P0001' then if sqlerrm<>'consent_required' then raise; end if; end;
  if public.campaign_preview(t,'vip',b)<>2 or public.campaign_preview(t,'standard',b)<>0 then raise exception 'segmentation failed'; end if;
  tmpl:=public.campaign_command(t,gen_random_uuid(),'{"op":"template_create","name":"Test template","subject":"Test subject","body":"Synthetic marketing text"}');
  p:=jsonb_build_object('op','create','name','Synthetic campaign','templateId',tmpl,'segment','vip','branchId',b);
  camp:=public.campaign_command(t,k,p);
  if public.campaign_command(t,k,p)<>camp then raise exception 'retry failed'; end if;
  begin
   perform public.campaign_command(t,gen_random_uuid(),jsonb_build_object('op','schedule','campaignId',camp,'version',1,'scheduledAt',now(),'templateVersion',1,'expectedCount',1,'confirmed',true));
   raise exception 'incorrect audience accepted';
  exception when sqlstate 'P0001' then if sqlerrm<>'audience_changed_or_limit' then raise; end if; end;
  begin
   perform public.campaign_command(t,gen_random_uuid(),jsonb_build_object('op','schedule','campaignId',camp,'version',1,'scheduledAt',now(),'templateVersion',999,'expectedCount',2,'confirmed',true));
   raise exception 'stale preview accepted';
  exception when sqlstate 'P0001' then if sqlerrm<>'stale_template' then raise; end if; end;
  perform public.campaign_command(t,gen_random_uuid(),jsonb_build_object('op','schedule','campaignId',camp,'version',1,'scheduledAt',now(),'templateVersion',1,'expectedCount',2,'confirmed',true));
  perform public.campaign_command(t,gen_random_uuid(),jsonb_build_object('op','consent','customerId',c2,'optedIn',false,'source','withdrawal','confirmed',false));
  if (select sum(total) from public.campaign_page_stats(t,array[camp]) where campaign_id=camp and status='pending')<>2 then raise exception 'snapshot failed'; end if;
  begin perform public.campaign_dispatch(1); raise exception 'user can dispatch'; exception when insufficient_privilege then null; end;
  execute 'reset role';
  if exists(select 1 from public.campaigns where tenant_id<>t and status in ('scheduled','dispatching') and scheduled_at<=now()) then raise exception 'fixture test blocked by other due campaigns'; end if;
  if public.campaign_dispatch(10)<>2 then raise exception 'dispatch failed'; end if;
  if public.campaign_dispatch(10)<>0 then raise exception 'duplicate dispatch'; end if;
  select message_id,unsubscribe_token into mid,token from public.campaign_recipients where campaign_id=camp and customer_id=c1;
  if mid is null or not public.campaign_send_allowed(mid) then raise exception 'send guard failed'; end if;
  if not exists(select 1 from public.email_messages where id=mid and type='marketing_campaign' and status='queued') then raise exception 'queue missing'; end if;
  if not exists(select 1 from public.campaign_recipients where campaign_id=camp and customer_id=c2 and status='skipped') then raise exception 'withdrawal not skipped'; end if;
  if not public.campaign_unsubscribe(token) then raise exception 'unsubscribe token failed'; end if;
  if public.campaign_send_allowed(mid) then raise exception 'unsubscribe consent guard failed'; end if;
  execute 'set local role authenticated';
  if public.campaign_preview(t,'vip',b)<>0 then raise exception 'unsubscribe not reflected'; end if;
  perform public.campaign_command(t,gen_random_uuid(),jsonb_build_object('op','cancel','campaignId',camp,'version',3));
  if (select status from public.campaigns where id=camp)<>'cancelled' then raise exception 'cancel failed'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','aal','aal2')::text,true);
  if exists(select 1 from public.campaigns where tenant_id=t) then raise exception 'tenant leak'; end if;
  begin perform public.campaign_stats(t); raise exception 'outsider stats accepted'; exception when insufficient_privilege then null; end;
  execute 'reset role';
  raise exception using errcode='PT999',message='rollback synthetic campaign';
 exception when sqlstate 'PT999' then if sqlerrm<>'rollback synthetic campaign' then raise; end if;
 end;
end $test$;
$verify$, 'Campaign consent, segment snapshot, idempotent dispatch, withdrawal and tenant isolation');
select * from finish();
rollback;
