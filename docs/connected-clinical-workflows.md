# Connected clinical workflows

These workflows connect the scribe to patient intake, original PDF paperwork,
reviewed chart sources, medication-summary updates and results follow-up. This
increment adds durable form drafts, a versioned clinic blank-form library, patient
corrections, intake-aware grounding, and a unified clinic action inbox.

Deploy the matching API and frontend only after applying migrations `0042` through
`0046` in order and completing the release gates below. Only an isolated local
database containing synthetic fixtures has been migrated; production is unchanged.

## Original PDF forms

Open a patient chart, choose **Clinical workflows**, then **Original PDF forms**.
Upload a blank, unsigned PDF and inspect its detected fields. For a static form,
add positioned text boxes on the in-app page preview, drag them into place, or use
arrow keys (Shift for ten-point moves). Numeric position and size controls use PDF
points from the bottom-left. Every existing form field must be mapped. New text
boxes cannot overlap or extend outside an unrotated page with a standard origin
and scale. Unsupported geometry is refused, not approximated. Save a reusable,
physician-private template; existing templates are immutable.

Each field defaults to clinician judgment. Only fields explicitly classified as
factual may be sent for AI drafting. Select signed notes or current, approved
document text, inspect the suggested answers and their supporting quotations,
then explicitly use or edit each answer. Judgment fields remain clinician-entered.
Missing answers and conflicting sources do not become accepted answers.

Text, checkbox and choice controls follow the original PDF's field types. Older
saved templates recover that metadata from their original without changing their
clinical labels. Render the unapproved preview in the app and inspect every page's
layout. Review every field, including intentionally blank optional fields, before
approving export. Approval is unavailable until the displayed preview renders;
changing an answer clears approval and the old preview. This is an attestation of
human review, not proof that the clinician inspected every page.
The server checks required answers, supported characters, available choice values
and text fit. It refuses overflow below the minimum font size. Exports retain
interactive fields and original page content; canonical values and appearance
streams are checked after saving. Full embedded fonts avoid the missing-glyph
defect found during synthetic visual qualification.

Limits are 3 MB, 20 pages, 100 fields, 3,000 characters per answer and 50,000 answer
characters in total. Encrypted or malformed PDFs, orphaned field widgets, digital
signature fields, prefilled form values, embedded attachments and active content
are refused. The clinician must also check that static page text contains no
patient information before saving a reusable template. An approved answer
snapshot is retained against the patient and immutable template. Generating a PDF
neither signs it nor sends it, and does not prove the browser saved the download.

### Saved drafts and completed copies

Answers and field-review state autosave to the server, with a visible saving,
saved, failed or conflict state and an explicit **Save form now** button. **Resume
saved forms** opens the last confirmed save on another device. Optimistic versions
reject stale writers, identical retries do not duplicate versions, and saved
history is immutable. Restore an earlier answer snapshot as a new version requiring
review; do not overwrite another session's version automatically. A conflict keeps
local answers available for comparison until the clinician chooses to leave.

Only confirmed saves can be recovered. No clinical answers are stored in browser
local storage. Offline recovery is not promised; page-exit saves are best effort.
The PDF workflow warns before leaving unsaved work through its tabs/template
controls and on browser exit, but it does not claim a lossless navigation lock
through every application screen. **Discard unfinished form** retains its saved
history and prevents stale sessions from reviving that draft.

**Completed form history** retains the approved answers against the immutable
template. Downloading a reviewed copy re-renders that snapshot; it is not a
byte-identical archive of the original downloaded binary. Editing an unfinished
draft does not alter an earlier approved copy.

### Clinic blank-form library

Active practice owners, administrators and providers can publish explicitly
attested blank templates. Active members can import a private copy. Each published
version preserves its original bytes and mapping; publishing the next version
does not change earlier copies. Withdrawing a family prevents new imports of its
versions, but does not delete private copies already in use. Removal from the
practice revokes shared-library access. Answers, completed copies and patient
charts are never shared through this library. Inspect static page text for patient
information: PDF-field checks cannot certify that the entire page is de-identified.

## Patient intake and the scribe

The patient portal **Forms** tab offers **Prepare for your visit**. A patient may
submit concerns, their symptom timeline, reported medications and allergies,
interval changes and questions for an upcoming appointment. English, French,
Spanish, Portuguese, Simplified Chinese, Japanese and Italian question and consent
copy are included. The selected language also describes the submitted answers.
The connected clinician workflow controls also follow the seven-language interface
toggle. Patient answers, quoted evidence, clinical names and original template
labels are not machine-translated by an interface-language change. Fluent clinical
review of all language copy remains a release gate. Common workflow messages are
localized; uncommon server diagnostics can still fall back to English.

