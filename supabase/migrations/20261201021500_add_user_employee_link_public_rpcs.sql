-- Keep core schema private from the browser Data API while exposing
-- narrowly scoped, RLS-enforced RPCs for employee/user associations.
create or replace function public.nexus_list_user_employee_links()
returns table (
  tenant_id uuid,
  user_id uuid,
  employee_id uuid,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select l.tenant_id, l.user_id, l.employee_id, l.created_at, l.updated_at
  from core.user_employee_links as l;
$$;

revoke all on function public.nexus_list_user_employee_links() from public, anon;
grant execute on function public.nexus_list_user_employee_links() to authenticated;

create or replace function public.nexus_set_user_employee_link(
  p_tenant_id uuid,
  p_user_id uuid,
  p_employee_id uuid default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_tenant_id is null or p_user_id is null then
    raise exception 'Tenant and user are required';
  end if;

  if not core.is_tenant_member(p_tenant_id)
     or not core.has_permission(p_tenant_id, 'users.manage') then
    raise exception 'Not allowed to manage users in this tenant';
  end if;

  if not exists (
    select 1
    from core.memberships as m
    where m.tenant_id = p_tenant_id
      and m.user_id = p_user_id
      and m.status = 'active'
  ) then
    raise exception 'User does not have an active membership in this tenant';
  end if;

  if p_employee_id is null then
    delete from core.user_employee_links
    where tenant_id = p_tenant_id
      and user_id = p_user_id;
    return;
  end if;

  if not exists (
    select 1
    from hr.employees as e
    where e.tenant_id = p_tenant_id
      and e.id = p_employee_id
  ) then
    raise exception 'Employee does not belong to this tenant';
  end if;

  insert into core.user_employee_links (
    tenant_id, user_id, employee_id, updated_at
  )
  values (
    p_tenant_id, p_user_id, p_employee_id, now()
  )
  on conflict (tenant_id, user_id)
  do update set
    employee_id = excluded.employee_id,
    updated_at = now();
end;
$$;

revoke all on function public.nexus_set_user_employee_link(uuid, uuid, uuid) from public, anon;
grant execute on function public.nexus_set_user_employee_link(uuid, uuid, uuid) to authenticated;
