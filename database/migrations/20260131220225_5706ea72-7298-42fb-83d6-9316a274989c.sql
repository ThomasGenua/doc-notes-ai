-- Add 2FA fields to profiles table
ALTER TABLE public.profiles 
ADD COLUMN IF NOT EXISTS two_factor_secret TEXT,
ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS backup_codes TEXT[];

-- Create index for faster 2FA lookups
CREATE INDEX IF NOT EXISTS idx_profiles_two_factor ON public.profiles (user_id) WHERE two_factor_enabled = true;

-- Update RLS policies to allow users to update their own 2FA settings
-- First, drop existing update policy if it exists and recreate with 2FA columns
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles 
  FOR UPDATE 
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);