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
`patient_documents`, `patient_payments`, `pgx_panels`). Because it lives in the database, it
records the write no matter how it arrived — the app UI, PostgREST called
directly with a valid JWT, an edge function, or pg_cron.

The audit insert happens inside the triggering transaction. **If it fails, the
write fails.** That is deliberate: a silent gap in an audit trail is worse than
a rejected write.

**`log_phi_disclosure()` — disclosures to third parties.**
The AI features transmit chart content to Google (Gemini, via previous application platform's AI
gateway) and, for dictation, to OpenAI's transcription model through the same
gateway. That is a disclosure to an external processor and is the event a
regulator is most likely to ask about, so it is recorded under its own
`disclose` action rather than folded into `view`.

**Every edge function that transmits to the gateway logs one**, before
transmitting, and refuses to transmit if the log cannot be written. All twenty:

| | |
| --- | --- |
| `ai-coding-suggestions` | `evidence-search` |
| `analyze-denial` | `icd-lookup` |
| `clinical-decision-support` | `medical-chat` |
| `clinical-documentation` | `ocr-chart-import` |
| `cron-briefs` | `pre-chart-brief` |
| `cron-triage` | `regenerate-soap-from-transcript` |
| `diarize-transcript` | `transcribe-audio` |
| `differential-diagnosis` | `treatment-suggestions` |
| `draft-message-reply` | `triage-message` |
| `drug-interaction` | `voice-to-note` |

Fourteen of these were added retrospectively: for a period, only
`voice-to-note`, `ocr-chart-import`, `pre-chart-brief` and `cron-briefs` logged,
and the rest transmitted chart content with no record. Any audit produced from
rows written before that fix understates AI disclosures accordingly.

The call goes through `guardDisclosure()` in
`platform/functions/_shared/phiDisclosure.ts`, which returns a `Response` the
handler must return when the log fails — so omitting the check is a type error
rather than a silent gap. Batch functions that fan out over many patients
(`cron-briefs`, `cron-triage`, `triage-message`) use `recordDisclosure()` and
skip the individual item rather than failing the whole run.

`verify-citations` is the one function that contacts an external host without
logging a disclosure, and deliberately: it sends paper titles and identifiers
to PubMed and Crossref, never the clinical question or patient context that
produced them. No PHI leaves the platform, so there is nothing to disclose.

**Two functions log with a null patient by design.** `icd-lookup` is a code
search with no patient in scope. `medical-chat` accepts a patient context the
current client does not send, so most chat rows name no patient even though
clinicians routinely paste chart content into that box. Both are recorded
rather than skipped — a disclosure with an unknown subject is still a
disclosure.

**Deletion of retained encounter audio** is covered by the table triggers
rather than by this function: `cron-purge-encounter-audio` nulls
`patient_notes.audio_path`, which is an `UPDATE` on an audited table and
produces a row naming the physician and patient without the job doing anything
itself.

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
   support from the previous hosted database platform plan and a log pipeline, and does not surface in
   the in-app audit view. This is the realistic option for full read capture.
2. **Routing all reads through `SECURITY DEFINER` RPCs that log** — complete
   and queryable in-app, but every read path in the application has to move off
   direct table access. Large refactor.

Until one of those is done, treat the read record as best-effort.

**Patient data held in the browser.** Several features store clinical records
in `localStorage` rather than in the database: education assignments, letter
drafts, saved searches, PDF export history, and search history — which in this
app is mostly patient names. The full inventory, with what each store holds, is
`src/lib/phiStorage.ts`.

None of it is covered by anything else in this document. Those records produce
no audit rows, are not confined by RLS, exist only in the browser that wrote
them, and are lost when the cache is cleared. They are also readable from the
developer console by anyone with access to the machine.

`clearPhiBrowserStorage()` runs on sign-out, but it deliberately clears only
part of this. The browser is the **sole custodian** of most of these records —
there is no server copy — so purging them at sign-out would destroy clinical
data outright. Losing a clinician's only record of a patient's HLA-B*5701
status is a worse outcome than the exposure it prevents: the exposure requires
someone with access to the machine, while the loss would happen every time
anyone signs out.

So the inventory is split, and `src/lib/phiStorage.ts` carries the reason for
each entry:

- **Purged at sign-out** — search history, PDF export history, and four stores
  nothing writes any more: device registrations and their fabricated readings,
  PROM responses (now `behavioral_screenings` rows), the care-gap campaign log
  (outreach is `portal_messages` rows now, and the row is the record), and the
  Direct messaging store, whose screen never transmitted anything; plus saved
  searches, now `saved_searches` rows with an automatic import behind them. Each
  is derived from, or a record about, data held elsewhere; losing it costs
  convenience, not information.
