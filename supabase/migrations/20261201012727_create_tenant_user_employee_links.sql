ALTER TABLE hr.employees
  ADD CONSTRAINT employees_tenant_id_id_key UNIQUE (tenant_id, id);

CREATE TABLE core.user_employee_links (
  tenant_id uuid NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_employee_links_pkey PRIMARY KEY (tenant_id, user_id),
  CONSTRAINT user_employee_links_employee_unique UNIQUE (tenant_id, employee_id),
  CONSTRAINT user_employee_links_employee_tenant_fkey
    FOREIGN KEY (tenant_id, employee_id)
    REFERENCES hr.employees (tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE core.user_employee_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_employee_links_select
ON core.user_employee_links FOR SELECT TO authenticated
USING (
  core.is_tenant_member(tenant_id)
  AND (user_id = (SELECT auth.uid()) OR core.has_permission(tenant_id, 'users.manage'))
);

CREATE POLICY user_employee_links_insert
ON core.user_employee_links FOR INSERT TO authenticated
WITH CHECK (
  core.is_tenant_member(tenant_id)
  AND core.has_permission(tenant_id, 'users.manage')
);

CREATE POLICY user_employee_links_update
ON core.user_employee_links FOR UPDATE TO authenticated
USING (
  core.is_tenant_member(tenant_id)
  AND core.has_permission(tenant_id, 'users.manage')
)
WITH CHECK (
  core.is_tenant_member(tenant_id)
  AND core.has_permission(tenant_id, 'users.manage')
);

CREATE POLICY user_employee_links_delete
ON core.user_employee_links FOR DELETE TO authenticated
USING (
  core.is_tenant_member(tenant_id)
  AND core.has_permission(tenant_id, 'users.manage')
);

GRANT SELECT, INSERT, UPDATE, DELETE ON core.user_employee_links TO authenticated;
