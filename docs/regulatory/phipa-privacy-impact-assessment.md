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

- **55 tables** carry a `patient_id` or `patient_name` column, across
  **84 columns**.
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

Encounter audio and transcripts deserve separate treatment in the finished PIA.
A recording of a consultation is a richer disclosure than a note about it — it
captures everything said in the room, including by people who are not the
patient.

## Where it goes

### It leaves Canada. This is the finding that matters most.

The AI gateway defaults to a third-party service outside Canada:

```ts
// server/src/ai/routes.ts:6
const GATEWAY = process.env.AI_GATEWAY_URL ?? 'https://ai.gateway.lovable.dev/v1/chat/completions';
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
| Authentication | Password plus optional TOTP two-factor. Rate limits on login, with a per-address failure ceiling. |
| Audit | Database triggers record create/update/delete on PHI tables regardless of how the write arrived. Views, exports and disclosures are recorded from the application, since PostgreSQL cannot trigger on `SELECT`. |
| Audit integrity | Hash-chained (`server/src/authz/audit-chain.test.ts`). |
| Object storage | Pre-signed URLs only; objects are never proxied through the server. Keys are prefixed with the owning physician's id and refused otherwise. |
| Transport | HTTPS assumed at the edge. **NEEDS INPUT:** TLS termination and configuration are deployment concerns and no deployment exists yet (#17). |
| Encryption at rest | **NEEDS INPUT.** The code requires the bucket be private, Canadian and encrypted, but nothing verifies it, and the database's at-rest encryption depends on a host that does not yet exist. |

## Retention

`encounter_audio_retention_days` is nullable and has **no default**. The purge
job selects only physicians who have set a value:

```sql
-- server/src/cron/purge-encounter-audio.ts
WHERE encounter_audio_retention_days IS NOT NULL
```

So **a recording belonging to a physician who never chose a retention period is
kept indefinitely.** The code says why — deleting clinical records on a number
nobody chose would be worse — and that is a defensible engineering instinct.
It is still a policy gap: indefinite retention of consultation audio is not a
position a PIA can leave unstated.

**NEEDS INPUT:** a default retention period for encounter audio, and retention
schedules for the record generally. Note the interaction with PHIPA's records
retention expectations and with provincial College requirements for medical
records, which are longer and separate.

## Breach

- Detection: audit tables and a hash chain exist; there is no monitoring or
  alerting on them, because there is no deployment (#17).
- Notification: **NEEDS INPUT.** PHIPA requires notification to affected
  individuals in defined circumstances and reporting to the Information and
  Privacy Commissioner of Ontario in others. A HINP also has duties to notify
  the custodians it serves. None of this is documented.
- **NEEDS INPUT:** an incident response procedure, and who holds it.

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
