-- A clinic can require two-factor authentication of everybody at its front
-- desk (docs/front-desk.md, "Two-factor at the front desk").
--
-- The front desk reads the day's patients, their phone numbers, addresses and
-- health card numbers. Two-factor was each staff member's own choice; this
-- lets the practice owner or an admin make it the clinic's rule. While it is
-- on, a staff member without two-factor keeps their seat but every front desk
-- route refuses them until they turn it on (server/src/frontdesk/access.ts).
--
-- Written only by the API server, like the other front desk tables (0093), so
-- it is not in the authz registry or src/lib/api/database.types.ts.
CREATE TABLE IF NOT EXISTS public.practice_front_desk_policy (
  practice_id uuid PRIMARY KEY REFERENCES public.practices(id) ON DELETE CASCADE,
  require_two_factor boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.practice_front_desk_policy ENABLE ROW LEVEL SECURITY;
CREATE POLICY practice_front_desk_policy_server_only ON public.practice_front_desk_policy
  TO authenticated USING (false) WITH CHECK (false);
REVOKE ALL ON public.practice_front_desk_policy FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.practice_front_desk_policy TO service_role;
