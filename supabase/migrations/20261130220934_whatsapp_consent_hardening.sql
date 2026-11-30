create or replace function public.whatsapp_claim(p_tenant_id uuid,p_limit int default 5)
returns table(id uuid,attempt int,kind text,phone text,appointment_start timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 update public.whatsapp_messages m set status='unknown',error_code='claim_expired',updated_at=now() where m.tenant_id=p_tenant_id and m.status='sending' and m.claimed_at<now()-interval '5 minutes';
 update public.whatsapp_messages m set status='cancelled',updated_at=now() where m.tenant_id=p_tenant_id and m.status='queued' and not exists(
  select 1 from public.appointments a join public.customers c on c.tenant_id=a.tenant_id and c.id=a.customer_id
  join public.whatsapp_consents o on o.tenant_id=c.tenant_id and o.customer_id=c.id and o.phone=c.phone_e164 and o.opted_in
  join public.whatsapp_settings s on s.tenant_id=a.tenant_id and s.enabled
  join public.tenants t on t.id=a.tenant_id and t.status in ('active','trial')
  join public.branches b on b.tenant_id=a.tenant_id and b.id=a.branch_id and b.status='active'
  where a.tenant_id=m.tenant_id and a.id=m.appointment_id and a.customer_id=m.customer_id and a.branch_id=m.branch_id and a.starts_at=m.appointment_start and a.status='confirmed' and a.starts_at>now() and c.status='active' and ((m.kind='confirmation' and s.confirmations) or (m.kind='reminder' and s.reminders)));
 return query with candidates as (
  select m.id,c.phone_e164 from public.whatsapp_messages m join public.customers c on c.tenant_id=m.tenant_id and c.id=m.customer_id
  join public.whatsapp_consents o on o.tenant_id=c.tenant_id and o.customer_id=c.id and o.phone=c.phone_e164 and o.opted_in
  join public.appointments a on a.tenant_id=m.tenant_id and a.id=m.appointment_id and a.starts_at=m.appointment_start and a.customer_id=m.customer_id and a.branch_id=m.branch_id and a.status='confirmed' and a.starts_at>now()
  join public.whatsapp_settings s on s.tenant_id=m.tenant_id and s.enabled
  join public.tenants t on t.id=m.tenant_id and t.status in ('active','trial')
  join public.branches b on b.tenant_id=m.tenant_id and b.id=m.branch_id and b.status='active'
  where m.tenant_id=p_tenant_id and m.status='queued' and m.due_at<=now() and c.status='active'
   and ((m.kind='confirmation' and s.confirmations) or (m.kind='reminder' and s.reminders)) order by m.due_at,m.id limit greatest(1,least(coalesce(p_limit,5),10)) for update of m skip locked
 ), changed as (
  update public.whatsapp_messages m set status='sending',attempt=m.attempt+1,claimed_at=now(),updated_at=now() from candidates c where m.id=c.id
  returning m.id,m.attempt,m.kind,c.phone_e164,m.appointment_start
 ) select * from changed;
end $$;
revoke all on function public.whatsapp_claim(uuid,int) from public,anon,authenticated;
grant execute on function public.whatsapp_claim(uuid,int) to service_role;

-- Signed inbound STOP messages revoke every matching consent in this tenant.
create function public.whatsapp_opt_out(p_tenant_id uuid,p_phone text)
returns int language plpgsql security definer set search_path='' as $$
declare n int;
begin
 if p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$' then return 0; end if;
 update public.whatsapp_consents set opted_in=false,source='withdrawal',updated_at=now()
 where tenant_id=p_tenant_id and phone=p_phone and opted_in;
 get diagnostics n=row_count;
 update public.whatsapp_messages m set status='cancelled',updated_at=now() where m.tenant_id=p_tenant_id and m.status='queued'
 and exists(select 1 from public.whatsapp_consents c where c.tenant_id=m.tenant_id and c.customer_id=m.customer_id and c.phone=p_phone and not c.opted_in);
 return n;
end $$;
revoke all on function public.whatsapp_opt_out(uuid,text) from public,anon,authenticated;
grant execute on function public.whatsapp_opt_out(uuid,text) to service_role;
