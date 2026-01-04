-- Create lab_orders table for lab order tracking
CREATE TABLE public.lab_orders (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id),
  patient_name TEXT NOT NULL,
  order_date TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  test_name TEXT NOT NULL,
  test_code TEXT,
  priority TEXT DEFAULT 'routine',
  status TEXT DEFAULT 'pending',
  requisition_number TEXT,
  ordering_diagnosis TEXT,
  notes TEXT,
  result_id UUID REFERENCES public.lab_results(id),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable Row Level Security
ALTER TABLE public.lab_orders ENABLE ROW LEVEL SECURITY;

-- Create RLS policies
CREATE POLICY "Users can view their own lab orders" 
ON public.lab_orders 
FOR SELECT 
USING (auth.uid() = physician_id);

CREATE POLICY "Users can create lab orders" 
ON public.lab_orders 
FOR INSERT 
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Users can update their own lab orders" 
ON public.lab_orders 
FOR UPDATE 
USING (auth.uid() = physician_id);

CREATE POLICY "Users can delete their own lab orders" 
ON public.lab_orders 
FOR DELETE 
USING (auth.uid() = physician_id);

-- Create trigger for automatic timestamp updates
CREATE TRIGGER update_lab_orders_updated_at
BEFORE UPDATE ON public.lab_orders
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();

-- Enable realtime for remaining tables (appointments already enabled)
ALTER PUBLICATION supabase_realtime ADD TABLE public.clinical_alerts;
ALTER PUBLICATION supabase_realtime ADD TABLE public.tasks;
ALTER PUBLICATION supabase_realtime ADD TABLE public.lab_orders;