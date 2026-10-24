-- Server-owned usage ledger for enforceable GPTDoc plan limits.
-- Reservations make concurrent requests count atomically without holding a
-- database transaction open while an AI provider is processing PHI.

CREATE TABLE IF NOT EXISTS public.gptdoc_usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  plan_key text NOT NULL REFERENCES public.gptdoc_plans(key),
  usage_type text NOT NULL CHECK (usage_type IN ('ai_note', 'transcription_second')),
  units integer NOT NULL CHECK (units > 0),
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'consumed', 'released')),
  reserved_until timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS gptdoc_usage_events_user_period_idx
  ON public.gptdoc_usage_events (user_id, usage_type, created_at DESC)
  WHERE status IN ('reserved', 'consumed');

ALTER TABLE public.gptdoc_usage_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gptdoc_usage_events FROM authenticated;
GRANT SELECT ON public.gptdoc_usage_events TO authenticated;
GRANT ALL ON public.gptdoc_usage_events TO service_role;

CREATE POLICY "users read their GPTDoc usage"
  ON public.gptdoc_usage_events FOR SELECT TO authenticated
  USING (user_id=auth.uid());

-- The browser must never receive general UPDATE rights to the ledger. A
-- narrowly-scoped function lets the actor-bound note transaction consume only
-- its own existing reservation without changing units, plan or usage type.
CREATE OR REPLACE FUNCTION public.consume_own_gptdoc_usage(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE changed integer;
BEGIN
  UPDATE public.gptdoc_usage_events
     SET status='consumed',consumed_at=now(),updated_at=now()
   WHERE id=p_id AND user_id=auth.uid() AND status='reserved';
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_own_gptdoc_usage(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_own_gptdoc_usage(uuid) TO authenticated;

COMMENT ON TABLE public.gptdoc_usage_events IS
  'Server-owned reservations and completed usage for GPTDoc SaaS entitlements; contains no clinical content.';
COMMENT ON FUNCTION public.consume_own_gptdoc_usage(uuid) IS
  'Atomically consumes one existing usage reservation owned by the current authenticated actor.';

-- Preserve the current month's displayed note usage at cutover. These are
-- aggregate billing units; note content and patient identity are not copied.
INSERT INTO public.gptdoc_usage_events
  (id,user_id,plan_key,usage_type,units,status,reserved_until,consumed_at,created_at,updated_at)
SELECT n.id,n.physician_id,
       COALESCE((
         SELECT s.plan_key
           FROM public.gptdoc_subscriptions s
          WHERE s.user_id=n.physician_id AND s.status IN ('active','trialing')
       ),'free'),
       'ai_note',1,'consumed',n.created_at,n.created_at,n.created_at,n.created_at
  FROM public.patient_notes n
 WHERE n.created_at >= date_trunc('month',now())
ON CONFLICT (id) DO NOTHING;
