# Practice follow-through

This increment is local workflow functionality, not approval to operate a live clinic integration. Apply migration `0064_practice_workflows.sql` through the normal release process before deploying its API/UI. No production migration or deployment was performed during implementation.

## Available workflows

- **Patient check-ins and clinician-directed recalls:** a responsible clinician selects the patient, exact questions/instructions and due date. Reports remain patient-, caregiver-, staff- or clinician-attributed. Responses can be corrected before review; every submitted version is retained. Reviewed responses are immutable; a new follow-up is required for subsequent changes. The comparison view shows reports over time, without inferred scores or automatic treatment recommendations.
- **Staff preparation:** an active colleague in the clinician's practice receives only explicitly shared instructions and questions. Membership loss removes access. Staff may submit answers, never approve, prescribe, send or open the chart. Form assignments use factual fields from an immutable mapped template; clinical-judgment fields cannot be delegated. Accepting the submission creates a new PDF draft with every field review cleared. Final PDF review/export remains in Original PDF forms. Referral preparation records remain reviewed packets of instructions/answers; they do not automatically create or send a referral letter or attach chart documents.
- **Pharmacy requests:** record source reference, pharmacy, requested medication and received date. Explicit decisions include clarification, appointment, decline, preparation and a same-patient duplicate link. Manual transmission evidence requires a reviewed/prepared request, destination, past time and reference. It is labelled **manually recorded / unverified**, never delivered or electronically prescribed. No pharmacy endpoint is called.
- **Caregiver accounts:** clinician-recorded authority/consent, relationship, scope and expiry; acceptance requires the invited email on a verified, separately authenticated account. Scope is limited to shared check-ins/recalls, including retained reports in those categories. It does not confer general chart, medication, lab, intake, message or instruction access. Expiry, revocation, verification loss and patient archival are enforced on access. The one-year invitation limit is a product bound, not a legal rule. Clinical/legal review of authority and applicable consent remains necessary.
- **Specialty workflow packs:** versioned questions and instructions, source/revision, review deadline and explicit clinician validation. Draft, expired or retired versions cannot be assigned. Existing assignments retain their exact snapshot; later pack edits do not change past patient questions. No default pack is described as clinically validated.
- **EMR readiness:** persistent vendor/province and approval-evidence references. Missing evidence stays visible and does not activate an adapter. The existing contract scenarios remain available; no live Canadian EMR adapter is registered.
- **PDF qualification:** inspect the immutable blank/mapping, fill with synthetic answers, reopen and verify values/appearances, render every page, and attest to source revision, permission and layout. Qualification binds the exact blank, mapping and sample answers. This is an operator attestation, not government/clinic approval, and does not override export safeguards or make an unsupported PDF safe.

Clinician entry: patient → Clinical workflows → Practice follow-through. Shared work is also available on the dashboard and patient portal. Caregivers do not need a patient-chart association to accept an invitation and access their limited shared work. Loading shared work is explicit; nothing is emailed or sent by SMS. A visible portal assignment does **not** prove the patient has read it. Contact attempts and closure require explicit documentation.

The new controls are translated into French, Spanish, Portuguese, Simplified Chinese, Japanese and Italian. Clinical text is not translated by the UI dictionary. Server validation messages remain explicitly English. These translations have not been clinically validated for patient-facing deployment.

## Authorization and retention

The dedicated connected-workflow routes expose no generic table CRUD. RLS and explicit SQL predicates enforce ownership and recipient access, including when development uses a bypass-capable database role. Mutations lock current records, compare versions, and use payload-bound retry identities. Patient identifiers are checked against the displayed identity before creation. Shared work's identity, recipient and question set are immutable; cancel and recreate to change them.

Work-event history is append-only. New patient records participate in the existing custodian-scoped record export, excluding operational hashes. Reusable clinic configurations are not patient records and must contain no patient data or credentials. Their changes are retained in audit logs. Existing retention/account deletion uses explicit destructive-purge authorization; no new background purges were introduced.

## Public Canadian form inspection

On 2026-10-22 the official Ontario **4422-84 (2026/04)** laboratory requisition was downloaded from the [Central Forms Repository](https://forms.mgcs.gov.on.ca/en/dataset/014-4422-84/resource/76306080-2495-46a2-a9b0-80e371ec4eca). Read-only inspection found one page, encryption, 109 canonical fields, 112 widgets and no XFA. It remains unsupported: the renderer rejects encrypted blanks and supports at most 100 mapped fields. No decryption, flattening, script stripping or government-PDF redistribution was performed. Existing CPP/T2201 reference entries are still references, not newly qualified forms.

A synthetic two-field PDF was filled, reopened, rendered and visually checked; accents, multiline text and field placement were visible without clipping. This validates the mechanism, **not** any official Canadian form. The PDF skill's conservative preservation/inspection requirements are reflected in the qualification flow.

## Small-clinic pilot plan — not yet run

Recruiting clinicians and collecting patient information require the clinic's authorization. Suggested cohort: 3–5 consenting clinicians, plus one staff workflow and one consented caregiver scenario, after existing release/privacy gates pass.

1. Run synthetic wrong-patient, removed-member, expired/revoked-caregiver, stale-version and duplicate-retry scenarios first. Confirm staff cannot access the chart and cannot fill judgment fields.
2. Record a baseline using existing review-time reporting; separately measure time to complete a form, resolve a pharmacy request and review a check-in. Use aggregate timing/counts, not copied clinical content.
3. Record correction rate, incomplete/overdue follow-ups, duplicate requests identified, abandoned drafts, failed transfers, patient comprehension issues and staff handoff rework.
4. Compare baseline and assisted workflows by clinician and workflow. Do not infer improved clinical outcomes from time saved. Set acceptance thresholds with participating clinicians before data collection.
5. Pause for wrong-patient disclosure, unauthorized access, lost or falsely completed work, incorrect factual content, unsupported official-form output, or patient confusion about urgent monitoring.
6. Obtain explicit clinician sign-off for each specialty pack and form version, plus local privacy/hosting approval and operational support coverage before expanding beyond the pilot.

## Remaining external gates

- First clinic/vendor, approved Canadian EMR sandbox/API documentation, hosting/privacy approval, verified patient matching and real receipt tests. Live filing stays disabled.
- Approved pharmacy transport/provider access and real delivery receipts. Manual evidence is not a substitute.
- Supported official blanks and clinic/form-owner permission, completed visual qualification and clinical validation of mappings.
- Qualified consent/guardian-authority review and real clinician validation of specialty packs and follow-up content.
- Actual pilot recruitment, execution and measured outcomes. No real patient pilot was conducted by this change.

## Local verification

Restricted PostgreSQL fixture suite: 9 passing tests for this increment. Neighboring authorization, clinical-completion, daily-workflow, document-delivery and patient-export suites: 47 passing tests after configuring the installed Poppler tools. An initial document extraction run lacked `pdftotext` on PATH; it failed and was rerun with the correct local runtime rather than changing application extraction behavior.

Focused UI/translation suites: 19 passing tests. Browser workflow: three passing tests including two authentication setup cases and the clinician assignment → response → review/history path. Frontend/server typechecks, build and schema/type/query checks pass. Full-suite CI was not repaired or claimed as verified. No production deployment or live integration was attempted.

A repeat browser run encountered unrelated loopback services on ports 8080/4173 before tests could start. Those services were left untouched. The final built UI passed on isolated local API/preview ports 8189/4279 using an ignored temporary Playwright configuration; committed CI/test configuration was not changed.
