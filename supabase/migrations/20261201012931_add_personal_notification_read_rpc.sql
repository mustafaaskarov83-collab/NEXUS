CREATE OR REPLACE FUNCTION public.nexus_mark_my_notifications_read(p_tenant_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  changed_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT core.is_tenant_member(p_tenant_id) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  UPDATE core.notifications
     SET read_at = now()
   WHERE tenant_id = p_tenant_id
     AND user_id = auth.uid()
     AND read_at IS NULL;

  GET DIAGNOSTICS changed_count = ROW_COUNT;
  RETURN changed_count;
END;
$$;

REVOKE ALL ON FUNCTION public.nexus_mark_my_notifications_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexus_mark_my_notifications_read(uuid) TO authenticated;
