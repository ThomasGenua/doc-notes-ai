-- Create practices table for multi-provider support
CREATE TABLE public.practices (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  email TEXT,
  website TEXT,
  tax_id TEXT,
  npi TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS on practices
ALTER TABLE public.practices ENABLE ROW LEVEL SECURITY;

-- Create practice_members table to link users to practices
CREATE TABLE public.practice_members (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  practice_id UUID NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'provider', 'staff')) DEFAULT 'provider',
  is_active BOOLEAN NOT NULL DEFAULT true,
  joined_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  UNIQUE(practice_id, user_id)
);

-- Enable RLS on practice_members
ALTER TABLE public.practice_members ENABLE ROW LEVEL SECURITY;

-- Create security definer function to check practice membership
CREATE OR REPLACE FUNCTION public.is_practice_member(check_user_id UUID, check_practice_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.practice_members 
    WHERE user_id = check_user_id 
    AND practice_id = check_practice_id 
    AND is_active = true
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Create function to check if user is practice admin/owner
CREATE OR REPLACE FUNCTION public.is_practice_admin(check_user_id UUID, check_practice_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.practice_members 
    WHERE user_id = check_user_id 
    AND practice_id = check_practice_id 
    AND role IN ('owner', 'admin')
    AND is_active = true
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- RLS policies for practices
CREATE POLICY "Members can view their practices"
ON public.practices FOR SELECT
USING (
  EXISTS (
    SELECT 1 FROM public.practice_members 
    WHERE practice_members.practice_id = practices.id 
    AND practice_members.user_id = auth.uid()
    AND practice_members.is_active = true
  )
);

CREATE POLICY "Users can create practices"
ON public.practices FOR INSERT
WITH CHECK (true);

CREATE POLICY "Admins can update their practices"
ON public.practices FOR UPDATE
USING (public.is_practice_admin(auth.uid(), id));

CREATE POLICY "Owners can delete their practices"
ON public.practices FOR DELETE
USING (
  EXISTS (
    SELECT 1 FROM public.practice_members 
    WHERE practice_members.practice_id = practices.id 
    AND practice_members.user_id = auth.uid()
    AND practice_members.role = 'owner'
    AND practice_members.is_active = true
  )
);

-- RLS policies for practice_members
CREATE POLICY "Members can view practice members"
ON public.practice_members FOR SELECT
USING (public.is_practice_member(auth.uid(), practice_id));

CREATE POLICY "Admins can manage practice members"
ON public.practice_members FOR INSERT
WITH CHECK (public.is_practice_admin(auth.uid(), practice_id) OR 
  (user_id = auth.uid() AND role = 'owner'));

CREATE POLICY "Admins can update practice members"
ON public.practice_members FOR UPDATE
USING (public.is_practice_admin(auth.uid(), practice_id));

CREATE POLICY "Admins can remove practice members"
ON public.practice_members FOR DELETE
USING (public.is_practice_admin(auth.uid(), practice_id));

-- Add triggers for updated_at
CREATE TRIGGER update_practices_updated_at
BEFORE UPDATE ON public.practices
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_practice_members_updated_at
BEFORE UPDATE ON public.practice_members
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();