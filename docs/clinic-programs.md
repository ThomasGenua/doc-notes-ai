# Clinic review workflows

Apply API migrations through `0131_partner_onboarding.sql`. The browser uses the standalone API. There is no new background sender or patient messaging channel.

## Dashboard

**Coverage and clinic outcomes** checks the existing coverage agreement when the dashboard loads and while it remains visible. Only the owner and the active, accepted clinician backup in the selected practice receive counts. A backup receives no new chart permissions. Changes to the work or coverage invalidate the acknowledgement. Resolve the source records through the existing clinical queues.

- Abnormal labs without a due date and overdue result reviews remain visible until resolved.
- Unanswered referrals include sent referrals without recipient confirmation, missed scheduled report dates and overdue open exceptions.
- Overdue expected investigations and outstanding follow-up tasks appear separately. A task linked to an investigation may appear in both groups. Do not add the categories to infer a patient count.
- Alerts refresh every five minutes while visible and when returning to the dashboard. Keep established urgent-result and on-call processes in place.

**Review clinic outcomes** shows personal counts. Named sharing with the current clinic’s owners and administrators is opt-in, applies to workspace totals, and can be turned off. Each clinician should check their workspace scope before sharing. A clinic manager can download an aggregate CSV when at least three clinicians are represented. No rows are sent to a reseller.

Assisted adoption counts signed notes with saved AI drafts. Time saved compares completed baseline and assisted note observations in each live, non-stopped pilot over 30 days. Multiply the difference between each pilot’s means by its assisted observation count and add those differences. Negative values indicate more time spent. A dash means the data did not support a comparison. Open tasks are a current count. Ontario recovery figures refer to cases opened in the last 30 days and use the [receipt calculation](clinic-partners.md#recovery-pilot).

## Approved workflows

A clinic owner or administrator can approve and retire protocols under **Preventive recalls and office workflows**. Use the clinic’s own reference and wording without patient details. Retire and replace a protocol to change its criteria.

| Workflow | Records reviewed |
| --- | --- |
| Lab or immunization | Inclusive age range and interval from the latest exact, case-insensitive test or vaccine name. Missing history requires a separate choice. |
| Incoming fax | E-fax pages already identified and filed to an active chart, excluding withdrawn documents. |
| Insurance | Drafts for the named form template. |
| Referral | Reviewed referral preparations without a package. |
| Correspondence | Active letter drafts without a saved letter. |

Each clinician previews their own matching charts. Verify dates, eligibility, consent and the original record. Active directives and archived charts are excluded. Recall candidates also exclude recorded marketing opt-outs and open recall work. No screening intervals are built in. Missing local history does not establish that care is overdue.

After individual selection and confirmation the API rechecks the cohort and creates internal tasks with the approved draft and source details. Existing source actions suppress duplicates. Opening the protocol again shows remaining candidates. The clinician must use the ordinary recall, document, form, referral or letter workflow to complete and release the work.

## Individual charts and notes

**Review chart history** compares events against the latest signed visit and keeps open work visible regardless of age. Select a row to inspect its current source. Changes to the source or anchor require a refresh. Each group shows up to 20 items.

**Documentation preferences** can now recognize heading capitalization and separate sections. Review placeholder examples and observe the same presentation change on two notes with matching language and section structure before approval. Disable, undo or delete a preference from the same panel. The preference stores a rule identifier. Existing clinical notes stay unchanged.

See [clinic partners](clinic-partners.md) for billing and reception, and [clinical exchange](clinical-exchange.md) for installation qualification.
