-- Add denial tracking columns to claims table
ALTER TABLE claims ADD COLUMN IF NOT EXISTS denial_code text;
ALTER TABLE claims ADD COLUMN IF NOT EXISTS appealed_at timestamp with time zone;