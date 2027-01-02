# PHIPA privacy impact assessment — draft

> **Status: draft for privacy counsel. Not a completed PIA, and not legal
> advice.**
>
> The factual inventory below was built by reading the source and querying the
> applied schema, so it describes what the system does rather than what it is
> meant to do. That is the part of a PIA that is usually wrong, and it is the
> part that can be established without counsel.
>
> The legal characterisations are counsel's. Statutory references must be
> checked against the current Act and regulations before anyone relies on them.
> Every gap is marked **NEEDS INPUT**.

Roadmap priority 7. Companion to `health-canada-samd-assessment.md`.

## Why this is needed before a pilot, not after

Ontario's *Personal Health Information Protection Act, 2004* governs personal
health information held by health information custodians. A vendor that hosts
PHI on behalf of clinics is generally not itself a custodian; it acts for them,
and its obligations flow from that relationship.

The category worth confirming early is **health information network provider**
(HINP), defined in O. Reg. 329/04 — broadly, a service provider that enables
two or more custodians to use electronic means to disclose PHI to one another.
A HINP carries specific duties, including performing an assessment of the
services provided (a PIA) and a threat risk assessment, and making the results
available to the custodians it serves.

**NEEDS INPUT / counsel:** whether this product is a HINP, an electronic
service provider, or an agent — and confirm the current regulation text and
section numbers. The answer changes what must be produced before the first
clinic signs, which is why it is the first question rather than a footnote.

## What personal health information the system holds

Established by querying the applied schema, not from documentation.

- **90 tables** carry a `patient_id` or `patient_name` column, across
  **120 columns** (re-counted on the migrated schema, 2026-10-14; it was 55
  and 84 when this draft was written).
- The `patients` table itself holds: name, date of birth, gender, address,
  phone, email, emergency contact name and phone, language preference,
  preferred contact method, allergies, current medications, medical history,
  and a photo.
- Clinical records include notes, prescriptions, lab results and orders,
  vitals, immunizations, problems, care plans, referrals, documents, portal
  messages, behavioural-health screenings and psychiatric consult reviews.
- **Encounter audio**: recordings of consultations, stored in object storage
  and referenced by `patient_notes.audio_path`.
- **Encounter transcripts**: `patient_notes.transcript` and
  `transcript_turns`, retained deliberately so a drafted note can be checked
  against what was said.

- **Patient-authored intake**: pre-visit questionnaire answers, and
  corrections to them, submitted through the portal in the patient's own
  words and chosen language (`visit_intakes`, `visit_intake_amendments`).
- **Letters, forms and extracted text**: referral and work/school letters
  with their drafts (`chart_letters`, `chart_letter_drafts`), PDF form
  templates, answers and drafts (`clinic_pdf_*`), and text read from uploaded
  documents by local OCR and reviewed by the clinician
  (`document_text_reviews`).
- **Shared within a practice**: a task hand-off's title and instructions
  written for a colleague (`task_handoffs`), away dates and the named backup
  (`clinic_work_coverage`), and blank forms published to the practice
  (`clinic_pdf_publications`). Colleagues see these, never the chart.
  Membership in a practice is granted by an operator, not from inside the app
  (migration `0047`), so nobody can be made a colleague without consent.
- **Clinician working material**: scribe workspaces and dictation
  supplements, pre-visit briefs, results follow-up, medication-comparison
  reviews, and speaker-labelled transcript indexes.

Encounter audio and transcripts deserve separate treatment in the finished PIA.
A recording of a consultation is a richer disclosure than a note about it — it
captures everything said in the room, including by people who are not the
patient.

## Where it goes

### It leaves Canada. This is the finding that matters most.

> **Not yet assessed: DeepSeek.** The code's default text provider is now
> DeepSeek (`deepseek-flash`), not the gateway described below. DeepSeek's
> privacy policy says it stores data in the People's Republic of China, may use
> inputs to improve its models, and asks users not to submit health data. This
> assessment does not cover that transfer, nor recordings sent to DeepSeek with
> `AI_TRANSCRIBE_PROVIDER=deepseek`. Production now refuses both, whatever
> `AI_DATA_BOUNDARY_ACKNOWLEDGED` says.

> **Available, not yet assessed: AWS in Canada.** `AI_CANADA_ROUTE=aws`
> ([setup and limits](../canadian-ai-route.md)) sends note text and recordings
> to AWS in Canada instead. The assessment still has to cover the AWS agreement,
> the opt-out and retention settings, and access by a US-owned company.

