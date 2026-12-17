-- Per-service outcomes are immutable with the signed receipt revision.
ALTER TABLE private.visit_account_events ADD COLUMN service_lines jsonb
  CHECK (service_lines IS NULL OR
         (jsonb_typeof(service_lines) = 'array' AND jsonb_array_length(service_lines) BETWEEN 1 AND 20));
