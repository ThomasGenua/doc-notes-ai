# Clinical decision memory and specialist-answer review

Implemented 2026-10-23. These are clinician-operated workspaces, not autonomous clinical decision support. They reuse the owned, versioned `care_cases` API, source lineage, daily worklist, task lifecycle and patient export.

Follow-on: [guided visit finish and source-linked drafts](visit-finish-drafts.md) adds optional, default-off passage extraction. The manual workflow and safeguards below remain; the statements about no model calls describe this original release, not the separately gated follow-on.

## Clinical decision memory

Open a patient → Clinical workflows → Clinical decision memory → New workspace.

Record the decision, actual rationale, alternatives discussed, patient preference as recorded, and criteria for revisiting the decision. Explicitly record “not discussed” or “not recorded” where appropriate; the software does not infer or invent these details. Open records require an explicit follow-up date. An optional supporting passage must occur exactly once in a linked current source.

At a later visit, open Details → Decisions to revisit → Refresh workspaces. Open the saved decision to review or revise it. Closed records are available through Include closed. Saving a revision retains the earlier reasoning in version history; historical snapshots are labelled as historical, not current instructions. Opening or reading a decision does not resolve it or insert it into a note/model context.

## Specialist-answer review

Open a patient → Clinical workflows → Specialist-answer review → New workspace.

1. Open and explicitly link the original referral and a document whose extracted text has already been approved through the existing document review workflow.
2. Select the referral/report pair and enter each question with an exact, unambiguous original referral passage. The clinician must verify that this report actually responds to this referral; same-patient ownership alone does not establish that relationship.
3. Assess coverage as pending, answered, partially answered, or answer not located in this report. Answered and partial require an exact report passage plus the clinician's assessment. “Not located” cannot claim an answer passage and does not mean the specialist failed to address the question elsewhere.
4. Add any follow-up question or recommendation to Reviewed actions and observations. Adding a follow-up item only creates a pending review item. Accepting it requires a named responsible person/service; actual task creation remains a separate explicit action after saving. It does not share chart access.
5. Confirm the review before saving. Closing requires every question to be reviewed, partial/not-located questions to have a linked item with a recorded resolution or reason, and the existing workspace/task reconciliation requirements to be satisfied.

The saved referral/report pair and question IDs cannot be removed or swapped. Create a separate review for a different report. Question wording may be corrected with retained history; the UI resets the answer assessment when question/evidence wording changes. Refreshing either linked source also resets the question assessments. Recommendations and coverage are entered by the clinician; there is no automatic extraction, AI answer grading, diagnosis or prescribing in this release.

Closing this review **does not close the original referral**, contact the specialist, place an order, send a message, or prove care occurred.

## Safety and boundaries

- Patient/physician ownership, current patient identity confirmation, source hashes, optimistic versions and idempotent retries are enforced by the dedicated API. Generic direct writes remain blocked.
- All saved source links are retained. Changed source content requires refreshing and reviewing it. If a linked source is unavailable or withdrawn, copied payload/history is withheld under the existing reconciliation workflow; records are not deleted.
- Workspaces and their recorded history are included in the existing scoped patient record export. Worksheets remain visibly unapproved and are not signed notes or executable orders.
- No new model calls, live EMR integration, external transport, or automatic patient communication. Vendor-approved sandbox access remains a prerequisite for any live Canadian EMR filing.
- Interface labels are provided for Spanish, French, Brazilian Portuguese, Simplified Chinese, Japanese and Italian. Clinical content is not automatically translated. Fluent-speaker/clinical review of these labels remains required before language-specific clinical release. Generated worksheet headings and API validation errors currently remain English.

## Release and verification

Apply `server/migrations/0066_decision_consult_review.sql` using the normal migration runner before releasing the new API/frontend. It only expands the allowed workspace kinds; there are no new tables or permissions. This migration was tested on an isolated local database, **not applied to production**. Reverting the constraint would require handling any retained new-kind records first; do not delete clinical records to roll back.

Local verification uses synthetic data only:

- 35 backend tests: new decision/consultation validation and restricted-role database tests, existing clinical-completion/daily-workflow regressions, and patient-export tests.
- 19 focused UI/worksheet tests, including review invalidation, pending follow-up creation, saved pair retention and six-language catalog shape.
- Two Chromium feature journeys, plus two authentication setup tests: save/reopen decision reasoning, and link/review report evidence while leaving referral status unchanged.
- Frontend/backend type checks, focused lint, production build, database schema invariants, generated-type alignment and static query checking.

The broader `uiMessageCoverage.test.ts` audit has two outstanding failures outside this feature: 92 dynamically unresolved translation call sites against its limit of 78, and a duplicate `clinician-entered` key in the existing connected-workflow/practice catalogs. Both failures were reproduced by running the unchanged audit on a separate source snapshot of base commit `16d5e4d6`. No missing static translation keys for this addition were reported. No audit limit was raised and no CI setting was changed. Query checking reports references it cannot statically verify; it is not a proof of every query path.

Browser tests seed approved text and use a local synthetic HEAD-only storage responder. They do **not** validate real PDF extraction, a model, clinician comprehension, production infrastructure, or live integration. Clinic pilot and language review remain separate release work.

Run `npx playwright test e2e/decision-consult.spec.ts` as an isolated qualification run against a seeded local E2E database and matching frontend/API configuration. Set `DATABASE_URL` to its restricted application role, `DATABASE_ADMIN_URL` to the same local test database's fixture role, and `S3_ENDPOINT=http://127.0.0.1:19011` with synthetic AWS credentials. The spec owns that port for its HEAD-only responder and deliberately refuses a different storage configuration. Do not run this fixture against production or mix it with storage specs that require a different endpoint.