Submission requires an active portal account mapped to the same patient and an
eligible appointment. One immutable report is retained per appointment; identical
retries do not duplicate it. A patient can submit an immutable correction after
reloading the latest report. Each correction contains a complete answer snapshot
and is bound to the exact previous content hash; competing corrections cannot
silently overwrite one another. The original and correction history remain
visible to the clinician, including answers changed back to their original wording.
Clinician review is recorded against one exact report hash. A later correction
requires review again. This channel is not monitored
for urgent concerns, and submission is not an acknowledgment by a clinician.

Clinicians can read reports on the chart. When the scribe is started from the
matching appointment, select individual fields to include in the next draft.
Those fields remain explicitly patient-reported and separate from the encounter
transcript. Selection is saved in the unfinished workspace, resolved again on
the server before generation, and attached as immutable source context when the
note is saved. The note screen can display the original attached report. Its
facts require separate review; the recording alone cannot corroborate them.
Refinement and saved-note regeneration resolve the same intake context again on
the server. Live previews are paused when intake is selected so they do not show
a note drafted without it. Grounding now loads the server-resolved selected report
or the saved note's immutable intake context before checking. Intake evidence is
shown as a separate patient-reported source, not transcript or chart corroboration.
An intake citation must be a unique, exact original-language passage within one
answer. Translation is not represented as a verbatim quote. Delayed checks are
invalidated by source edits, including same-length corrections. A failed context
load offers retry and does not proceed as though the report were empty. A new
patient correction does not rewrite a report already attached to a saved note.

## Medication comparison

Select one current, clinician-approved document and compare it with the patient's
recorded medication summary. AI suggestions must quote the source; manual
comparisons also require an exact supporting passage. Each proposed addition,
change or removal starts unchecked. Editing a proposal clears its acceptance.

Applying selected changes rechecks the original document and the current chart
summary inside the save workflow. A stale source, changed summary, duplicated
entry or unmatched old medication prevents the update. The previous summary,
resulting summary and accepted comparisons are retained. This updates only
`patients.current_medications`: it does not issue, change or discontinue a
prescription, and does not modify an external EMR medication list.

## Questions about chart records

Search the available signed notes and approved documents, explicitly select up
to ten sources, then ask a question. The model returns exact source excerpts,
not treatment advice or a synthesized clinical conclusion. Every quotation must
be unique and verbatim in a selected source; unsupported or ambiguous citations
are rejected. Sources are rechecked after the response arrives.

Click a citation to load the current reviewed source text and highlight the
passage. Document page numbers are derived from the approved extraction, not
trusted from the model. Record dates are labelled separately from any event
date stated in the passage. A missing answer does not establish that an event
never happened. Conflicting passages require clinician interpretation.

The source picker lists up to 50 matching notes and 50 matching documents and
reports additional matches. Narrow the search to find older records. Selected
source text is limited to 120,000 characters; exceeding that limit refuses the
request rather than silently dropping records. These features search this
application's records, not an external EMR. AI requests use the configured
consent and data-boundary controls, with disclosure recorded before transmission.

## Results follow-up

The chart **Results follow-up** panel can track a recorded lab result or approved
result document. The **Finish my day** worklist lists explicitly tracked results,
twenty at a time, including due dates and overdue labels. Neither list claims
to represent every result received by the clinic.

The accountable clinician records each step: received, reviewed, communication
recorded, follow-up open, completed. A follow-up requires a plan and due date;
completion requires an outcome or a reason no further action is needed.
Communication records must describe what actually happened or why communication
was inappropriate. Recording a status does not send a message, contact a patient,
place an order or perform the follow-up. A changed source requires explicitly
restarting review, while earlier events remain in the history.

Optimistic versions and retry identities prevent stale overwrites and duplicate
events. The history is append-only through the API. Accountability stays with the
owning clinician; a linked task or staff handoff does not complete this workflow.

## Clinic action inbox and coverage

The dashboard and **Finish my day** expose a unified inbox for this clinician's
open tracked results, referrals and tasks, plus handoffs explicitly assigned to
them. It supports type, overdue and attention/coverage filters and stable,
twenty-item pagination. This is not a complete external EMR inbox. Open an action
inline or navigate to a chart only when authorized.

