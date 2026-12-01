DROP FUNCTION IF EXISTS public.nexus_mark_my_notifications_read(uuid);

REVOKE UPDATE ON core.notifications FROM authenticated;
GRANT UPDATE (read_at) ON core.notifications TO authenticated;

CREATE POLICY notifications_update_own_read_at
ON core.notifications FOR UPDATE TO authenticated
USING (
  core.is_tenant_member(tenant_id)
  AND user_id = (SELECT auth.uid())
)
WITH CHECK (
  core.is_tenant_member(tenant_id)
  AND user_id = (SELECT auth.uid())
);
