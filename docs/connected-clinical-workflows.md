# Connected clinical workflows

These five additions connect the scribe to patient intake, original PDF paperwork,
reviewed chart sources, medication-summary updates and results follow-up. The
candidate implementation requires migration `0042_connected_clinical_workflows.sql`
and the matching API and frontend. Do not deploy until its restricted-PostgreSQL
tests and end-to-end workflows pass. No migration has been applied to production.

## Original PDF forms

Open a patient chart, choose **Clinical workflows**, then **Original PDF forms**.
Upload a blank, unsigned PDF and inspect its detected fields. For a static form,
add positioned text boxes using page coordinates in PDF points from the bottom-left
corner. Every existing form field must be mapped. New text boxes cannot overlap
each other or extend outside an unrotated page. Save the mapping as a reusable,
physician-private template; existing templates are immutable.

Each field defaults to clinician judgment. Only fields explicitly classified as
factual may be sent for AI drafting. Select signed notes or current, approved
document text, inspect the suggested answers and their supporting quotations,
then explicitly use or edit each answer. Judgment fields remain clinician-entered.
Missing answers and conflicting sources do not become accepted answers.

Download the unapproved preview and inspect its original layout. Review every
field, including intentionally blank optional fields, before approving export.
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
Unfinished PDF answers are screen-local, not autosaved drafts. Switching workflow,
template or patient clears them; only an approved export retains its answer
snapshot. Persistent unfinished forms remain a follow-on improvement.

## Patient intake and the scribe

The patient portal **Forms** tab offers **Prepare for your visit**. A patient may
submit concerns, their symptom timeline, reported medications and allergies,
interval changes and questions for an upcoming appointment. English, French,
Spanish, Portuguese, Simplified Chinese, Japanese and Italian question and consent
copy are included. The selected language also describes the submitted answers.
Fluent clinical review remains required; the clinician-side workflow controls and
server refusal messages in this increment are in English.

Submission requires an active portal account mapped to the same patient and an
eligible appointment. One immutable report is retained per appointment; identical
retries do not duplicate it. Corrections must be discussed with the clinic instead
of silently replacing the original patient report. This channel is not monitored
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
a note drafted without it. The existing automated grounding check still excludes
patient intake and says so on screen; intake-only facts may be flagged as
unsupported and must be reviewed against the separate report, not deleted merely
because they were absent from the recording.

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
events. The history is append-only through the API. The initial implementation
keeps accountability with the owning clinician; it does not assign this worklist
to a different staff member. Existing team handoffs remain a separate workflow.

## Access and release checks

New workflow tables are excluded from generic data APIs. Row-level policies and
explicit patient ownership checks both apply; portal submissions have a separate
patient-account check. Patient access exports include the new patient-specific
records. Approved PDF binaries are not embedded in that JSON export. Account
purge removes the new records before their parent records. Retention applies to
intake and review histories; normal edits cannot erase them.

On October 7, 2026, verification passed: 160 focused frontend tests (workflow
controls, scribe generation, refinement, grounding and workspace recovery), 21
backend PDF/workflow-rule/workspace-validation tests, frontend and backend
typechecks, the production build and the pilot bundle-scope check. Changed-file
lint reported no errors, with twelve existing warnings in surrounding code; the
new backend workflow modules have no lint warnings. A synthetic PDF was rendered
and visually inspected after the final wrapping correction. Its canonical values
and widget appearances are also covered by tests. No CI configuration was changed.

Restricted-PostgreSQL migration and access-control qualification remains required:
the local Docker engine failed during startup before its test database could run.
Do not interpret the pure or mocked tests as proof of those database boundaries.
Real-provider output quality, clinic PDFs, patient language copy and clinician
workflow acceptance also need qualification before clinical use. CI repair, live
EMR integration, merging and production deployment are outside this change.
