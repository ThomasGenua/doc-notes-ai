CREATE TABLE public.audit_log_reviews (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  audit_log_id UUID NOT NULL,
  reviewer_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'reviewed',
  note TEXT,
  reviewed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  CONSTRAINT audit_log_reviews_status_check CHECK (status IN ('reviewed', 'flagged', 'needs_follow_up')),
  CONSTRAINT audit_log_reviews_unique_review UNIQUE (audit_log_id, reviewer_id)
);

ALTER TABLE public.audit_log_reviews ENABLE ROW LEVEL SECURITY;

CREATE INDEX idx_audit_log_reviews_audit_log_id ON public.audit_log_reviews(audit_log_id);
CREATE INDEX idx_audit_log_reviews_reviewer_id ON public.audit_log_reviews(reviewer_id);
CREATE INDEX idx_audit_log_reviews_status ON public.audit_log_reviews(status);
CREATE INDEX idx_audit_log_reviews_reviewed_at ON public.audit_log_reviews(reviewed_at DESC);

CREATE POLICY "Users can view reviews for their audit logs"
ON public.audit_log_reviews
FOR SELECT
USING (
  reviewer_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE audit_logs.id = audit_log_reviews.audit_log_id
    AND audit_logs.physician_id = auth.uid()
  )
);

CREATE POLICY "Users can create reviews for their audit logs"
ON public.audit_log_reviews
FOR INSERT
WITH CHECK (
  reviewer_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE audit_logs.id = audit_log_reviews.audit_log_id
    AND audit_logs.physician_id = auth.uid()
  )
);

CREATE POLICY "Users can update their audit reviews"
ON public.audit_log_reviews
FOR UPDATE
USING (
  reviewer_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE audit_logs.id = audit_log_reviews.audit_log_id
    AND audit_logs.physician_id = auth.uid()
  )
)
WITH CHECK (
  reviewer_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE audit_logs.id = audit_log_reviews.audit_log_id
    AND audit_logs.physician_id = auth.uid()
  )
);

CREATE POLICY "Users can delete their audit reviews"
ON public.audit_log_reviews
FOR DELETE
USING (
  reviewer_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE audit_logs.id = audit_log_reviews.audit_log_id
    AND audit_logs.physician_id = auth.uid()
  )
);

CREATE TRIGGER update_audit_log_reviews_updated_at
BEFORE UPDATE ON public.audit_log_reviews
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();