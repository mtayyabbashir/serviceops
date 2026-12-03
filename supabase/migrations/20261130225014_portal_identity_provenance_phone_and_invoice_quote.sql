-- Provenance of identities created by the portal, not a user-editable auth metadata flag.
create table public.portal_enrollments(
 user_id uuid primary key references auth.users(id) on delete cascade,
 tenant_id uuid not null references public.tenants(id), email text not null, created_at timestamptz not null default now()
);
alter table public.portal_enrollments enable row level security;
revoke all on public.portal_enrollments from public,anon,authenticated;
create function public.portal_enroll(p_slug text,p_user_id uuid,p_email text) returns boolean
language plpgsql security definer set search_path='' as $$
declare t uuid;
begin
 select tenant_id into t from public.portal_business(p_slug);
 if t is null or not exists(select 1 from auth.users where id=p_user_id and lower(email)=lower(p_email) and email_confirmed_at is null and (banned_until is null or banned_until<=now()))
 or exists(select 1 from public.memberships where user_id=p_user_id) or exists(select 1 from public.platform_admins where user_id=p_user_id and revoked_at is null)
 or exists(select 1 from auth.mfa_factors where user_id=p_user_id and status='verified') then return false; end if;
 insert into public.portal_enrollments(user_id,tenant_id,email) values(p_user_id,t,lower(p_email)) on conflict do nothing;
 return exists(select 1 from public.portal_enrollments where user_id=p_user_id and tenant_id=t and email=lower(p_email));
