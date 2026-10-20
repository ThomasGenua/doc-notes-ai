# Clinical completion workflows

This increment adds reviewed result communication and four patient-scoped review
workspaces to the existing clinical workflows tab. Apply
`0063_clinical_completion.sql` after the existing migrations before deploying
the matching API and frontend. No production migration or deployment is performed
by this change. Live EMR filing remains disabled pending a selected Canadian vendor
and approved sandbox documentation.

## What a clinician can do

### Result communication

Save a result-response draft, mark the result reviewed, then open **Review saved
response and recipients**. Confirm the displayed patient, active portal accounts,
source report and exact saved wording before sending. Sending records a portal
message, not email/SMS delivery. The portal's existing account permissions apply.
One saved draft version can be sent once; identical retries return the original
receipt. Changed patient identifiers, recipients, report or draft block sending.

Sent, opened and replied are separate timestamps. Clinicians cannot manufacture
patient read receipts. The linked conversation supports the existing reply and
disposition workflow. A phone/contact attempt requires an actual time, disposition
and outcome. Communication follow-up dates appear in the daily worklist, including
when the clinical result has already been marked completed. Resolving communication
does not complete clinical review, associated tasks or the portal conversation.
The channel is explicitly not for emergencies.

### Discharge, renewal, condition and referral workspaces

Each workspace has a title, clinical date, follow-up date, reviewed chart sources,
clinician notes and an explicit checklist. Sources can be approved/signed notes,
approved document text, laboratory records, prescriptions or referral records
already on that patient's chart. The clinician opens and links each source.
Quotes must occur exactly once in the selected source. Unsourced observations are
labelled clinician-entered, not model-extracted or independently corroborated.

- Discharge follow-up can collect medication changes, outstanding investigations,
  appointments and unresolved questions. Reviewed document sources offer the
  existing separate medication-comparison panel; linking a document does not
  reconcile or change the medication list.
- Renewal review records the requested medication, dose/directions, pharmacy,
  relevant sources and an explicit decision: pending, clarification, appointment,
  declined with reason, or prepared for external prescribing. It does not issue
  prescriptions, assess interactions or declare a medication safe.
- Condition history groups selected numeric results only when test name, units
  and reference range match exactly. It shows dates, values and source labels.
  No unit conversion, diagnostic interpretation, target inference or automatic
  guideline schedule is performed. Clinicians must establish comparability.
- Referral preparation imports a clinic-maintained requirements snapshot, records
  the destination and last verification, and tracks missing requirements. A linked
  signed/approved note exposes the existing visit-packet selector for reviewed
  note/addenda/instructions/attachments. The checklist worksheet is an unapproved
  preparation aid, not an automatically signed referral letter or transmitted packet.
  Requirements are snapshots, not a live destination directory; reverify with the
  receiving service before external use.

Accepted checklist actions require a responsible person/service. Each task is
created or refreshed explicitly from the saved workspace; naming someone does not
share chart access. Existing handoff controls remain responsible for sharing.
Current/future dates are required for new tasks; historical dates remain in
workspace history. The workspace follow-up date is preserved independently of
checklist dates; the daily worklist uses the earliest outstanding deadline.
Source edits or workspace-version changes suspend task progress
and staff handoff access until reviewed and refreshed. Reasoned cancellation remains
available. Completed tasks are not silently reopened.

Resolved/rejected/not-required checklist items require a recorded outcome.
Closing requires an overall outcome and reconciled checklist/tasks. Saved accepted
actions cannot be deleted to hide outstanding work. Every change has a version and
an immutable workflow event. Unsaved-work guards preserve edits during navigation
and failed requests. Preparing a worksheet rechecks current saved sources first.

## Canadian forms and destination requirements

**Canadian forms catalog** links official public references. These are not
clinic-approved, pre-mapped, validated-for-filling templates:

