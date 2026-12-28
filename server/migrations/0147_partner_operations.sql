-- Operational references only. Partners never acquire a clinical role through a lead.
CREATE TABLE private.partner_leads (
  partner text NOT NULL,
  lead text NOT NULL CHECK (lead ~ '^L-[A-Z0-9]{4,16}$'),
  stage text NOT NULL CHECK (stage IN ('new','meeting','sandbox','pilot','won','lost')),
  next_contact date,
  changed_by uuid REFERENCES public.users ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL CHECK (version>0),
  PRIMARY KEY(partner,lead,version)
);
CREATE TABLE private.partner_settlements (
  partner text NOT NULL,
  period date NOT NULL CHECK (extract(day from period)=1),
  currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
  version integer NOT NULL CHECK(version>0),
  invoices integer NOT NULL CHECK(invoices>0),
  commission bigint NOT NULL,
  deductions bigint NOT NULL CHECK(deductions BETWEEN 0 AND commission),
  received bigint NOT NULL CHECK(received>=0),
  reference text NOT NULL CHECK(reference ~ '^S-[A-Z0-9]{4,16}$'),
  checked_by uuid REFERENCES public.users ON DELETE SET NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(partner,period,currency,version),
  UNIQUE(partner,reference)
);
ALTER TABLE private.partner_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.partner_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.partner_leads,private.partner_settlements FROM PUBLIC,anon,authenticated;
