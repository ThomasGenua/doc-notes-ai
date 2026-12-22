-- A clinic membership belongs to an account, and goes with it.
--
-- practice_members.user_id named an account with no foreign key, and deleting
-- an account left its memberships behind. A receptionist who had deleted their
-- account went on holding a paid office staff seat, ahead of somebody who works
-- there; an owner who had went on being the only one able to manage the
-- clinic's plan. Nobody could take either out: every screen lists the accounts
-- that exist.
--
-- An owner whose clinic has other clinicians is asked to hand it over before
-- the account can be deleted (server/src/account/delete.ts), so this does not
-- leave a working clinic without one.
DELETE FROM public.practice_members m
 WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = m.user_id);

ALTER TABLE public.practice_members
  ADD CONSTRAINT practice_members_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