| Public reference | Revision observed on 2026-10-20 | Handling |
| --- | --- | --- |
| [CRA T2201 English](https://www.canada.ca/en/revenue-agency/services/forms-publications/forms/t2201.html) | 23e | Reference only; verify current official blank and suitability |
| [CRA T2201 French](https://www.canada.ca/fr/agence-revenu/services/formulaires-publications/formulaires/t2201.html) | 23f | Reference only |
| [Service Canada ISP-2519](https://catalogue.servicecanada.gc.ca/apps/EForms/pdf/en/ISP-2519.pdf) | 2026-09-01 | Downloaded blank inspected: 15 pages, XFA, 215 page widgets; rejected by the existing PDF validator |
| [Ontario ON00511](https://forms.mgcs.gov.on.ca/en/dataset/on00511/resource/be2305db-f7c2-429b-bb42-c16ab66bf322) | Must verify with destination | Specific tertiary consultation reference, not universal referral criteria |

Do not strip XFA, signatures or active content automatically to force acceptance.
An appropriately verified compatible blank, complete mapping and visual review
are still needed before registering any real official form. Government PDFs are
not copied into the repository.

Clinicians can register their own reviewed private blank templates or destination
requirements with HTTPS source URL, revision, verification date and suitability/
permission confirmation. Versions are immutable. Withdrawal removes the whole
family from future selection. New PDF completions from a withdrawn/replaced
catalog template are blocked; archived completed copies remain downloadable
unchanged. A verification age over 90 days is a product reminder, not a legal
expiry or regulatory compliance claim.

The existing PDF editor offers exact-template historical comparison for the same
patient. Only factual fields expose a copy action. Copying clears field review and
export approval; clinical judgment fields cannot be carried forward with this
control. Cross-version field remapping is not automatic. Missing required answers
can be listed for review, but that list is unsent and does not create a patient
request. The clinician must decide which fields a patient can answer.

## Isolation, corrections and boundaries

The five new tables use owner RLS and connected-workflow write guards and are
absent from the generic data API. Reads/writes require an active owned chart.
Mutations bind patient identity, versions and retry content. No browser storage
contains the new clinical workspace content.

Filing correction impact includes dependent workspaces, their tasks and
result-response messages. Withdrawn sources hide copied workspace content and
dependent conversations, and remove those records from patient exports.
Pre-visit brief lineage includes derived workspace tasks and result replies.
Restricted correction history is retained. An unavailable-source workspace can
be closed with an explicit reconciliation outcome only after its tasks have been
reconciled/cancelled. This does not recall downloaded files, manually copied text
or anything already sent externally.

Static interface strings cover English, French, Spanish, Brazilian Portuguese,
Simplified Chinese, Japanese and Italian. Patient content is not translated.
Server diagnostics remain explicitly labelled English. Native-speaker clinical
UX review is still required before treating translations as clinically qualified.

## Local verification

Use the exact lockfiles. Current frontend dependencies require Node 24.15+ (or
another supported engine); the local bundled Node 24.19 runtime was used.
Integration tests require a synthetic database, a non-superuser/non-BYPASSRLS
application connection, a separate fixture-admin connection and local Poppler
tools for document extraction/preview. Never point tests at a clinical database.

Focused checks:

```text
npm run typecheck
npm --prefix server run typecheck
npm test -- src/components/medical/ClinicalCompletion.test.tsx src/components/medical/ConnectedWorkflows.test.tsx src/components/medical/DocumentDelivery.test.tsx src/lib/careCases.test.ts src/lib/uiMessageCoverage.test.ts src/lib/uiLanguage.test.ts --maxWorkers=1 --pool=threads --testTimeout=20000
node --import tsx --test --test-concurrency=1 src/authz/policies.test.ts src/clinical/connected/clinic-actions.database.test.ts src/clinical/connected/clinical-completion.database.test.ts src/clinical/connected/daily-workflows.database.test.ts src/clinical/connected/document-delivery.database.test.ts src/clinical/patient-export-data.test.ts
```

The last command runs from `server/`. Database tests cover source/version/identity
checks, idempotent portal delivery, task suspension, unavailable-source correction,
catalog withdrawal, historical comparison and patient-export filtering. Browser
qualification is in `e2e/clinical-completion.spec.ts`. No paid model or live EMR
calls are needed.

For browser qualification, seed only the synthetic database with
`node --import tsx server/scripts/seed-e2e.ts`, build the frontend, then run
`npx playwright test e2e/clinical-completion.spec.ts --project=chromium`.
Keep `CORS_ORIGINS` aligned with the preview origin (`http://localhost:4173`
by default), point `AI_GATEWAY_URL` at the local stub (`http://127.0.0.1:8788`),
and supply the local restricted database connection and test signing key.
`E2E_CHROMIUM_PATH` can select an installed local Chrome binary.

The full default-fork frontend suite did not complete locally: Vitest stalled
while terminating the `pilotScreenText.test.ts` worker. The focused thread-pool
run above completed. This is not a claim that the entire repository suite passed.
No CI configuration changes were made.
