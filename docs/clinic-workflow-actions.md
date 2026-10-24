# Clinic workflow actions

This release connects referral exceptions, reusable clinic worksheets and reviewed incoming-document actions to the existing patient chart. Applying an action review does not send referrals or messages, prescribe treatment, or add a live EMR integration. A separate explicit [reviewed portal-delivery workflow](document-intake-and-messaging.md) can now send approved message drafts; the same extension adds an incoming-document holding and page-sorting workspace.

## Referral exceptions

Open a referral from the clinic action inbox or its saved chart letter. Record the reason, next action and due date, then explicitly confirm the decision. An open exception remains in the inbox and coverage work even if its referral is later withdrawn or acknowledged; resolve it explicitly when reconciled.

Redirection requires a different saved referral letter on the same chart. It creates a new pending, unsent referral and cancels the old one without replacing its letter, recipient, transmission evidence or report history. The replacement cannot already have a referral. Exception changes use optimistic versions, payload-bound retry IDs and immutable event snapshots.

## Reusable clinic form packs

The Original PDF forms workspace provides three versioned, English clinic-authored worksheets:

- Work and functional abilities
- Insurance information summary
- Referral information checklist

These are not official government, provincial-program or insurer applications. Review the blank PDF and confirm suitability before importing a private template; obtain any required official form separately. Imported blank templates can use the existing clinic-publication workflow.

Each worksheet has two pages and eight editable fields. Patient identifiers and clinician attestation are required. Documented-fact fields can use the existing source-backed drafting workflow. Capacity, restrictions, prognosis, eligibility and attestation are clinician-judgment fields and cannot be AI-drafted. Existing per-field review, PDF preview and immutable exported-byte history still apply. Released pack versions must not be silently changed.

## Incoming document actions

Open an approved document-text review to prepare actions from its current source. Clinicians can request optional grounded suggestions or enter proposals manually. Each proposal requires a title, wording and an exact supporting passage; dates remain unset until entered by the clinician.

Save and resume drafts without creating work. Applying a review requires patient-identity confirmation, an approve/reject decision for every proposal and overall confirmation. Only approved tasks become pending tasks. Approved patient-message drafts remain in review history and are not sent to the portal. Medication changes use the existing separate comparison and approval workflow.

Source changes invalidate saved drafts. Dismiss a stale draft and review the current document. A stored document or approved-text change also suspends progress and handoff of derived tasks through the existing linked-source guard; withdraw obsolete work and create current-source work after review. Object-store identity is checked during source preparation and application, not continuously in the background.

Duplicate detection warns about identical approved page records on the same chart and blocks repeated same-kind actions for the same passage and source version. It is not a patient-matching service or a general fax/document deduplication engine. Review history displays the latest 20 completed reviews; the patient-record export includes the retained records.

## Access and rollout

Apply server migrations 0053 through 0055 before running the new API and frontend together. New workflow records are owner-scoped, protected by row-level security and unavailable through generic data endpoints. Existing authorized destructive-purge paths can remove their dependent records; ordinary workflow operations retain history.

Migration 0055 grants authenticated callers schema lookup on `private` so the existing already-granted clinic membership helpers work on fresh installations. It does not grant table access, schema creation, additional function privileges or a row-level-security bypass.

The interface includes French, Spanish, Portuguese, Simplified Chinese, Japanese and Italian labels. The worksheet content remains English. Clinical-language acceptance, real-model extraction quality and clinic suitability still require their own qualification; automated workflow checks do not establish these.

## Verification

Synthetic restricted-PostgreSQL regression tests cover owner isolation, wrong-chart access, immutable retries, stale writers and sources, pending decisions, duplicate actions, unsent message storage, rerouting, template privacy, authorized purge and patient-record export. Frontend tests cover approval resets, failed saves and retries, draft navigation, source staleness, import confirmation and translation coverage.

The Chromium journeys exercise referral exception editing, worksheet import, draft persistence across reload, approved task creation and other-clinician denial. Only original-object identity is simulated; UI, API, database, access controls and PDF rendering use their actual implementations. Tests do not contact a production clinic or paid model.

For PDF layout QA, run `server/scripts/render-clinic-form-packs.ts` from the repository with its normal test environment, then render the generated PDFs with Poppler. Canonical editable fields, filled appearances and deterministic bytes are checked by `clinic-actions.test.ts`; inspect every filled page visually as well.
