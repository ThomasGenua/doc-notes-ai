-- A due date is stored only for a signed rejection under configured rules.
ALTER TABLE private.visit_accounts ADD COLUMN correction_due date;
GRANT UPDATE(correction_due) ON private.visit_accounts TO authenticated;
