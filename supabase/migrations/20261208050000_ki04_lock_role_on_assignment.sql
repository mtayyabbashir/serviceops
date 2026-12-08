-- KI-04 (FEAT-004 review m5): the membership_roles consistency trigger read the role without a lock, so an
-- assignment could commit alongside a concurrent scope change or archive of the same role and leave an
-- inconsistent row (for example an organization-scoped role assigned to a branch). Taking FOR SHARE on the
-- role row conflicts with the row lock an UPDATE of roles holds: whichever runs second waits, then sees the
-- other's committed result (the insert re-reads the new scope or status; guard_role_update sees the new
-- assignment). Covers every assignment path, since they all insert through this trigger.
create or replace function private.check_membership_role() returns trigger
language plpgsql set search_path = '' as $$
declare
  r record;
begin
  select tenant_id, scope, status into r from public.roles where id = new.role_id for share;
  if not found then
    raise exception 'role not found' using errcode = '23503';
  end if;
  if r.tenant_id is not null and r.tenant_id <> new.tenant_id then
    raise exception 'role belongs to another tenant' using errcode = '23514';
  end if;
  if r.status <> 'active' then
    raise exception 'role is archived' using errcode = '23514';
  end if;
  if r.scope = 'branch' and new.branch_id is null then
    raise exception 'branch-scoped role requires a branch' using errcode = '23514';
  end if;
  if r.scope = 'organization' and new.branch_id is not null then
    raise exception 'organization-scoped role must not have a branch' using errcode = '23514';
  end if;
  return new;
end;
$$;