end $$;
revoke all on function public.portal_enroll(text,uuid,text) from public,anon,authenticated;
grant execute on function public.portal_enroll(text,uuid,text) to service_role;
create or replace function public.portal_auth_eligible(p_slug text,p_email text,p_operation text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare t uuid; u uuid; confirmed boolean; enrolled boolean;
begin
 select tenant_id into t from public.portal_business(p_slug);
 if t is null or p_email is null or p_operation not in ('signup','setup','recovery') then return false; end if;
 select id,email_confirmed_at is not null into u,confirmed from auth.users where lower(email)=lower(p_email) and (banned_until is null or banned_until<=now());
 if u is null then return p_operation='signup' and not exists(select 1 from auth.users where lower(email)=lower(p_email)); end if;
 if exists(select 1 from public.memberships where user_id=u) or exists(select 1 from public.platform_admins where user_id=u and revoked_at is null) or exists(select 1 from auth.mfa_factors where user_id=u and status='verified') then return false; end if;
 enrolled:=exists(select 1 from public.portal_enrollments where user_id=u and tenant_id=t and email=lower(p_email));
 if p_operation='signup' then return not confirmed and enrolled; end if;
 if p_operation='setup' then return confirmed and enrolled and not exists(select 1 from public.portal_accounts where user_id=u); end if;
 return confirmed and (exists(select 1 from public.portal_accounts a join public.customers c on c.tenant_id=a.tenant_id and c.id=a.customer_id and c.status='active' where a.tenant_id=t and a.user_id=u and a.verified_email=lower(p_email) and lower(c.email::text)=a.verified_email) or (enrolled and not exists(select 1 from public.portal_accounts where user_id=u)));
end $$;
create table public.portal_phone_verifications(
 tenant_id uuid not null references public.tenants(id),user_id uuid not null references auth.users(id) on delete cascade,
 customer_id uuid not null,phone text not null,verification_sid text not null check(verification_sid~'^VE[0-9a-fA-F]{32}$'),
 expires_at timestamptz not null,verified_at timestamptz,
 primary key(tenant_id,user_id),foreign key(tenant_id,customer_id) references public.customers(tenant_id,id)
);
alter table public.portal_phone_verifications enable row level security;
revoke all on public.portal_phone_verifications from public,anon,authenticated;
-- The trusted server can read/record only the current registered customer's phone, with no public write access.
create function public.portal_phone_record(p_slug text,p_user_id uuid,p_phone text,p_sid text,p_approved boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare t uuid;c uuid;
begin
 select tenant_id into t from public.portal_business(p_slug);
 select a.customer_id into c from public.portal_accounts a join public.customers cu on cu.tenant_id=a.tenant_id and cu.id=a.customer_id and cu.status='active' and cu.phone_e164=p_phone and lower(cu.email::text)=a.verified_email join auth.users u on u.id=a.user_id and u.email_confirmed_at is not null and lower(u.email)=a.verified_email and (u.banned_until is null or u.banned_until<=now()) where a.tenant_id=t and a.user_id=p_user_id;
 if c is null or p_sid is null or p_sid!~'^VE[0-9a-fA-F]{32}$' or p_phone!~'^\\+923[0-9]{9}$' then return false; end if;
 if p_approved then
 update public.portal_phone_verifications set verified_at=now() where tenant_id=t and user_id=p_user_id and customer_id=c and phone=p_phone and verification_sid=p_sid and expires_at>now() and verified_at is null;
 if not found then return false; end if;
 perform private.log_audit_event('portal.phone_verified',t,'customer',c::text,'success','{}');
 else
 insert into public.portal_phone_verifications(tenant_id,user_id,customer_id,phone,verification_sid,expires_at) values(t,p_user_id,c,p_phone,p_sid,now()+interval '10 minutes') on conflict(tenant_id,user_id) do update set customer_id=excluded.customer_id,phone=excluded.phone,verification_sid=excluded.verification_sid,expires_at=excluded.expires_at,verified_at=null;
 end if;
 return true;
end $$;
revoke all on function public.portal_phone_record(text,uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.portal_phone_record(text,uuid,text,text,boolean) to service_role;
create function public.portal_phone_challenge(p_slug text,p_user_id uuid) returns text
language sql stable security definer set search_path='' as $$
 select v.verification_sid from public.portal_business(p_slug) b join public.portal_phone_verifications v on v.tenant_id=b.tenant_id join public.portal_accounts a on a.tenant_id=v.tenant_id and a.user_id=v.user_id and a.customer_id=v.customer_id join public.customers c on c.tenant_id=a.tenant_id and c.id=a.customer_id and c.phone_e164=v.phone and c.status='active' and lower(c.email::text)=a.verified_email
 where v.user_id=p_user_id and v.expires_at>now() and v.verified_at is null;
$$;
revoke all on function public.portal_phone_challenge(text,uuid) from public,anon,authenticated;
grant execute on function public.portal_phone_challenge(text,uuid) to service_role;
create function public.portal_phone_status(p_slug text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.portal_business(p_slug) b join public.portal_phone_verifications v on v.tenant_id=b.tenant_id join public.customers c on c.tenant_id=v.tenant_id and c.id=v.customer_id and c.phone_e164=v.phone where v.user_id=auth.uid() and v.verified_at is not null and private.portal_owns(v.tenant_id,v.customer_id));
$$;
revoke all on function public.portal_phone_status(text) from public,anon,authenticated;
grant execute on function public.portal_phone_status(text) to authenticated;
create or replace function public.portal_dashboard(p_slug text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t uuid;c uuid; packages jsonb:='[]'; 
begin
 select tenant_id into t from public.portal_business(p_slug);
 select customer_id into c from public.portal_accounts where tenant_id=t and user_id=auth.uid();
 if not private.portal_owns(t,c) then return jsonb_build_object('registered',false); end if;
 if to_regclass('public.package_purchases') is not null then execute 'select coalesce(jsonb_agg(to_jsonb(p)),''[]'') from (select id,plan_name,sessions_total,sessions_remaining,starts_on,expires_on,status from public.package_purchases where tenant_id=$1 and customer_id=$2 order by created_at desc limit 100) p' into packages using t,c; end if;
 return jsonb_build_object('registered',true,'profile',(select jsonb_build_object('name',full_name,'phone',phone_e164,'email',email) from public.customers where tenant_id=t and id=c),
 'appointments',(select coalesce(jsonb_agg(to_jsonb(a)), '[]') from (select ap.id,ap.version,ap.branch_id,ap.service_id,ap.staff_id,ap.starts_at,ap.ends_at,ap.status,ap.price_paisa,s.name as service_name,b.name as branch_name,sp.display_name as staff_name from public.appointments ap join public.services s on s.id=ap.service_id join public.branches b on b.id=ap.branch_id join public.staff_profiles sp on sp.id=ap.staff_id where ap.tenant_id=t and ap.customer_id=c order by ap.starts_at desc limit 100) a),
 'invoices',(select coalesce(jsonb_agg(to_jsonb(i)), '[]') from (select id,appointment_id,branch_id,version,total_paisa,paid_paisa,status,created_at from public.invoices where tenant_id=t and customer_id=c order by created_at desc limit 100) i),'packages',packages);
end $$;
revoke all on function public.portal_dashboard(text) from public,anon,authenticated;
grant execute on function public.portal_dashboard(text) to authenticated;
