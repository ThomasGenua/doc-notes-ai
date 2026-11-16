-- Lab requisitions saved to the chart.
--
-- A requisition is written from the chart and the lab orders it covers
-- (src/lib/requisition.ts), reviewed and edited by the clinician, and saved
-- as an immutable chart_letters row of kind 'lab_requisition', like a
-- referral letter. Each lab order it covers points at that saved copy, so the
-- Lab Orders list can show which orders already have one.

ALTER TABLE public.chart_letters
  DROP CONSTRAINT IF EXISTS chart_letters_kind_check;
ALTER TABLE public.chart_letters
  ADD CONSTRAINT chart_letters_kind_check CHECK (kind IN ('referral_letter', 'work_note', 'completed_form', 'lab_requisition'));

ALTER TABLE public.lab_orders
  ADD COLUMN IF NOT EXISTS requisition_letter_id uuid REFERENCES public.chart_letters(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS lab_orders_requisition_letter
  ON public.lab_orders (requisition_letter_id) WHERE requisition_letter_id IS NOT NULL;

-- An order may only point at a saved requisition for the same clinician and
-- chart. Checked when the link is set, so a later chart merge that moves both
-- rows together is not re-litigated here.
CREATE OR REPLACE FUNCTION public.lab_order_requisition_on_chart() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.requisition_letter_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.requisition_letter_id IS DISTINCT FROM OLD.requisition_letter_id) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.chart_letters l
       WHERE l.id = NEW.requisition_letter_id
         AND l.kind = 'lab_requisition'
         AND l.physician_id = NEW.physician_id
         AND l.patient_id = NEW.patient_id
    ) THEN
      RAISE EXCEPTION 'The requisition is not a saved requisition on this chart' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS lab_orders_requisition_on_chart ON public.lab_orders;
CREATE TRIGGER lab_orders_requisition_on_chart
  BEFORE INSERT OR UPDATE OF requisition_letter_id ON public.lab_orders
  FOR EACH ROW EXECUTE FUNCTION public.lab_order_requisition_on_chart();
