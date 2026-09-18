-- Add country field to profiles table for Canada/US localization
ALTER TABLE public.profiles 
ADD COLUMN IF NOT EXISTS country TEXT DEFAULT 'US' CHECK (country IN ('US', 'CA'));

-- Add comment for documentation
COMMENT ON COLUMN public.profiles.country IS 'User country preference: US (United States) or CA (Canada)';