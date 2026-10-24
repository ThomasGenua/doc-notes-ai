
-- Provider Productivity table
CREATE TABLE public.provider_productivity (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  visit_date DATE NOT NULL,
  patient_id UUID,
  patient_name TEXT,
  appointment_id UUID,
  cpt_code TEXT,
  rvu_work NUMERIC DEFAULT 0,
  rvu_practice NUMERIC DEFAULT 0,
  rvu_malpractice NUMERIC DEFAULT 0,
  rvu_total NUMERIC DEFAULT 0,
  visit_duration_minutes INTEGER,
  charge_amount NUMERIC DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.provider_productivity ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own productivity" ON public.provider_productivity FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own productivity" ON public.provider_productivity FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own productivity" ON public.provider_productivity FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own productivity" ON public.provider_productivity FOR DELETE USING (auth.uid() = physician_id);

-- Inventory Items table
CREATE TABLE public.inventory_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  item_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'supply',
  sku TEXT,
  current_quantity INTEGER NOT NULL DEFAULT 0,
  reorder_level INTEGER DEFAULT 10,
  unit TEXT DEFAULT 'each',
  lot_number TEXT,
  expiration_date DATE,
  supplier TEXT,
  cost_per_unit NUMERIC,
  location TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own inventory" ON public.inventory_items FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own inventory" ON public.inventory_items FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own inventory" ON public.inventory_items FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own inventory" ON public.inventory_items FOR DELETE USING (auth.uid() = physician_id);

-- Inventory Transactions table
CREATE TABLE public.inventory_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  item_id UUID REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  transaction_type TEXT NOT NULL DEFAULT 'usage',
  quantity INTEGER NOT NULL,
  patient_id UUID,
  patient_name TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.inventory_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own transactions" ON public.inventory_transactions FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own transactions" ON public.inventory_transactions FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own transactions" ON public.inventory_transactions FOR DELETE USING (auth.uid() = physician_id);

-- Custom Forms table
CREATE TABLE public.custom_forms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  form_name TEXT NOT NULL,
  description TEXT,
  category TEXT DEFAULT 'general',
  fields JSONB NOT NULL DEFAULT '[]',
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.custom_forms ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own forms" ON public.custom_forms FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own forms" ON public.custom_forms FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own forms" ON public.custom_forms FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own forms" ON public.custom_forms FOR DELETE USING (auth.uid() = physician_id);

-- Custom Form Submissions table
CREATE TABLE public.custom_form_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  form_id UUID REFERENCES public.custom_forms(id) ON DELETE CASCADE,
  patient_id UUID,
  patient_name TEXT,
  responses JSONB NOT NULL DEFAULT '{}',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.custom_form_submissions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own submissions" ON public.custom_form_submissions FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own submissions" ON public.custom_form_submissions FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own submissions" ON public.custom_form_submissions FOR DELETE USING (auth.uid() = physician_id);
