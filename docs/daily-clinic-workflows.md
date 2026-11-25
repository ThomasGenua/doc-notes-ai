# Daily clinic workflows

This increment extends the existing document and connected-clinical workflows.
Apply migrations `0059_daily_clinic_workflows.sql` and
`0060_daily_workflow_safety.sql` and `0061_withdrawn_brief_lineage.sql` after the existing migrations, before deploying
the matching API and frontend. Local qualification uses synthetic patients and a
non-superuser, non-BYPASSRLS database role. Production has not been migrated.

## Patient conversations

Open **Patient conversations** in the day-closeout workspace. Conversations retain
their original messages, explicit reply relationships, unread patient-message
counts and three dispositions: needs action, waiting for patient, and resolved.
A newly received patient reply makes a previously handled thread need action
again. Opening a thread does not mark it read. Marking displayed patient messages
read does not resolve it.

Reply text and a proposed disposition can be saved without sending or applying
the disposition. Sending and recording a disposition require a separate explicit
confirmation against the displayed patient, current portal recipients and current
thread. Resolving requires an outcome. Stale content or recipient changes are
rejected; identical mutation retries do not send twice. Dirty drafts participate
in navigation/sign-out protection and remain server-side, not in browser storage.
The inbox shows 20 threads per page and 50 messages at a time, with older messages
available. This is not an emergency channel or a promise of response time.

## Expected results

From a signed note or an open patient's register, **Track a test I ordered** verifies the current chart on the server without a second patient search. From a signed note, enter the actual order date and expected return date, confirm the patient and explicitly attest that the test was ordered. Nothing is inferred from “consider”, and nothing is ordered in an EMR. This creates one ordinary expected-result entry with a signed-note link (migration 0096); reopening the note shows existing entries. An identical test/request date from the same note cannot be added twice by reopening or retrying. Distinct tests can be tracked separately. Matching, review, contact and clinical closure remain separate actions.

Open **Expected results** from the day-closeout workspace or a patient's clinical
workflows tab. Register a test that has actually been requested, its request date,
expected return date and follow-up plan. This does not place an order in an EMR.
The queue supports overdue filtering, contact-attempt history, cancellation with
a reason, and explicit reopening. Clinic-local dates determine overdue status.

Match a report only after opening its current same-patient lab content or approved
document text. A fresh source hash and explicit confirmation are required. A match
means a report has been associated with the request: it does not mean clinical
review, patient communication, or completion of follow-up. The source chooser
shows up to 50 lab reports and 50 approved documents and explicitly reports
truncation. History is capped at the latest 100 events with a visible limit notice.

## Correcting a wrong-chart filing

Use **Correct filing** in intake filing history. Review the displayed chart,
reason, linked tasks/messages/briefs and expected results before confirming.
Withdrawal quarantines the chart copy while retaining the original upload and
restricted correction record. It does not silently change the copy's patient ID.
Normal chart/source/download/export reads exclude the withdrawn copy. Linked
portal threads are hidden, linked tasks fail source-freshness validation, cached
briefs containing the copy are refused, and matching expected results are reopened
with an audit event. No clinical review or patient contact is recorded by this.

The original intake is held again when it was held or filed. Select the correct
pages and independently verify the destination patient before making a new copy.
A previously dismissed intake remains dismissed; use a fresh upload if required.
Nothing files itself on another chart. The filing history retains a withdrawn
marker; detailed correction reasons and impact snapshots are restricted database
records, not a general patient export or a dedicated correction-history browser.

This is known-lineage protection, not a universal recall: previously issued signed
download URLs can remain usable until expiry; downloaded files, external exports,
manually copied note text, and derived forms require separate human reconciliation.
Do not put another patient's identifying information in the correction reason.

## Richer pre-visit briefs

Briefs now include approved document text, current reviewed pre-visit intake,
referral updates and incoming patient replies. Patient-reported text is labelled
as such; referral status is not evidence a consultation happened. A corrected but
unreviewed intake amendment is not promoted into a reviewed source.

Each category includes up to five records, excerpts are bounded, and unavailable
or truncated coverage is explicit. Source details can be opened through an
owner-/patient-scoped endpoint. Fingerprints include content/review changes, not
only row IDs. Generation rechecks appointment identity, patient consent and the
source snapshot before storing the response; a changed source requires a refresh.
Existing stale briefs retain their stale indication, except withdrawn-document
briefs, which cannot be returned. Sources are untrusted context, not instructions.

## Faster document sorting

PDF thumbnails, strict page ranges, a side-by-side patient/preview layout,
preview-focused left/right navigation, server-saved queue position and
**Save and open next** reduce repeated work. Thumbnail viewing is not a full-page
review. Save-next saves only the draft: it neither approves nor files anything.
Existing PDF limits and active-content/form/signature refusals still apply.
Mixed-patient originals never enter an individual patient's export bundle.

New interface labels have French, Spanish, Portuguese, Simplified Chinese,
Japanese and Italian translations. Clinical content is not silently translated.
Fluent-speaker review of these labels remains a release gate.

## Canadian EMR preparation — live filing disabled

No vendor or clinic has been selected. Existing OSCAR Pro, TELUS PS Suite, Accuro
and TELUS Med Access manual profiles remain manual. The adapter still fails closed
for live filing; no vendor credentials, network adapter or automatic retries are
introduced. Pure contract checks cover reviewed-content hashes, patient/clinic
links, recent identity verification and receipt matching. The sandbox checklist
covers wrong patient/clinic, content changes, duplicate retries, uncertain timeouts,
receipt mismatch and revoked consent/access. Passing a pure contract check is not
vendor certification or permission to write to an EMR.

Before live integration: select the clinic and product, obtain approved sandbox
documentation/access, agree identity and consent rules, implement the vendor
adapter, qualify uncertain-outcome reconciliation and audited receipts, and obtain
clinic approval. Do not enable filing until these prerequisites are satisfied.

## Qualification and release limits

Coverage includes restricted-database ownership, patient identity drift, stale
source/thread rejection, idempotent sends and correction retries, source
withdrawal, expected-result reopening, patient export filtering, cached-brief
invalidation and server-side draft/queue storage. Browser scenarios exercise the
production build with synthetic PDF storage and a local model stub. No paid model
call, real patient data or live EMR was used for qualification.

Synthetic mixed-patient PDFs were rendered and inspected: selected-page copies
contain only the selected patient's page, with the source unchanged. Local
Tesseract is unavailable, so this does not qualify real OCR accuracy. Full runtime
OCR/model quality, multilingual clinician review, concurrent clinic usage, actual
vendor sandboxes and production operational readiness remain separate release
checks. This increment does not alter CI configuration, deploy, or merge itself.

Local verification on 2026-10-18: 2,543 frontend tests passed; 158 targeted backend
tests passed with no skips; five Playwright tests passed (two authentication setup
tests and three end-to-end workflows). Frontend/server type checks, production
build, pilot bundle scope, migration/schema/type/query checks and whitespace
checks passed. Translation coverage was rerun after the final labels. Lint had no
errors but retains warnings; these results do not assert a clean production release.
