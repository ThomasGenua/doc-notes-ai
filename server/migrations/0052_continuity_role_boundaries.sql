-- Self-service administration must not allow an invited admin to make themself
-- an owner, remove an owner, or manage another admin. Owner transfer remains
-- an operator procedure; providers/staff can still be managed by an admin.
CREATE FUNCTION public.guard_practice_role_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE actor uuid:=auth.uid(); actor_role text;
BEGIN
  IF actor IS NULL THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  -- An authorized deletion of the entire practice has already removed the
  -- parent row; allow its FK cleanup without permitting a standalone removal.
  IF TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM public.practices WHERE id=OLD.practice_id) THEN RETURN OLD; END IF;
  SELECT role INTO actor_role FROM public.practice_members
    WHERE practice_id=OLD.practice_id AND user_id=actor AND is_active;
  IF actor_role IS NULL OR actor_role NOT IN ('owner','admin') OR OLD.role='owner'
    OR (actor_role='admin' AND OLD.role='admin') THEN
    RAISE EXCEPTION 'membership change requires an authorized owner or administrator' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' AND (NEW.role='owner' OR (actor_role='admin' AND NEW.role='admin')) THEN
    RAISE EXCEPTION 'this role cannot be granted by this administrator' USING ERRCODE='42501';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_practice_role_change BEFORE UPDATE OR DELETE ON public.practice_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_practice_role_change();

-- A backup needs to know WHO requested coverage, not just which clinic. Only
-- the intended active backup in that practice can resolve this identity.
CREATE FUNCTION public.coverage_request_identity(owner_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT coalesce(nullif(p.full_name,''),u.email) FROM public.clinic_work_coverage c
    JOIN public.users u ON u.id=c.physician_id LEFT JOIN public.profiles p ON p.user_id=u.id
    WHERE c.physician_id=owner_id AND c.backup_id=auth.uid()
      AND private.is_practice_member(auth.uid(),c.practice_id)
      AND private.is_practice_member(c.physician_id,c.practice_id);
$$;
REVOKE ALL ON FUNCTION public.coverage_request_identity(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.coverage_request_identity(uuid) TO authenticated,service_role;

-- Show the sender's account address so recipients can verify the sender as
-- well as the user-supplied clinic name. No directory/account search is added.
CREATE OR REPLACE FUNCTION public.practice_invitation_options() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE actor uuid:=auth.uid(); account_email text; result jsonb;
BEGIN
  SELECT lower(u.email) INTO account_email FROM public.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL;
  IF account_email IS NULL THEN RAISE EXCEPTION 'verified account required' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object(
    'practices',coalesce((SELECT jsonb_agg(x) FROM (SELECT p.id,p.name,m.role FROM public.practices p
      JOIN public.practice_members m ON m.practice_id=p.id WHERE m.user_id=actor AND m.is_active AND m.role IN ('owner','admin') ORDER BY p.name,p.id LIMIT 100) x),'[]'::jsonb),
    'items',coalesce((SELECT jsonb_agg(x) FROM (SELECT i.id,i.practice_id,p.name AS practice_name,i.recipient_email,i.role,i.state,i.expires_at,i.created_at,
        sender.email AS sender_email,i.expires_at<=now() AS expired,i.invited_by=actor AS is_creator,i.recipient_email=account_email AS is_recipient
      FROM public.practice_invitations i JOIN public.practices p ON p.id=i.practice_id JOIN public.users sender ON sender.id=i.invited_by
      WHERE i.recipient_email=account_email OR EXISTS(SELECT 1 FROM public.practice_members m WHERE m.practice_id=i.practice_id AND m.user_id=actor AND m.is_active AND m.role IN ('owner','admin'))
      ORDER BY i.created_at DESC,i.id DESC LIMIT 101) x),'[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;