- **Superseded, with an importer still to run** — pharmacogenomic panels,
  education assignments, letter templates. All three have tables now
  (`pgx_panels`, `education_assignments`, `letter_templates`), under RLS and the
  audit trigger above. The browser keys are **not** purged at sign-out, because
  a clinician who has not yet opened the relevant screen still holds the only
  copy; each importer clears its own key once the rows are in Postgres.

  The three differ in how much a person has to decide. Panels and education
  assignments carry a typed patient *name* while the tables key on
  `patients(id)`, so importing means matching by name — the exact defect
  `pgx_panels` exists to remove, since two patients whose names normalise alike
  would share genotype-driven prescribing alerts. Those two are imported one
  record at a time, with a clinician confirming the patient and no patient ever
  pre-selected from the stored name. Letter templates name no patient, so they
  import automatically.
- **Retained, and still exposed** — nothing. This list is currently empty: every
  store that was on it has a table. The category stays in `phiStorage.ts`
  because the next feature that decides to keep records in localStorage belongs
  there, named, until someone migrates it.

Until an importer has run on a given workstation, treat the store it drains as
PHI at rest on that machine and outside the audit trail entirely, rather than as
partially covered.

**Actions taken with the service-role key.** `audit_logs_block_mutations()`
permits `UPDATE`/`DELETE` for `service_role`, `platform_admin`, and `postgres`.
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

### The chain is ordered by `seq`, not by `created_at`

This is the part to get right, and it was wrong until
`20260812070000_audit-chain-append-order.sql`.

`created_at` defaults to `now()`, which in PostgreSQL is **transaction start
time**. Every audit row written by one transaction therefore carries an
identical timestamp, to the microsecond — and one clinical action routinely
writes several, because creating a patient and their first problem is two PHI
tables in one transaction. The chain used to break ties on `id`, a random
`gen_random_uuid()`, which has no relationship to the order rows were appended
in.

That did not merely make verification read a correct chain in the wrong order.
The **builder** used the same ordering to find the tail, so among tied rows it
selected the largest uuid rather than the row actually written last — chaining
onto the wrong predecessor and orphaning the row it skipped. A development
database showed 15 broken links across 7 of 36 streams, 6 of them containing
such a fork.

`audit_logs.seq` is an append counter drawn from a sequence **inside the
trigger, while the advisory lock is held**, so within a stream the sequence
order is exactly the order the trigger bodies ran in. It is immune to timestamp
resolution, to clock adjustment, and to uuid randomness. `seq` is also inside
the digest, so renumbering rows to reorder a stream changes every hash from that
point forward.

Anything verifying the chain must order by `seq`. Ordering by `created_at`
reports breaks on sound data, and a check that cries wolf on ordinary traffic is
one people learn to ignore — which costs more than not having it.

Use `public.verify_audit_chain()` rather than writing the query again. It runs
as the caller, so RLS decides scope: a physician verifies their own stream, an
operator with `service_role` verifies every stream. It returns `broken_links`
(a row whose `prev_hash` does not match its predecessor) and `forked_rows` (a
predecessor claimed by more than one row); both must be zero.

### A snapshot older than the chain is refused, not chained

Ordering by `seq` fixed the order of rows that had already been written. It did
not fix which row the builder chains onto, and until
`20261127120000_audit-chain-tip.sql` a transaction whose snapshot predated
another writer's commit could still chain onto a predecessor that already had a
child. Found 2026-11-27, on the same table, from four forked streams.

The trigger read the tail with a plain `SELECT`. Under READ COMMITTED each
statement takes a fresh snapshot, so after the advisory lock the tail read sees
the other writer's committed row. Under REPEATABLE READ -- which
`patient-export.ts` uses deliberately, so a multi-page bundle is internally
consistent -- the snapshot is fixed at the transaction first query. That
transaction can block on the lock, be granted it *after* the other writer
committed, and still read a tail that predates the commit.

All four forks are the same shape: an `export` row whose `created_at` is
*earlier* than an `update` row and whose `seq` is later, because the export
opened first and appended second. No concurrency inside the trigger was needed
to produce it: one session in REPEATABLE READ, one in READ COMMITTED, and a
lock that had to wait.

`public.audit_chain_tips` now records each stream last hash, updated by the
trigger in the same transaction as the row. The trigger reads it `FOR UPDATE`:

- READ COMMITTED re-reads the newest committed version, so the tail is right.
- REPEATABLE READ raises `40001` when the tip changed after the snapshot began,
  instead of handing back the stale row.

