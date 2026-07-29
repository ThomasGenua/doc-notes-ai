# Audit trail: what is and isn't captured

This app handles personal health information for Canadian clinicians. PHIPA
s.10(1) (Ontario), Alberta's HIA, and equivalent provincial statutes expect a
record of access to that information. This document states precisely what the
audit trail does and does not capture, so nobody has to infer it from the code.

## Where audit rows come from

**Database triggers — authoritative, not bypassable.**
`audit_phi_change()` fires `AFTER INSERT OR UPDATE OR DELETE` on every PHI
table (`patients`, `patient_notes`, `prescriptions`, `lab_results`,
`lab_orders`, `immunizations`, `patient_problems`, `vitals`, `appointments`,
`portal_messages`, `behavioral_screenings`, `sdoh_screenings`,
`patient_documents`, `patient_payments`). Because it lives in the database, it
records the write no matter how it arrived — the app UI, PostgREST called
directly with a valid JWT, an edge function, or pg_cron.

The audit insert happens inside the triggering transaction. **If it fails, the
write fails.** That is deliberate: a silent gap in an audit trail is worse than
a rejected write.

**`log_phi_disclosure()` — disclosures to third parties.**
The AI features transmit chart content to Google (Gemini, via Lovable's AI
gateway). That is a disclosure to an external processor and is the event a
regulator is most likely to ask about, so it is recorded under its own
`disclose` action rather than folded into `view`. Called by `voice-to-note`,
`ocr-chart-import`, `pre-chart-brief`, and `cron-briefs`, each of which logs
**before** transmitting and refuses to transmit if the log cannot be written.

**`useAuditLog()` in the client — reads only, best-effort.**
The hook no longer logs `create`/`update`/`delete`; the triggers own those, and
duplicating them would produce two inconsistent rows per write. It still logs
`view` and `export`.

## What is not captured

**Reads that bypass the UI.** PostgreSQL cannot fire a trigger on `SELECT`, so
there is no database-level equivalent for reads. A physician who queries
PostgREST directly with their own JWT reads their patients' records without
producing an audit row. RLS still confines them to their own patients, so this
is a completeness gap in the record, not an access-control gap — but it is a
real gap and should not be described as anything else.

Closing it requires one of:

1. **`pgaudit` at the instance level** — captures every statement including
   `SELECT`, written to the Postgres log rather than to `audit_logs`. Needs
   support from the Supabase plan and a log pipeline, and does not surface in
   the in-app audit view. This is the realistic option for full read capture.
2. **Routing all reads through `SECURITY DEFINER` RPCs that log** — complete
   and queryable in-app, but every read path in the application has to move off
   direct table access. Large refactor.

Until one of those is done, treat the read record as best-effort.

**Actions taken with the service-role key.** `audit_logs_block_mutations()`
permits `UPDATE`/`DELETE` for `service_role`, `supabase_admin`, and `postgres`.
Anyone holding the service key can therefore rewrite history — though the hash
chain (below) makes it detectable. Treat the service-role key accordingly.

## Tamper evidence

Each row carries `prev_hash` and `row_hash`, forming a SHA-256 chain **per
physician**. Altering or deleting a row breaks that physician's chain from
that point forward, which `AuditIntegrityBadge` surfaces in the UI.

The chain is per-physician rather than global for two reasons:

- RLS limits a caller to their own rows. Against a global chain a physician
  sees only their slice, and every `prev_hash` points at a row they cannot
  read — so client-side verification reports "broken" on any deployment with
  more than one physician.
- Appends are serialized with an advisory lock keyed on `physician_id`.
  A global chain would serialize every write in the system, and without the
  lock concurrent inserts fork the chain, making verification fail on ordinary
  parallel traffic rather than on tampering.

## Columns worth knowing about

- `physician_id` — the **custodian** whose record was touched, and the RLS key.
  Always the owning clinician, so their audit stream stays complete.
- `actor_id` — **who performed** the action. Usually the same, but differs when
  a portal patient writes (e.g. submitting a payment) and is `NULL` for
  system/cron writes. Attributing by custodian rather than actor is what keeps
  patient-initiated activity visible in the physician's review.
