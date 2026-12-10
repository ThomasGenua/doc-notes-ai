-- The default projection contains headings only. One explicitly reviewed instruction per
-- heading can be attached to a new community version without modifying older submissions.
ALTER TABLE private.community_templates ADD COLUMN instructions text[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(instructions) = 0 OR cardinality(instructions) = jsonb_array_length(headings));
