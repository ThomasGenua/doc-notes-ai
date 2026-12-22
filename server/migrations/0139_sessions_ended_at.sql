-- "Sign out everywhere" now ends access at once.
--
-- It revoked every refresh token, which stops a session being renewed, but the
-- access token already on the other device kept working until it expired, up to
-- fifteen minutes later. The control exists for a lost or stolen laptop, so
-- those are the fifteen minutes that matter.
--
-- Every signed-in request already reads this row to check for a suspension
-- (server/src/auth/account-state.ts); it now also refuses a token issued before
-- this moment. Set by sign-out-everywhere, a changed or reset password, and a
-- suspension. NULL means it has never been needed.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS sessions_ended_at timestamptz;

COMMENT ON COLUMN public.users.sessions_ended_at IS
  'Access tokens issued before this moment are refused. NULL: none have been ended early.';