The AI gateway defaults to a third-party service outside Canada:

```ts
// server/src/ai/routes.ts:6
const GATEWAY = process.env.AI_GATEWAY_URL ?? 'https://ai.gateway.gptdoc.dev/v1/chat/completions';
```

Through it, requests are served by `google/gemini-2.5-flash`,
`google/gemini-2.5-pro` (`server/src/ai/registry.ts`) and
`openai/gpt-4o-mini-transcribe` (`server/src/ai/transcribe.ts`).

What is sent is **identifiable**, not de-identified:

| Sent | Contains |
|---|---|
| Note drafting (`voice-to-note`) | Patient name, age, allergies, current medications, active problems, and the full encounter transcript (`registry.ts:111`) |
| Transcription | The encounter **audio file itself** (`transcribe.ts`) |
| Diagnosis and treatment functions | The same patient context, where those functions are called |

This sits directly against the commitment recorded elsewhere in the repository
that Canadian customer data stays in `ca-central-1` — a commitment repeated in
`server/src/storage/routes.ts` and in the deployment notes for issue #17. The
object storage may well be in `ca-central-1`; the AI path is not, and the AI
path carries the consultation itself.

**Runtime acknowledgment gate** (`server/src/ai/boundary.ts`): production answers
503 until `AI_DATA_BOUNDARY_ACKNOWLEDGED=true`. Set it only after completing the
questions below for the configured gateway.
The clinical-function boundary remains enforced: functions that diagnose or
recommend treatment answer 403 unless `AI_CLINICAL_FUNCTIONS_ENABLED=true`
(`server/src/ai/clinical-boundary.test.ts`).

The scribe additionally requires **express consent** before a recording or
transcript leaves: `aiConsent` on the request, and, when a patient is named,
the latest append-only `patient_ai_consent_events` row must be a grant using
the notice version for the deployment's current boundary. Each event records
the actor, exact notice, gateway host and time; withdrawal immediately closes
the server-side AI gate, and history cannot be updated or deleted through the
application role. `AI_GATEWAY_RESIDES_IN_CANADA=true` is honoured only for a
host that is not the default previous application platform gateway. This is the consent record, not
the DPA or the Canadian-resident inference option — those remain procurement.

**NEEDS INPUT, and this is the blocking one:**

1. What does the privacy policy currently say about cross-border transfer and
   about AI processing? A commitment to Canadian residency that the AI path
   contradicts is worse than no commitment.
2. Is there a data processing agreement with the gateway operator, and what
   does it say about retention, training and sub-processing? A model provider
   that retains prompts for training would be retaining consultations.
3. Is patient consent obtained for AI processing of their encounter, and is it
   express or implied? Recording a consultation for automated processing is not
   obviously within a patient's reasonable expectations of the circle of care.
4. Is a Canadian-resident or self-hosted inference option viable? `AI_GATEWAY_URL`
   is already configurable, so this is a procurement decision rather than an
   engineering one.

### What is done well, and should be said so

- **The disclosure is recorded before transmission, not after.** The route
  writes a `log_phi_disclosure` row and refuses to send if that write fails
  (`server/src/ai/routes.ts`). The audit trail cannot silently lag the
  disclosure.
- **The record names the patient, the provider and the prompt size**, so "what
  left the platform about this patient" is answerable.
- **Exports are recorded before the file is produced**, on the same principle
  (`src/components/medical/NoteDetailView.tsx`).

## Safeguards, as implemented

| Control | State |
|---|---|
| Row-level security | Enforced in the database. The API connects as a non-BYPASSRLS role when `ENFORCE_DATABASE_RLS=true`, so policies apply to application queries. Cross-clinician isolation is covered by end-to-end tests. |
| Authentication | Password plus optional TOTP two-factor. Rate limits on login, with a per-address failure ceiling. A TOTP code is accepted once (RFC 6238 section 5.2: the last accepted time step is stored per account, so a code seen within its ~90-second window cannot be replayed). The two-factor columns of `profiles` can be changed only by the two-factor routes; a signed-in caller writing them directly through the data API is refused by a row-level guard (migration 0031). Authenticator secrets are 160 bits (32 base32 characters) and are encrypted at rest. |
| Audit | Database triggers record create/update/delete on PHI tables regardless of how the write arrived. Views, exports and disclosures are recorded from the application, since PostgreSQL cannot trigger on `SELECT`. |
| Audit integrity | Hash-chained (`server/src/authz/audit-chain.test.ts`). |
| Object storage | Pre-signed URLs only; objects are never proxied through the server. Keys are prefixed with the owning physician's id and refused otherwise. |
| Transport | `compose.production.yml` terminates HTTPS with Caddy, redirects/serves only the named production origins, and renews certificates automatically. `deploy/monitor.mjs` checks TLS for configured HTTPS origins and fails by default with fewer than 14 days left on a certificate. **NEEDS INPUT:** production DNS and successful qualification record. |
| Encryption at rest | **NEEDS INPUT.** The code requires the bucket be private, Canadian and encrypted, but nothing verifies it, and the database's at-rest encryption depends on a host that does not yet exist. |

