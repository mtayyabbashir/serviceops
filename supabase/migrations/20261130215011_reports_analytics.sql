-- Read-only aggregate reporting. Caller RLS remains active; each section requires analytics AND domain permission.
-- Optional feature tables are referenced by fixed SQL only after checking existence, allowing independent feature branches.
create function public.analytics_report(p_tenant_id uuid,p_from date,p_to date,p_branch_id uuid default null)
returns table(section text,group_name text,metric text,value numeric,unit text)
language plpgsql stable security invoker set search_path='' as $$
declare
  lo timestamptz;
  hi timestamptz;
  bs uuid[];
  ab uuid[];
  fb uuid[];
  ib uuid[];
  pb uuid[];
  tb uuid[];
  cb uuid[];
begin
  if auth.uid() is null or not coalesce(private.mfa_satisfied(),false) or not private.has_permission(p_tenant_id,'analytics.view') then raise exception 'forbidden' using errcode='42501'; end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>365 or p_from<'2000-01-01'::date or p_to>'2100-01-01'::date then raise exception 'invalid_report_range'; end if;
  lo:=p_from::timestamp at time zone 'Asia/Karachi';
  hi:=(p_to+1)::timestamp at time zone 'Asia/Karachi';
  select coalesce(array_agg(b.id),'{}') into bs from public.branches b where b.tenant_id=p_tenant_id and (p_branch_id is null or b.id=p_branch_id) and private.has_branch_permission(p_tenant_id,b.id,'analytics.view');
  if cardinality(bs)=0 then raise exception 'no_report_scope' using errcode='42501'; end if;
  select array(select x from unnest(bs) x where private.has_branch_permission(p_tenant_id,x,'appointment.view')) into ab;
  select array(select x from unnest(bs) x where private.has_branch_permission(p_tenant_id,x,'finance.view')) into fb;
  select array(select x from unnest(bs) x where private.has_branch_permission(p_tenant_id,x,'inventory.manage')) into ib;
  select array(select x from unnest(bs) x where private.has_branch_permission(p_tenant_id,x,'package.sell') or p_tenant_id in (select private.org_tenant_ids_with_permission('package.manage'))) into pb;
  select array(select x from unnest(bs) x where private.has_branch_permission(p_tenant_id,x,'task.manage')) into tb;
  select array(select x from unnest(ab) x where private.has_branch_permission(p_tenant_id,x,'staff.view')) into cb;
  -- Coverage rows let the frontend distinguish unavailable/forbidden sections from true zero results.
  return query select 'coverage'::text,v.s,'branches',v.n::numeric,'count'::text from (values
    ('analytics',cardinality(bs)),('appointments',cardinality(ab)),('finance',cardinality(fb)),('inventory',case when to_regclass('public.inventory_items') is not null then cardinality(ib) else 0 end),
    ('packages',case when to_regclass('public.package_purchases') is not null then cardinality(pb) else 0 end),
    ('tasks',case when to_regclass('public.work_tasks') is not null then cardinality(tb) else 0 end),
    ('workforce',cardinality(cb)),
    ('customers',case when private.has_permission(p_tenant_id,'customer.view') then cardinality(ab) else 0 end),
    ('crm',case when to_regclass('public.crm_leads') is not null and private.has_permission(p_tenant_id,'lead.manage') then cardinality(bs) else 0 end)
  ) v(s,n);
  if cardinality(ab)>0 then
    return query select 'appointments'::text,'All selected','scheduled',count(*)::numeric,'count' from public.appointments a where a.tenant_id=p_tenant_id and a.branch_id=any(ab) and a.starts_at>=lo and a.starts_at<hi;
    return query select 'appointments'::text,'Status',a.status,count(*)::numeric,'count' from public.appointments a where a.tenant_id=p_tenant_id and a.branch_id=any(ab) and a.starts_at>=lo and a.starts_at<hi group by a.status;
    return query select 'daily appointments'::text,to_char(a.starts_at at time zone 'Asia/Karachi','YYYY-MM-DD'),'appointments',count(*)::numeric,'count' from public.appointments a where a.tenant_id=p_tenant_id and a.branch_id=any(ab) and a.starts_at>=lo and a.starts_at<hi group by 2;
    return query select 'services'::text,coalesce(s.name,'Unknown service')||' ['||left(a.service_id::text,8)||']','completed',count(*)::numeric,'count' from public.appointments a left join public.services s on s.id=a.service_id and s.tenant_id=a.tenant_id where a.tenant_id=p_tenant_id and a.branch_id=any(ab) and a.starts_at>=lo and a.starts_at<hi and a.status='completed' group by 2;
    return query select 'branch performance'::text,b.name||' ['||left(b.id::text,8)||']','appointments',count(a.id)::numeric,'count' from public.branches b left join public.appointments a on a.tenant_id=b.tenant_id and a.branch_id=b.id and a.starts_at>=lo and a.starts_at<hi where b.tenant_id=p_tenant_id and b.id=any(ab) group by 2;
    if private.has_permission(p_tenant_id,'customer.view') then
      return query select 'customers'::text,'All selected','distinct customers with appointments',count(distinct a.customer_id)::numeric,'count' from public.appointments a where a.tenant_id=p_tenant_id and a.branch_id=any(ab) and a.starts_at>=lo and a.starts_at<hi and a.status not in ('cancelled','no_show');
      return query select 'customers'::text,'All selected','repeat customers in period',count(*)::numeric,'count' from (select a.customer_id from public.appointments a where a.tenant_id=p_tenant_id and a.branch_id=any(ab) and a.starts_at>=lo and a.starts_at<hi and a.status='completed' group by a.customer_id having count(*)>1) t;
    end if;
  end if;
  if cardinality(cb)>0 then
    -- Completed minutes are booked service duration, not attendance/payroll or roster utilization.
    return query select 'workforce'::text,coalesce(s.display_name,'Provider')||' ['||left(a.staff_id::text,8)||']','completed appointments',count(*)::numeric,'count' from public.appointments a left join public.staff_profiles s on s.id=a.staff_id and s.tenant_id=a.tenant_id where a.tenant_id=p_tenant_id and a.branch_id=any(cb) and a.starts_at>=lo and a.starts_at<hi and a.status='completed' group by 2;
    return query select 'workforce'::text,coalesce(s.display_name,'Provider')||' ['||left(a.staff_id::text,8)||']','completed service minutes',round(sum(extract(epoch from (a.ends_at-a.starts_at)))/60,2),'minutes' from public.appointments a left join public.staff_profiles s on s.id=a.staff_id and s.tenant_id=a.tenant_id where a.tenant_id=p_tenant_id and a.branch_id=any(cb) and a.starts_at>=lo and a.starts_at<hi and a.status='completed' group by 2;
  end if;
  if cardinality(fb)>0 then
    return query select 'finance'::text,'Appointment payments','gross collections',coalesce(sum(p.amount_paisa),0)::numeric,'paisa' from public.payment_records p join public.invoices i on i.id=p.invoice_id and i.tenant_id=p.tenant_id where p.tenant_id=p_tenant_id and i.branch_id=any(fb) and p.created_at>=lo and p.created_at<hi;
    return query select 'finance'::text,'Current snapshot','outstanding invoices',coalesce(sum(i.total_paisa-i.paid_paisa),0)::numeric,'paisa' from public.invoices i where i.tenant_id=p_tenant_id and i.branch_id=any(fb) and i.status<>'void';
    return query select 'payment methods'::text,p.method,'gross collections',sum(p.amount_paisa)::numeric,'paisa' from public.payment_records p join public.invoices i on i.id=p.invoice_id and i.tenant_id=p.tenant_id where p.tenant_id=p_tenant_id and i.branch_id=any(fb) and p.created_at>=lo and p.created_at<hi group by p.method;
    return query select 'daily collections'::text,to_char(p.created_at at time zone 'Asia/Karachi','YYYY-MM-DD'),'appointment payments',sum(p.amount_paisa)::numeric,'paisa' from public.payment_records p join public.invoices i on i.id=p.invoice_id and i.tenant_id=p.tenant_id where p.tenant_id=p_tenant_id and i.branch_id=any(fb) and p.created_at>=lo and p.created_at<hi group by 2;
    if to_regclass('public.payment_refunds') is not null then
      return query execute 'select ''finance''::text,''Appointment payments''::text,''refunds''::text,coalesce(sum(r.amount_paisa),0)::numeric,''paisa''::text from public.payment_refunds r join public.invoices i on i.id=r.invoice_id and i.tenant_id=r.tenant_id where r.tenant_id=$1 and i.branch_id=any($2) and r.created_at>=$3 and r.created_at<$4' using p_tenant_id,fb,lo,hi;
      return query execute 'select ''daily collections''::text,to_char(r.created_at at time zone ''Asia/Karachi'',''YYYY-MM-DD''),''appointment refunds''::text,sum(r.amount_paisa)::numeric,''paisa''::text from public.payment_refunds r join public.invoices i on i.id=r.invoice_id and i.tenant_id=r.tenant_id where r.tenant_id=$1 and i.branch_id=any($2) and r.created_at>=$3 and r.created_at<$4 group by 2' using p_tenant_id,fb,lo,hi;
    else return query select 'coverage'::text,'appointment refunds','branches',0::numeric,'count'; end if;
    if to_regclass('public.cash_reconciliations') is not null then
      return query execute 'select ''cash reconciliation''::text,''Selected period''::text,''recorded cash variance''::text,coalesce(sum(counted_paisa-opening_paisa-received_paisa+refunded_paisa),0)::numeric,''paisa''::text from public.cash_reconciliations where tenant_id=$1 and branch_id=any($2) and business_date between $3 and $4' using p_tenant_id,fb,p_from,p_to;
    end if;
  end if;
  if cardinality(ib)>0 and to_regclass('public.inventory_items') is not null then
    return query execute 'select ''inventory''::text,''Current snapshot''::text,''active SKUs''::text,count(*)::numeric,''count''::text from public.inventory_items where tenant_id=$1 and branch_id=any($2) and active union all select ''inventory'',''Current snapshot'',''low-stock SKUs'',count(*)::numeric,''count'' from public.inventory_items where tenant_id=$1 and branch_id=any($2) and active and on_hand<=reorder_level' using p_tenant_id,ib;
    return query execute 'select ''inventory''::text,''Current snapshot''::text,''open purchase orders''::text,count(*)::numeric,''count''::text from public.inventory_orders where tenant_id=$1 and branch_id=any($2) and status in (''draft'',''ordered'',''partial'')' using p_tenant_id,ib;
    return query execute 'select ''inventory''::text,''Selected period''::text,''movement records''::text,count(*)::numeric,''count''::text from public.inventory_movements where tenant_id=$1 and branch_id=any($2) and created_at>=$3 and created_at<$4' using p_tenant_id,ib,lo,hi;
  end if;
  if cardinality(pb)>0 and to_regclass('public.package_purchases') is not null then
    return query execute 'select ''packages''::text,''Selected period''::text,''purchases''::text,count(*)::numeric,''count''::text from public.package_purchases where tenant_id=$1 and branch_id=any($2) and created_at>=$3 and created_at<$4' using p_tenant_id,pb,lo,hi;
    return query execute 'select ''packages''::text,''Current snapshot''::text,''active entitlements''::text,count(*)::numeric,''count''::text from public.package_purchases where tenant_id=$1 and branch_id=any($2) and status=''active'' and starts_on<=(now() at time zone ''Asia/Karachi'')::date and expires_on>=(now() at time zone ''Asia/Karachi'')::date' using p_tenant_id,pb;
    return query execute 'select ''packages''::text,''Selected period''::text,''consumed sessions''::text,count(*)::numeric,''count''::text from public.package_uses where tenant_id=$1 and branch_id=any($2) and status=''consumed'' and finished_at>=$3 and finished_at<$4' using p_tenant_id,pb,lo,hi;
    -- Package collections require both finance.view and package access. Never treat inaccessible package records as zero.
    return query select 'coverage'::text,'package finance','branches',count(*)::numeric,'count' from unnest(pb) x where x=any(fb);
    if exists(select 1 from unnest(pb) x where x=any(fb)) then
      return query execute 'select ''finance''::text,''Package payments''::text,''gross collections''::text,coalesce(sum(price_paisa),0)::numeric,''paisa''::text from public.package_purchases where tenant_id=$1 and branch_id=any($2) and branch_id=any($3) and created_at>=$4 and created_at<$5' using p_tenant_id,pb,fb,lo,hi;
      return query execute 'select ''finance''::text,''Package payments''::text,''refunds''::text,coalesce(sum(amount_paisa),0)::numeric,''paisa''::text from public.package_refunds where tenant_id=$1 and branch_id=any($2) and branch_id=any($3) and created_at>=$4 and created_at<$5' using p_tenant_id,pb,fb,lo,hi;
    end if;
  end if;
  if cardinality(tb)>0 and to_regclass('public.work_tasks') is not null then
    return query execute 'select ''tasks''::text,''Created in selected period''::text,status,count(*)::numeric,''count''::text from public.work_tasks where tenant_id=$1 and branch_id=any($2) and created_at>=$3 and created_at<$4 group by status' using p_tenant_id,tb,lo,hi;
    return query execute 'select ''tasks''::text,''Current snapshot''::text,''overdue''::text,count(*)::numeric,''count''::text from public.work_tasks where tenant_id=$1 and branch_id=any($2) and status in (''open'',''in_progress'',''pending_approval'') and due_at<now()' using p_tenant_id,tb;
  end if;
  if to_regclass('public.crm_leads') is not null and private.has_permission(p_tenant_id,'lead.manage') then
    return query execute 'select ''crm''::text,''Lead cohort created in selected period''::text,status,count(*)::numeric,''count''::text from public.crm_leads where tenant_id=$1 and branch_id=any($2) and created_at>=$3 and created_at<$4 group by status' using p_tenant_id,bs,lo,hi;
    return query execute 'select ''crm sources''::text,source,''leads''::text,count(*)::numeric,''count''::text from public.crm_leads where tenant_id=$1 and branch_id=any($2) and created_at>=$3 and created_at<$4 group by source' using p_tenant_id,bs,lo,hi;
    return query execute 'select ''crm''::text,''Current snapshot''::text,''weighted pipeline''::text,coalesce(sum(round(value_paisa::numeric*probability/100)),0),''paisa''::text from public.crm_leads where tenant_id=$1 and branch_id=any($2) and status=''open''' using p_tenant_id,bs;
  end if;
end $$;
revoke all on function public.analytics_report(uuid,date,date,uuid) from public,anon,authenticated;
grant execute on function public.analytics_report(uuid,date,date,uuid) to authenticated;
