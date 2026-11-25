-- Optional physician-owned alias; existing dot shortcuts keep working.
ALTER TABLE public.scribe_phrases ADD COLUMN spoken_trigger text
 CHECK(spoken_trigger IS NULL OR length(btrim(spoken_trigger)) BETWEEN 1 AND 60);
CREATE UNIQUE INDEX scribe_spoken_trigger_per_owner ON public.scribe_phrases(physician_id,lower(spoken_trigger)) WHERE spoken_trigger IS NOT NULL;
