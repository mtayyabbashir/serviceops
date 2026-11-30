create or replace function public.saas_admin_command(p_request_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); op text:=p_payload->>'op'; t uuid; p public.saas_plans%rowtype; s public.saas_subscriptions%rowtype; i public.saas_invoices%rowtype; prior public.saas_requests%rowtype; v uuid; v_code text; cyc text; ref text; reason text; term_end timestamptz; start_at timestamptz; tenant_status text;
begin
 if not private.is_platform_admin() then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>5000 then raise exception 'invalid_request'; end if;
 perform pg_advisory_xact_lock(hashtextextended('saas:'||u::text||':'||p_request_id::text,0));
 select * into prior from public.saas_requests where actor_id=u and request_id=p_request_id;
 if found then if prior.payload_hash<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict'; end if; return prior.result; end if;
 if not private.rate_limit_hit('saas.admin:'||u::text,100,3600) then raise exception 'rate_limited'; end if;
 if op='plan_save' then
 v_code:=p_payload->>'code';
 insert into public.saas_plans(code,name,monthly_paisa,annual_paisa,branch_limit,member_limit,staff_limit,monthly_booking_limit,features,active)
 values(v_code,btrim(p_payload->>'name'),(p_payload->>'monthlyPaisa')::bigint,(p_payload->>'annualPaisa')::bigint,(p_payload->>'branchLimit')::int,(p_payload->>'memberLimit')::int,(p_payload->>'staffLimit')::int,(p_payload->>'bookingLimit')::int,array(select distinct jsonb_array_elements_text(p_payload->'features')),(p_payload->>'active')::boolean)
 on conflict(code) do update set name=excluded.name,monthly_paisa=excluded.monthly_paisa,annual_paisa=excluded.annual_paisa,branch_limit=excluded.branch_limit,member_limit=excluded.member_limit,staff_limit=excluded.staff_limit,monthly_booking_limit=excluded.monthly_booking_limit,features=excluded.features,active=excluded.active,version=public.saas_plans.version+1,updated_at=now()
 where public.saas_plans.version=(p_payload->>'version')::int;
 if not found then raise exception 'stale_plan'; end if; v:=p_request_id;
 else
 t:=(p_payload->>'tenantId')::uuid;
 select status into tenant_status from public.tenants where id=t for update;
 if not found or tenant_status='closed' then raise exception 'tenant_unavailable'; end if;
 select * into s from public.saas_subscriptions where tenant_id=t for update;
 if op='enroll' then
 if found or tenant_status <> 'trial' then raise exception 'already_managed_or_unavailable'; end if;
 v_code:=p_payload->>'plan';cyc:=p_payload->>'cycle';
 select * into p from public.saas_plans where saas_plans.code=v_code and active for share;
 -- Qualify plan lookup to avoid PL/pgSQL variable ambiguity.
 if p.code is null then raise exception 'plan_unavailable'; end if;
 if not private.saas_fits(t,to_jsonb(p)) then raise exception 'usage_exceeds_plan'; end if;
 if (p_payload->>'trialDays')::int is null or (p_payload->>'trialDays')::int not between 1 and 90 then raise exception 'invalid_trial'; end if;
 term_end:=now()+make_interval(days=>(p_payload->>'trialDays')::int);
 insert into public.saas_subscriptions(tenant_id,plan_code,cycle,state,snapshot,period_start,period_end,grace_until)
 values(t,p.code,cyc,'trial',to_jsonb(p),now(),term_end,term_end+interval '7 days');
 update public.tenants set plan=p.code,status='trial',updated_at=clock_timestamp() where id=t;
 v:=t;
 else
 if not found or s.version is distinct from (p_payload->>'version')::int then raise exception 'stale_subscription'; end if;
 if op='issue' then
 if s.cancel_at_end or s.state='cancelled' then raise exception 'subscription_cancelled'; end if;
 if s.period_end>now() and s.state='active' then raise exception 'wait_until_period_end'; end if;
 v:=private.saas_invoice(t,coalesce(nullif(p_payload->>'plan',''),s.requested_plan,s.plan_code),coalesce(nullif(p_payload->>'cycle',''),s.requested_cycle,s.cycle),greatest(now(),s.period_end));
 elsif op='settle' then
 select * into i from public.saas_invoices where tenant_id=t and id=(p_payload->>'invoiceId')::uuid for update;
 ref:=lower(btrim(p_payload->>'reference'));
 if not found or i.status<>'open' or p_payload->>'confirmed' is distinct from 'true' or ref is null or length(ref) not between 3 and 120 or ref~'[[:cntrl:]]' or i.amount_paisa is distinct from (p_payload->>'amountPaisa')::bigint then raise exception 'verified_payment_required'; end if;
 if s.state='cancelled' or not private.saas_fits(t,i.snapshot) then raise exception 'usage_exceeds_plan_or_cancelled'; end if;
 if s.state='active' and s.period_end>now() then raise exception 'wait_until_period_end'; end if;
 start_at:=now();term_end:=case when i.cycle='annual' then ((start_at at time zone 'Asia/Karachi')+interval '1 year') at time zone 'Asia/Karachi' else ((start_at at time zone 'Asia/Karachi')+interval '1 month') at time zone 'Asia/Karachi' end;
 insert into public.saas_payments(tenant_id,invoice_id,amount_paisa,method,reference,recorded_by) values(t,i.id,i.amount_paisa,p_payload->>'method',ref,u) returning id into v;
 update public.saas_invoices set status='paid',paid_at=now() where id=i.id;
 update public.saas_subscriptions set state='active',plan_code=i.plan_code,cycle=i.cycle,snapshot=i.snapshot,period_start=start_at,period_end=term_end,grace_until=term_end+interval '7 days',requested_plan=null,requested_cycle=null,billing_suspended=false,cancel_at_end=false,version=version+1,updated_at=now() where tenant_id=t;
 update public.tenants set plan=i.plan_code,status=case when status='suspended' and not s.billing_suspended then 'suspended' else 'active' end,updated_at=clock_timestamp() where id=t;
 elsif op='void' then
 update public.saas_invoices set status='void' where tenant_id=t and id=(p_payload->>'invoiceId')::uuid and status='open' returning id into v;
 if not found then raise exception 'invoice_not_open'; end if;
 elsif op in ('cancel_at_end','resume_renewal') then
 if s.state='cancelled' then raise exception 'subscription_cancelled'; end if;
 update public.saas_subscriptions set cancel_at_end=(op='cancel_at_end'),version=version+1,updated_at=now() where tenant_id=t;
 if op='cancel_at_end' then update public.saas_invoices set status='void' where tenant_id=t and status='open'; end if; v:=t;
 elsif op in ('suspend','reactivate') then
 reason:=btrim(coalesce(p_payload->>'reason','')); if length(reason) not between 5 and 250 then raise exception 'reason_required'; end if;
 if op='reactivate' and (s.state not in ('active','trial') or s.period_end<=now()) then raise exception 'subscription_not_current'; end if;
 update public.saas_subscriptions set billing_suspended=false,version=version+1,updated_at=now() where tenant_id=t;
 update public.tenants set status=case when op='suspend' then 'suspended' when s.state='trial' then 'trial' else 'active' end,updated_at=clock_timestamp() where id=t;
 v:=t;
 else raise exception 'invalid_operation'; end if;
 end if;
 end if;
 insert into public.saas_requests values(u,p_request_id,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v);
 perform private.log_audit_event('platform.billing.changed',t,'saas_billing',v::text,'success',jsonb_build_object('operation',op,'reason',reason),null,'platform_admin',u);
 return v;
end $$;
revoke all on function public.saas_admin_command(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.saas_admin_command(uuid,jsonb) to authenticated;