The clinician can create one linked follow-up task per result/referral after
reviewing the current source and entering explicit instructions. Sharing remains
a separate, deliberate handoff action. Staff receive only those shared fields,
never automatic chart access. Handoff acknowledgment/submission and clinical task
completion are distinct; neither records a message, order or patient contact that
did not happen.

Source changes pause linked task progression and staff access. Result stamps cover
the result workflow and the underlying lab row, or the document and its approved
text-review row. A revoked/missing document review also invalidates the link.
Refreshing instructions after review does not silently re-share them; the
clinician must share the updated snapshot explicitly. Remote object-storage
changes outside the app are checked when the original is opened, not continuously
by the SQL stamp. Reopen the source before attesting that instructions are current.

A completed result or closed referral stays in the inbox while its linked task is
open, so the clinician can reconcile the remaining work. Missing or stale sources
still block completion/rescheduling, but an obsolete task can be withdrawn through
the existing version-checked lifecycle action with a recorded reason. Withdrawal
does not complete the source workflow or reopen staff access.

Away dates name an eligible colleague as a preferred backup. Saving or clearing
them is versioned, so an old browser cannot cancel a newer arrangement. They do
not transfer chart access or automatically reassign tasks. Arrange coverage with
the colleague and explicitly reassign applicable handoffs before leaving.

## First live Canadian EMR: intentionally not enabled

OSCAR Pro, TELUS PS Suite, Accuro and TELUS Med Access remain manual export profiles,
not live integrations. The vendor-neutral adapter refuses live requests. The
clinic has not selected a vendor. Before implementation, obtain:

- The exact EMR product/version, clinic province and participating organization.
- Vendor-approved sandbox/API documentation, access terms and authorized scopes.
- Securely configured sandbox credentials; do not paste secrets into chat.
- Approved patient-matching rules, clinician authorization and minimum data scope.
- A reviewed write-back contract: signed-note rules, idempotency, vendor receipts,
  reconciliation, partial failures and what requires a human retry.
- Clinic privacy/security approval for hosting, retention, audit and data flow.

Qualify the chosen adapter with synthetic records before a separate production
enablement decision. No vendor calls, live connection or successful delivery are
simulated by this increment.

## Access and release checks

New workflow tables are excluded from generic data APIs. Row-level policies and
explicit patient ownership checks both apply; portal submissions have a separate
patient-account check. Patient access exports include the new patient-specific
records. Approved PDF binaries are not embedded in that JSON export. Account
purge removes the new records before their parent records. Retention applies to
intake and review histories; normal edits cannot erase them.

Local verification on October 12, 2026 uses only synthetic fixtures. A clean
PostgreSQL 16 database applied all 163 applicable migrations, recording two
Supabase-only skips. The API test role is explicitly non-superuser and cannot
bypass row-level security; the separate fixture/admin connection is not used for
patient API requests. All 53 focused backend tests passed, including draft
conflicts, immutable corrections, clinic-library isolation, underlying lab edits,
handoff revocation, revoked document approval, coverage versions and patient
export/account deletion coverage. The 34 existing task-lifecycle database tests
also passed after adding safe withdrawal of stale linked work.
All 140 focused interface tests and 29 follow-up interface regression tests passed
after updating the unsupported-source copy assertion. Frontend and backend
typechecks, the production build, generated-type
comparison and pilot bundle checks passed. Changed-file lint had zero errors and
13 warnings in existing surrounding code. The new workflow modules had no lint
warnings. No CI configuration was changed.

The targeted Chromium journey passed with real login, API and restricted database:
upload a synthetic blank PDF, save an answer, reload, resume the exact draft,
require a rendered preview and explicit review, download and inspect the saved PDF
field value, then edit and verify approval is cleared. Both authentication setup
checks and the workflow passed (three browser tests). The rendered canvas was also
visually inspected. Local-only port/hostname overrides avoided another application
on port 8080 and preserved normal same-site cookie rules; no CI or application
security setting was weakened. The static query check passed, with 63 dynamic
references outside its static coverage.

The October 12 package advisory scan reported no advisory for the added
`pdfjs-dist` dependency. It reported 13 other dependency findings (8 high, 4
moderate, 1 low), including build-tool transitive packages. This is not a clean
dependency audit. Triage reachability and apply separately tested updates; do not
blindly accept a forced major-version framework upgrade.

Synthetic tests do not qualify real-provider output quality, clinic PDF layouts,
physical clinic devices, all browsers, fluent clinical language copy or clinician
workflow acceptance. Those remain release gates, alongside the operational and
privacy checks in `release-candidate.md`. Production deployment, live EMR
enablement and merging are outside this change.
