# Clinic revenue and chart review

Apply API migrations through `0148_clinical_impact.sql`. Migrations 0147 and 0148 add partner operations, versioned decision links and correction reviews. Migration `0145_ohip_period_reviews.sql` adds private clinician statements and month-end records. Use synthetic data in an isolated environment to rehearse the workflow. No partner or ministry connection is enabled by these migrations.

## Billing review

Start with the [90-day billing audit](historical-billing-audit.md) for historical exports and optional clinic comparisons. Use the existing visit and month-end workflows for ongoing billing.

Open **End of Day → Visit billing and reconciliation** as a clinician with an active Ontario practice. The [Ontario workflow](ohip-workflow.md) describes access, dated schedules, eligibility and test files.

1. Open **Corrections and filing calendar**. The calendar covers your signed visits across service dates, including unbilled visits. Select a deadline or **No verified deadline**. A zero amount on an unbilled visit means that there is no estimate. Verify dates against the applicable program. Initial dates depend on the configured fee book. A correction uses the deadline recorded with the rejection.
2. Open a visit under **Needs correction**. Check the report date, file, reason and affected service. For a mixed decision, retain accepted lines and correct the rejected services. After an upload, check **Resubmitted** and then **Correction reported**. A report can still have a shortfall. Match the deposit separately.
3. During claim review, check any recurring rejection reminder. A fee and reason must have at least two rejections in the past year and current guidance in the applicable schedule. Choose the services and diagnosis yourself. When previewing a fee book, compare its fixed rates with current rates for the same recorded services and units. Missing and variable rates are counted separately.
4. For an authorized case review, open **Audit preparation** on a saved claim. Check consent and confirm the confidential JSON export. It contains signed documentation, addenda, service details, review records, payment history and follow-up dates. Clinical text may contain identifiers. Keep it in approved secure storage. The separate monthly summary CSV uses fixed metrics and contains no notes, statement references or patient fields.

### Payment file mapping

Use the worksheet import to select a UTF-8 CSV or TSV up to 1 MiB with one header and up to 9,900 data rows. Use 8–64 unique column names. Avoid embedded delimiters, quotes and line breaks. Verify each of the eight mappings before applying them.

| Worksheet field | Required value |
| --- | --- |
| `batch` or `payment_version` | Original worksheet key for the applicable report or revision |
| `claim`, `line`, `fee` | Original claim identifier, service position and fee code |
| `billed_cents`, `paid_cents` | Integer cents or CAD with exactly two decimal places, using the same unit for both |
| `outcome`, `reason` | Paid, adjusted or rejected with the applicable reason code |

Extra columns stay in the browser. Applying a mapping prepares a worksheet. Preview it, check all services and confirm before recording. Use an approved export that preserves the worksheet identifiers. Raw ministry files and proprietary fixed-width reports require separate validation.

### Month-end

Choose a month and refresh **Month-end review**. Payment reports, bank deposits and service dates have different time bases. Keep them separate when reconciling.

- Report totals include first decisions and the net change of each revision, even if the previous decision fell in another month. Investigate unmatched reports and deposit differences.
- Deposit totals use active deposits dated in the month. A cross-month allocation can match a report from another period.
- Service totals reflect current balances of visits in that month. Enter additional program statements separately. Use a unique non-patient reference per program and amounts in cents. Reverse incorrect entries before replacing them. Exclude money already recorded on a claim.
- For a completed month, check the figures and save the review. Later changes require a fresh review. Previous versions remain available for export. Saving a review leaves billing operations open.

**Estimated receipts over 30 days** uses uploads from the last year as of today, independently of the selected month. For each outstanding age, it compares uploads still awaiting a first report at that age with 30 subsequent days of observation. The estimate is weighted by billed cents. Unpaid cases contribute zero. It requires ten comparable observations. The displayed range compares older and newer observations. Actual payments and bank timing may differ.

**Visit mix and margin** groups recorded service payments by appointment type and deducts the entered hourly cost for scheduled minutes. Missing time and other expenses limit this estimate. Review time includes measured approvals only.

## Partner exchange

Follow [partner setup](clinic-partners.md) and the [proposed HYPE pilot](hype-pilot.md). Test with a synthetic signing service. A manager can verify service format, status capability and configured staff count. Registration attribution and billing authorization are separate.

When the clinician requests an update for an acknowledged claim, the API posts only `requestId`, `requestHash` and the current positive `revision` as JSON to `statusEndpoint`. Use the same bearer credential as direct exchange. Redirects are refused. Return `{"signed":"<compact signed receipt>"}` using the configured receipt protocol and a newer revision. The normal signature, request binding and stage rules apply. Failed status checks leave the existing claim in place. Never use the status path to submit a claim.

Reception sees assigned work for covered clinicians and can acknowledge an assignment within the existing access rules. The clinician can use **Pilot comparison** on a complete first-report range. Enter measured minutes for the same visits, an hourly cost and pilot expense. The local CSV separates return on time from payments recorded above the original tracked balance. Review even aggregate data for disclosure risk before sharing.

## Clinical review

- In patient continuity, open **Longitudinal review and linked evidence** for one, three or five years of signed visits and same-unit test comparisons. Search applies to the displayed records. The panel shows up to 100 visits, 50 test groups and 30 unreviewed research updates.
- Link only an existing de-identified research question. Literature matches and notices detected after linking are reviewed separately for each chart. Chart identifiers stay local. Check the publication and its applicability before acting.
- In note review, choose the specialty and inspect matching passages and measurement differences. English keyword matches can include negations and past history. The review leaves the note unchanged.
- Open **My workload and referral times** on the dashboard. Choose 30, 90 or 365 days. Signing times use the clinic time zone and weekday hours of 08:00–18:00. Unsigned notes and overdue tasks are current counts. Median days measure time from sending to receiving a report for referrals sent in the period. Review outstanding and unacknowledged reports separately.

## From research to follow-up

Open a patient’s continuity timeline and expand **Longitudinal review and linked evidence**.

- For a linked article, optionally choose a related decision. Document applicability, limitations and your assessment. Saving marks the article reviewed on this chart and captures the decision version. Refresh if the decision changed before saving. A subsequent change is flagged in the assessment history. These are clinician-authored assessments. They never update orders or send chart data to PubMed.
- **Corrections and treatment history** shows explicitly linked letters, sent referrals, instructions, handoffs, released packets and accessible claim records that predate an addendum. Review each item and record whether it was unaffected or follow-up was completed. Contact recipients separately and record the clinical action in the appropriate record. Unlinked documents and external copies require a separate check. Prescription entries and changes between successive scores for the same screening instrument describe recorded history. Verify actual use, clinical significance and timing independently.
- **Insurance and disability paperwork** accepts up to eight signed visits and 24 exact excerpts. Check addenda, select a purpose and topic, and highlight the minimum supporting text. The API checks access, consent directives, the original text and the source snapshot again before download. Ambiguous excerpts and changes require review. Files may contain identifying clinical information. Store them securely and follow the clinic’s release process. The export is a draft for review, with no eligibility determination or automatic filing.
- **Compare report times by specialty** on the dashboard includes destinations with three or more dated reports received after or at referral. Medians measure time from sending to receiving a report. Confirm current availability with the recipient.
- In **Specialty review**, prioritize topics on this device. Only fixed topic keys are stored, scoped to the account and specialty. All original checks remain available. Review status resets after a note edit.
