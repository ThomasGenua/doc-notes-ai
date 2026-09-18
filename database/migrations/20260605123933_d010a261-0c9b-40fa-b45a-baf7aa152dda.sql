-- Restrict Realtime subscriptions: physicians can only receive change events
-- on channels whose topic encodes their own auth.uid().
-- Topic convention: "{resource}:{physician_uuid}[:...]" e.g. "appointments:<uuid>"

ALTER TABLE IF EXISTS realtime.messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "physicians_own_topic_select" ON realtime.messages;
CREATE POLICY "physicians_own_topic_select"
ON realtime.messages
FOR SELECT
TO authenticated
USING (
  -- Allow when the 2nd colon-delimited segment of the topic equals the user's uid
  (split_part(realtime.topic(), ':', 2))::uuid = auth.uid()
);

DROP POLICY IF EXISTS "physicians_own_topic_insert" ON realtime.messages;
CREATE POLICY "physicians_own_topic_insert"
ON realtime.messages
FOR INSERT
TO authenticated
WITH CHECK (
  (split_part(realtime.topic(), ':', 2))::uuid = auth.uid()
);