`withActor` then runs the transaction again on a fresh snapshot, twice at most,
so the clinician sees a result rather than a conflict. The retried export still
reads one snapshot throughout -- a later one, never a mixture of two. That is
what its test asserts, along with the fact that the retry actually happened.

The four forked streams were left alone. No chain was re-baselined: rewriting
them is an operator decision recorded in `audit_chain_rebaselines`, not something
a bug fix should do quietly.

### When the chain is rewritten

Recomputing hashes is sometimes necessary — the digest changed twice, and the
fork damage above could not be repaired by reordering alone. But a chain that
has been silently rewritten is worth nothing, because an auditor cannot tell
repair from tampering.

`public.audit_chain_rebaselines` records every migration that recomputed hashes:
what it changed, why, and **how much was broken beforehand**, per stream. It is
readable by any signed-in user and writable through the API by nobody — a row
arriving over HTTP would be someone manufacturing provenance for a chain they
rewrote themselves. Migration `20260728190000` re-baselined this table once
before and left only a code comment, so what it erased is not recoverable; that
is the gap this table exists to stop repeating.

## Columns worth knowing about

- `physician_id` — the **custodian** whose record was touched, and the RLS key.
  Always the owning clinician, so their audit stream stays complete.
- `actor_id` — **who performed** the action. Usually the same, but differs when
  a portal patient writes (e.g. submitting a payment) and is `NULL` for
  system/cron writes. Attributing by custodian rather than actor is what keeps
  patient-initiated activity visible in the physician's review.
- `seq` — append order within the chain, and the only correct thing to sort by.
  See above.

## Retained encounter audio

The ambient scribe keeps the recording a note was generated from, so the note
can be checked against what was actually said. This is the most identifying
artefact in the chart and is worth stating separately from the rest.

- **Where it lives.** The `patient-documents` bucket, under
  `<physician_id>/encounter-audio/`, with the key on
  `patient_notes.audio_path`. The bucket is private; playback goes through a
  short-lived signed URL rather than a durable link.
- **What deletes it.** Deleting the note deletes the object. Beyond that,
  nothing — unless a retention period is set.
- **Retention is opt-in and off by default.**
  `profiles.encounter_audio_retention_days` is `NULL` until a clinician
  chooses a period in Security Settings, and `NULL` means keep indefinitely.
  This is deliberate: retention obligations for clinical source material vary
  by jurisdiction, and a default invented here would silently destroy PHI on a
  number nobody chose. The setting UI says plainly that recordings accumulate
  until a period is set.
- **A legal hold stops it.** Recordings of a patient whose chart is on legal hold
  are kept until the hold is released, whatever the retention period says. That
  includes a recording that was started and never finished.
- **What the purge removes.** `cron-purge-encounter-audio` deletes the audio
  object and nulls `audio_path`/`audio_duration_seconds` for notes older than
  the owning physician's period. The transcript and the note are untouched —
  those are the clinical record; the recording is the working material that
  produced it.
- **The purge is audited without doing anything itself**, because nulling the
  column is an `UPDATE` on `patient_notes` and the table triggers cover it.
- **Invocation.** Service-role, gated on `CRON_SECRET` in an `x-cron-secret`
  header, same as `cron-briefs` and `cron-triage`. Pass `?dryRun=true` to report
  what would be removed without removing it — worth doing before the first real
  run.
- **Scheduling.** Migration `20260811120000_schedule-cron-jobs.sql` schedules
  this job with `pg_cron` for 03:20 UTC daily. It was previously described here
  as external to this repository, which was accurate and also meant nothing ran
  it: `pg_cron` and `pg_net` were enabled in `20260523015437` and no
  `cron.schedule()` call existed in any migration, so the purge had never
  executed in any environment and the retention setting on the security page
  was enforced by nothing.

  The job requires two Vault secrets that are deliberately absent from the
  migration, since it is committed to git and `CRON_SECRET` is what keeps a
  PHI-deleting service-role endpoint off the open internet:

  ```sql
  select vault.create_secret('https://<ref>.platform.co', 'project_url');
  select vault.create_secret('<the CRON_SECRET set on the functions>', 'cron_secret');
  ```

  Until both exist the job raises, and the reason lands in
  `cron.job_run_details.return_message`. Check that view after the first
  scheduled run rather than assuming success.
- **`cron-briefs` and `cron-triage` are not scheduled.** Both transmit chart
  content to the AI subprocessor on every run, so enabling them turns
  cross-border PHI disclosure into a recurring unattended transfer. That is a
  custodian's decision, not a side effect of applying a migration. The
  statements are present but commented out.
