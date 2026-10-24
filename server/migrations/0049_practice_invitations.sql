-- An invitation is a locator, not a bearer credential. Acceptance requires
-- the currently authenticated, verified email address recorded on users.
CREATE TABLE public.practice_invitations (
  id uuid PRIMARY KEY,
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  invited_by uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  recipient_email text NOT NULL CHECK(length(recipient_email) BETWEEN 3 AND 254 AND recipient_email=lower(btrim(recipient_email))),
  role text NOT NULL CHECK(role IN ('admin','provider','staff')),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','declined','revoked')),
  accepted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days',
  responded_at timestamptz,
  CHECK(expires_at>created_at)
);
CREATE INDEX practice_invitation_recipient ON public.practice_invitations(recipient_email,state,created_at);
ALTER TABLE public.practice_invitations ENABLE ROW LEVEL SECURITY;
CREATE POLICY invitation_workflow_only ON public.practice_invitations TO authenticated USING(false) WITH CHECK(false);
REVOKE ALL ON public.practice_invitations FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.practice_invitation_options() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE actor uuid:=auth.uid(); account_email text; result jsonb;
BEGIN
  SELECT lower(u.email) INTO account_email FROM public.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL;
  IF account_email IS NULL THEN RAISE EXCEPTION 'verified account required' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object(
    'practices',coalesce((SELECT jsonb_agg(x) FROM (SELECT p.id,p.name,m.role FROM public.practices p
      JOIN public.practice_members m ON m.practice_id=p.id WHERE m.user_id=actor AND m.is_active AND m.role IN ('owner','admin') ORDER BY p.name,p.id LIMIT 100) x),'[]'::jsonb),
    'items',coalesce((SELECT jsonb_agg(x) FROM (SELECT i.id,i.practice_id,p.name AS practice_name,i.recipient_email,i.role,i.state,i.expires_at,i.created_at,
        i.expires_at<=now() AS expired,i.invited_by=actor AS is_creator,i.recipient_email=account_email AS is_recipient
      FROM public.practice_invitations i JOIN public.practices p ON p.id=i.practice_id
      WHERE i.recipient_email=account_email OR EXISTS(SELECT 1 FROM public.practice_members m WHERE m.practice_id=i.practice_id AND m.user_id=actor AND m.is_active AND m.role IN ('owner','admin'))
      ORDER BY i.created_at DESC,i.id DESC LIMIT 101) x),'[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;

CREATE FUNCTION public.practice_invitation_change(operation text, payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE actor uuid:=auth.uid(); email text; invitation public.practice_invitations; admin_role text; target_email text;
BEGIN
  SELECT lower(u.email) INTO email FROM public.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL;
  IF email IS NULL THEN RAISE EXCEPTION 'verified account required' USING ERRCODE='42501'; END IF;
  IF operation='create' THEN
    SELECT m.role INTO admin_role FROM public.practice_members m WHERE m.practice_id=(payload->>'practiceId')::uuid
      AND m.user_id=actor AND m.is_active AND m.role IN ('owner','admin') FOR SHARE;
    IF admin_role IS NULL OR ((payload->>'role')='admin' AND admin_role<>'owner') THEN
      RAISE EXCEPTION 'an authorized practice administrator is required' USING ERRCODE='42501'; END IF;
    target_email:=lower(btrim(payload->>'email'));
    IF target_email IS NULL OR target_email=email OR target_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
      OR length(target_email)>254 OR (payload->>'role') NOT IN ('admin','provider','staff') THEN
      RAISE EXCEPTION 'invalid invitation'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('invite:'||(payload->>'id')));
    SELECT * INTO invitation FROM public.practice_invitations WHERE id=(payload->>'id')::uuid FOR UPDATE;
    IF FOUND THEN
      IF invitation.invited_by<>actor OR invitation.practice_id<>(payload->>'practiceId')::uuid OR invitation.role<>payload->>'role' OR invitation.recipient_email<>target_email THEN
        RAISE EXCEPTION 'invitation identity already used'; END IF;
      RETURN jsonb_build_object('id',invitation.id,'state',invitation.state,'expiresAt',invitation.expires_at);
    END IF;
    IF (SELECT count(*) FROM public.practice_invitations WHERE practice_id=(payload->>'practiceId')::uuid AND state='pending' AND expires_at>now())>=100 THEN
      RAISE EXCEPTION 'too many pending invitations'; END IF;
    INSERT INTO public.practice_invitations(id,practice_id,invited_by,recipient_email,role)
      VALUES((payload->>'id')::uuid,(payload->>'practiceId')::uuid,actor,target_email,payload->>'role') RETURNING * INTO invitation;
  ELSE
    SELECT * INTO invitation FROM public.practice_invitations WHERE id=(payload->>'id')::uuid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invitation unavailable' USING ERRCODE='42501'; END IF;
    IF operation='revoke' THEN
      SELECT m.role INTO admin_role FROM public.practice_members m WHERE m.practice_id=invitation.practice_id AND m.user_id=actor AND m.is_active AND m.role IN ('owner','admin') FOR SHARE;
      IF admin_role IS NULL OR (invitation.role='admin' AND admin_role<>'owner') THEN RAISE EXCEPTION 'invitation unavailable' USING ERRCODE='42501'; END IF;
      IF invitation.state='revoked' THEN RETURN jsonb_build_object('id',invitation.id,'state',invitation.state); END IF;
    ELSIF operation IN ('accept','decline') THEN
      IF invitation.recipient_email<>email THEN RAISE EXCEPTION 'invitation unavailable' USING ERRCODE='42501'; END IF;
      IF operation='accept' AND invitation.state='accepted' AND invitation.accepted_by=actor AND EXISTS(
        SELECT 1 FROM public.practice_members m WHERE m.practice_id=invitation.practice_id AND m.user_id=actor AND m.is_active) THEN
        RETURN jsonb_build_object('id',invitation.id,'state',invitation.state);
      END IF;
      IF operation='decline' AND invitation.state='declined' THEN RETURN jsonb_build_object('id',invitation.id,'state',invitation.state); END IF;
    ELSE RAISE EXCEPTION 'invalid invitation action'; END IF;
    IF invitation.state<>'pending' OR invitation.expires_at<=now() THEN RAISE EXCEPTION 'invitation no longer pending'; END IF;
    IF operation='accept' THEN
      -- A removed/demoted inviter cannot grant access through an old link.
      SELECT m.role INTO admin_role FROM public.practice_members m WHERE m.practice_id=invitation.practice_id AND m.user_id=invitation.invited_by AND m.is_active AND m.role IN ('owner','admin') FOR SHARE;
      IF admin_role IS NULL OR (invitation.role='admin' AND admin_role<>'owner') THEN RAISE EXCEPTION 'inviter no longer authorized' USING ERRCODE='42501'; END IF;
      -- Never use an invitation to replace, elevate or reactivate a membership.
      IF EXISTS(SELECT 1 FROM public.practice_members WHERE practice_id=invitation.practice_id AND user_id=actor) THEN RAISE EXCEPTION 'membership already exists'; END IF;
      INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES(invitation.practice_id,actor,invitation.role,true);
    END IF;
    UPDATE public.practice_invitations SET state=CASE operation WHEN 'accept' THEN 'accepted' WHEN 'decline' THEN 'declined' ELSE 'revoked' END,
      accepted_by=CASE WHEN operation='accept' THEN actor ELSE NULL END,responded_at=now() WHERE id=invitation.id RETURNING * INTO invitation;
  END IF;
  INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values)
    VALUES(actor,actor,'update','practice_invitations',invitation.id,jsonb_build_object('operation',operation,'role',invitation.role,'practice_id',invitation.practice_id));
  RETURN jsonb_build_object('id',invitation.id,'state',invitation.state,'expiresAt',invitation.expires_at);
END $$;
REVOKE ALL ON FUNCTION public.practice_invitation_options(),public.practice_invitation_change(text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.practice_invitation_options(),public.practice_invitation_change(text,jsonb) TO authenticated,service_role;
