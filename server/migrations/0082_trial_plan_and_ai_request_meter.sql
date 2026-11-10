-- A trial plan for the usage ledger, and a meter for the model calls behind it.
--
-- A new account may write a set number of notes before subscribing
-- (TRIAL_NOTE_LIMIT; the rule is server/src/billing/access-rule.ts). The ledger's plan_key is a
-- foreign key to gptdoc_plans, so the trial needs a row to point at. The row is
-- inactive: it is not for sale, is not listed with the plans, and carries no
-- limits of its own, because the cap is a deployment setting and counts for the
-- life of the account, not per month.
--
-- Notes are not all the operator pays for on a trial account: every model call
-- is. ai_request counts those calls for trial accounts, so a trial cannot be
-- used as a free model endpoint by never saving a note.
ALTER TABLE public.gptdoc_plans DROP CONSTRAINT IF EXISTS gptdoc_plans_key_check;
ALTER TABLE public.gptdoc_plans ADD CONSTRAINT gptdoc_plans_key_check
  CHECK (key IN ('free', 'trial', 'pro_monthly', 'pro_yearly'));

INSERT INTO public.gptdoc_plans
  (key, name, amount_cents, currency, billing_interval, monthly_note_limit, monthly_audio_minutes, features, is_active)
VALUES ('trial', 'Trial', 0, 'cad', NULL, NULL, NULL, '[]'::jsonb, false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.gptdoc_usage_events DROP CONSTRAINT IF EXISTS gptdoc_usage_events_usage_type_check;
ALTER TABLE public.gptdoc_usage_events ADD CONSTRAINT gptdoc_usage_events_usage_type_check
  CHECK (usage_type IN ('ai_note', 'transcription_second', 'ai_request'));