## Retention

**Resolved for new accounts** (migration
`20260820200000_audio-retention-default.sql`): `encounter_audio_retention_days`
now defaults to **30 days**. The rationale is that the audio is working
material rather than the record — the note is the record, it is reviewed
against its transcript, and both are retained under the chart's own schedule —
so a bounded audio retention is compatible with College record-keeping
requirements, which attach to the record.

Two residual states, both deliberate and both visible in the settings screen:

- A physician may still choose **"keep indefinitely"** (stored as NULL). That
  is now an explicit choice rather than a default.
- Accounts created **before** the migration keep whatever state they had,
  because the pre-existing NULL cannot be distinguished from an explicit
  indefinite choice, and resolving that ambiguity in the delete direction is
  not acceptable for clinical audio. A deployment with pre-migration accounts
  should have those clinicians confirm their setting once.

### Deletion on account closure

`server/src/account/delete.ts` lists every table an account deletion empties,
and `delete-coverage.test.ts` fails when a table with a physician's rows is in
neither that list nor the retained list, so the question cannot go unasked for
a new table. Removed: the charts and everything filed in them, including
letters, referrals, pre-visit briefs, tasks and hand-offs, intake reports,
forms, documents and recordings, and the clinician's uploaded files. Kept on
purpose: the audit log, sign-in records, and the append-only AI-consent and
chart-merge history, none of which holds chart content. Not removed
automatically, and said so in the deletion dialog and the privacy policy:
records from tools the pilot does not ship (billing claims and remittances,
care plans, flowsheets, medication reconciliations, risk scores, recall lists,
AI request logs). Deciding each of those is a one-line change per table.

**NEEDS INPUT:** confirmation that 30 days suits the practice's own retention
policy, and retention schedules for the record generally — PHIPA expectations
and provincial College requirements for medical records are longer and
separate, and attach to the note rather than the audio.

## Breach

- Detection: audit tables and a hash chain exist. `/ops/status` and
  `deploy/monitor.mjs` cover availability, overdue backup/restore jobs,
  failed-login spikes and TLS expiry. The monitor needs `CRON_SECRET` to read
  `/ops/status` over HTTPS. **NEEDS INPUT:** the external schedule,
  alert destination and named responder.
- Notification: **NEEDS INPUT.** PHIPA requires notification to affected
  individuals in defined circumstances and reporting to the Information and
  Privacy Commissioner of Ontario in others. A HINP also has duties to notify
  the custodians it serves. None of this is documented.
- The technical procedure is `docs/incident-response.md`. **NEEDS INPUT:** the
  named incident lead, privacy officer, counsel, custodian and vendor contacts.

## What must be settled before a clinic is onboarded

Ordered by whether a pilot can honestly start without them.

1. **The cross-border AI question.** Either move inference into Canada, or
   obtain informed consent and align the privacy policy with what actually
   happens. This is not a documentation fix.
2. **HINP determination**, because it decides what else is mandatory.
3. **A retention default for encounter audio.**
4. **Breach notification procedure**, including the HINP duty if applicable.
5. **Confirmation of encryption at rest and residency** for both the database
   and the object store — currently a code comment, not a verified fact.
6. **Data processing agreements** with the gateway operator and any model
   provider behind it.
7. **A threat risk assessment**, which is a separate exercise from this
   document and likely mandatory if the HINP characterisation holds.

## What this document is not

It is not a completed PIA. A completed PIA needs the legal characterisation,
the consent model, the agreements, and a threat risk assessment — none of which
can be derived from source code.

What it does provide is an accurate inventory of what the system holds, where
that goes, and which safeguards genuinely exist, so that the assessment is
built on the software as it is rather than as it was described. Where the two
disagreed — Canadian data residency against an AI path that leaves the country
— this document follows the code.
