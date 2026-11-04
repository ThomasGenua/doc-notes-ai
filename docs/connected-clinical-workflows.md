# Connected clinical workflows

For the newer conversation inbox, expected-results register, filing corrections,
document sorting, expanded briefs and disabled EMR contract preparation, see
[Daily clinic workflows](daily-clinic-workflows.md).

These workflows connect the scribe to patient intake, original PDF paperwork,
reviewed chart sources, medication-summary updates and results follow-up. This
increment adds durable form drafts, a versioned clinic blank-form library, patient
corrections, intake-aware grounding, and a unified clinic action inbox.

Deploy the matching API and frontend only after applying migrations `0042` through
`0052` in order and completing the release gates below. Only an isolated local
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
local answers available for per-field comparison with the current server version.
Choose this screen's or the saved answer for every difference, then resolve as a
new draft version. All field reviews and export approval must be repeated.

Patient tabs, workflow switches, sidebar navigation, internal routes and manual
sign-out protect dirty PDF drafts with **Stay**, **Save and leave**, or **Discard
unsaved changes**. A failed/conflicted save keeps the editor and pending navigation
open for retry. Discard keeps the last confirmed server version; an in-flight save
may already have committed. Reload/tab close uses the browser's native warning,
not the custom three-choice dialog. Security expiry/revocation must sign out
without waiting for a clinical editor. The same in-memory controller now covers
unsigned note edits, patient-bound scribe workspaces, referral/work-note drafts
(including fields before composition), translated-handout drafts and edits, note
template edits, and uploaded blank-PDF mappings. It does not qualify every legacy
editor or provide offline storage.

**Save and leave** saves drafts; it does not sign notes, send letters, release
handouts, or complete follow-up. Blank-template and translation-alignment
attestations must still be checked explicitly. Failed saves leave the editor
visible. Existing note-template updates compare the opened `updated_at` version;
letter draft retries retain their immutable payload and mutation identity before
applying later edits. A conflict is not resolved by silently overwriting it.
Security sign-out cancels queued navigation and suppresses late editor updates;
it cannot undo an already-committed request. Navigation-time discard does not call
the server's destructive draft-close endpoints.

Only confirmed saves can be recovered. No clinical answers are stored in browser
local storage. Offline recovery is not promised; page-exit saves are best effort.
The PDF workflow warns before internal navigation and browser exit, but cannot
guarantee recovery after a forced close or security sign-out. **Discard unfinished form** retains its saved
history and prevents stale sessions from reviving that draft.

**Completed form history** retains the approved answers against the immutable
template. New exports are byte-identical archives; only legacy copies without a
binary are regenerated and labelled accordingly. Editing an unfinished draft
does not alter an earlier approved copy.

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

The lab results list opens this same workflow for an individual patient-linked
lab. It loads the current result from the server and opens its existing workflow
when already tracked; otherwise, the clinician must confirm the patient/source
match before adding it. Results without a linked patient cannot be tracked here.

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

Away dates request an eligible colleague's acceptance. Only that active colleague
can accept/decline the current version. Date/backup changes require new acceptance;
expired, cleared or membership-revoked arrangements are not accepted coverage.
Old rows are labelled **Not requested**, never backfilled as consent. The request
shows the clinician's identity, clinic and dates, and retains response history.

The outstanding-work checklist lists this clinician's open tracked results,
unresolved chart-linked referrals, and open tasks, twenty at a time. Linked tasks
appear once with their open source; a completed source with an unfinished task
still leaves that task visible. External records and results never entered into
follow-through are excluded. The **Overdue only** filter uses the clinic date;
an overdue label is not a sent notification. Accepted coverage does not share
charts or automatically reassign anything.
Review shared instructions for each task before explicitly assigning its handoff
to the accepted backup. The server rechecks the coverage version and membership.
Existing handoffs are not silently undone when coverage changes; review them
separately. **Assigned to backup** is not proof of task completion. Unlinked
results/referrals open source review in the inbox before a task can be created.
Referrals without a saved letter show their recorded reason, notes and report
summary. Changed/unavailable sources block linking or assignment until reviewed;
closed linked tasks are not silently reopened or replaced. Active chart ownership
is rechecked for source reads, and a colleague accepting coverage gains no chart
access. Checklist cursors now contain both kind and ID; deploy frontend and API
together.

## Clinic invitations

The dashboard's **Clinic invitations** panel lets active owners/admins create
seven-day invitations for a colleague's exact email and provider/staff role.
Only owners may invite admins. Copy and share the generated link manually; no
email is sent by this flow. The link opens review, not automatic acceptance.
After signing in, an invited user can also load pending invitations on the
dashboard. Acceptance requires that exact verified address in the server account,
and the inviter must still have permission. Verify the sender's account address
and clinic before accepting. The UUID link is a locator, not a bearer credential.

Recipients can decline; authorized administrators can revoke a pending invitation.
Expired/revoked invitations cannot be accepted. Retries are idempotent. Invitations
cannot upgrade, reactivate or replace an existing membership. Joining does not
grant patient-chart access. Admins cannot elevate themselves, manage other admins,
or change/remove owners. Ownership transfer remains an operator procedure.
Invitations and membership changes are audited. Pending invitations are capped at
100 per clinic, with the latest 100 authorized invitations shown in the panel.

## Exact PDF archive and pilot measurements

New reviewed exports retain the actual rendered bytes, SHA-256 checksum, creation
timestamp and renderer version. Idempotent export retries and history downloads
return those bytes, not a new rendering. Archives are immutable and integrity
checked; the rendered archive limit is 16 MiB. Legacy copies without a binary are
explicitly labelled as regenerated, never presented as the original approved
bytes. Patient-record JSON includes answers and archive metadata, not the binary;
obtain it through the authorized completed-form history download. Generating,
archiving and downloading are distinct from sending, receiving or signing.

`npm run pilot:report` (server directory, authorized admin database connection)
now adds weekly PDF-save/export failure and conflict attempt counts, current
recording states, and unfinished scribe/PDF/manual-EMR-handoff snapshots. These are
operational counts, not distinct failed encounters, recovery rates or proof of
clinical quality. Metric transport failures never block clinical work. No answer,
transcript or error text is sent with the new events. The existing retained-text
ratio now preserves Unicode letters; it is a token-overlap proxy, not a validated
multilingual editing metric (especially for text without spaces).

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

Synthetic tests do not qualify real-provider output quality, clinic PDF layouts,
physical clinic devices, all browsers, fluent clinical language copy or clinician
workflow acceptance. Those remain release gates, alongside the operational and
privacy checks in `release-candidate.md`. Live EMR enablement requires a separate
decision after the vendor and clinic requirements above are satisfied.
