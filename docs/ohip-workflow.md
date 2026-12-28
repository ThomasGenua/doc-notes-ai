# Ontario visit billing

Open **End of Day → Visit billing and reconciliation**, set a service-date range and select **Review visits**. The local workflow is available to an active owner, admin or provider in an Ontario practice, for their own signed visits. It requires no billing partner. Choosing a regional display preference or connecting from an Ontario IP does not authorize access. A staff assignment on a recovery review confers no access to the local billing API.

For a first review of an existing clinic export, try the [90-day historical billing audit](historical-billing-audit.md). It also runs offline with synthetic files.

## Scope and readiness

This workflow prepares Ontario HCP fee-for-service claims, produces **test files** and records manual responses. Run the complete workflow with synthetic records before any live use. The existing fixed-width writer has not passed ministry conformance testing. No live MC EDT or Health Card Validation session is created. Confirm eligibility through an authorized service. No schedule, cutoff, office code, pricing exception or filing deadline is supplied by the application.

Use the separately approved [partner workflow](clinic-partners.md) for connected eligibility or the partner’s supported payment models. For capitation, shadow billing, premiums and incentives, the local [month-end review](clinic-revenue-review.md) records statement amounts only. RMB, WSIB and ministry inquiry submissions remain outside the local workflow. Handle uninsured services with the existing invoice option. An existing billing decision blocks a second pathway on the same note. The older full-surface [OHIP screen](ohip-reconciliation.md) keeps its separate, synthetic-only report reader.

## Review an encounter

1. Select a signed visit and **Prepare OHIP claim**. Check the patient, masked card, birth date, visit date and signed documentation. Correct a missing card or birth date in the chart. An active consent directive blocks file preparation.
2. Enter the payee, referral and facility details as applicable. Add a line for each fee. Choose diagnostic and fee codes yourself. Enter the total in CAD cents for the line, including all units. A fixed rate in your fee book is multiplied by the service count.
3. **Save draft** to resume later. **Review billing details** checks the service date, health number check digit, duplicate billing, required fields, code compatibility, units and totals. Verify every checklist item and the applicable payment rules before marking the claim ready. Every change requires a new review. Only a never-batched draft can be discarded.
4. Select the claims under **OHIP batches**. Verify the billing, group, specialty and ministry office numbers. Check the count and total before generating a test file. Each file holds up to 100 selected claims. The file contains health numbers and dates of birth. Use only an approved secure device, and follow clinic retention rules.

The board uses Toronto service dates and shows up to 500 visits. Narrow the range if the list is partial. Review open files and worksheets across **all** dates separately. A changed chart or fee book can invalidate the earlier review. Reopen and review each affected claim. For an unuploaded file, withdraw the entire file first.

## Review possible missed billing

Select **Potential missed billing** to work through the loaded visits in deadline order. The counts respect the search box. Check for a partial list before interpreting the totals.

- **Unbilled visits** are signed visits through today without a billing decision. Open each visit and choose the appropriate billing path or document why no claim is needed. No dollar amount is assigned.
- **Possible additional services** are matches against explicit clinic rules on local drafts and ready claims before submission. The displayed price, when available, is for one unit. Alternative codes can overlap. Check coverage and the actual services performed before choosing a code.
- **Service shortfalls** compare each accepted service with its latest recorded payment. A larger payment on one service cannot hide a smaller payment on another. The calculation uses local payment reports and fee-for-service partner receipts. Legacy receipts support one service. A rejected line is separate. Verify adjustments and resolve any rejected lines with the appropriate billing service before following up. A payment difference alone does not establish a debt.

In the claim editor, **Find documented services** checks signed documentation and addenda against the fee book effective on the service date. The results show up to 20 exact excerpts. The matcher skips long lines, common negations and indications of past or future service. It can miss relevant documentation or misread context. Inspect the whole note, eligibility, exclusions, time requirements and the applicable Schedule of Benefits. **Add reviewed service** adds one unit to the unsaved draft. Enter the diagnosis manually. Adding a service clears the previous review. Repeat the search to check for related fees. Corrections stay manual.

### Configure review phrases

On a dated fee entry, add an optional `review` object. Keep all review phrases generic and free of patient data. This synthetic example belongs in a period that also contains `X901A`.

```json
{
  "code": "X902A",
  "description": "Synthetic extended visit",
  "unitCents": 1200,
  "review": {
    "phrases": ["Extended visit completed", "Séance prolongée effectuée"],
    "withAny": ["X901A"]
  },
  "requirements": ["Verify the supporting record for this test service"]
}
```

Use 1–10 phrases of 5–100 characters. Matching is case insensitive. Omitting `withAny` allows a standalone service. When supplied, at least one listed base code must appear in the claim or have settled on a previous attempt for this visit. This requirement also applies to manually entered services. The board uses explicit phrases only. The visit assistant can also match a full multi-word fee description when the entry has no review rule. Check rule changes during the normal book replacement review.

### Optional AI review

Local matching requires no model. On a deployment with clinical AI enabled, confirm the patient's permission for this use before selecting **Check matches with AI**. The server verifies the practice, signed chart, fee book, current match list and recorded AI consent. Its normal AI transfer, audit and spend controls apply. The model receives matched excerpts, service descriptions and checklist text. Excerpts can contain identifiable health information. Review the actual excerpts and the approved processor before authorizing disclosure. The model can select a subset by index. It cannot supply new text, codes, prices or diagnoses. The server rechecks the review before returning any selection. Repeat the local search to see all matches again.

## Record an eligibility check

In the claim editor, open **Eligibility for service date**. If a connected clinic has already received a signed eligibility result for the same appointment, the latest result appears here. To record an external check, verify the masked card and service date against the authorized service, select the result, enter the confirmation reference and attest to the check. Use letters, numbers, periods, underscores, slashes or hyphens. Omit patient details. The application records the result locally and never contacts a ministry service from this control.

A format check alone says nothing about coverage. With no result recorded, the existing manual test workflow remains available. An ineligible result, a request to recheck, or a change to the health number, version, date of birth or service day requires a new eligible result before approval. A new check on a ready claim returns it to draft. Generate a fresh preview before marking it ready again. Eligibility does not guarantee payment. Submitted files retain the original review.

## Supply dated fees

**My OHIP fee book** accepts a UTF-8 JSON array up to 8 MB. Each installation is specific to the signed-in clinician and practice. Preview the sources, dates and counts, then approve the replacement explicitly. Include all needed historical periods on every import. Replacing a book invalidates earlier approvals even when the price stayed the same. With no book, verify each code, amount and deadline manually. An installed book must cover the service date and include every fee used.

The following is an artificial test fixture. It has no clinical or tariff authority. Obtain and review the applicable Schedule of Benefits, OHIP bulletins, diagnostic list and program requirements before configuring rates. Keep patient data out of the fee book.

```json
[
  {
    "from": "2028-01-01",
    "through": "2028-12-31",
    "source": "Synthetic example only",
    "initial": {"unit": "days", "value": 30},
    "resubmitDays": 7,
    "codes": [
      {
        "code": "A007A",
        "description": "Synthetic assessment",
        "unitCents": 1000,
        "maxUnits": 2,
        "requires": ["diagnosis", "referral"],
        "excludes": ["K030A"],
        "requirements": ["Verify the documented indication"]
      }
    ],
    "diagnoses": [{"code": "250", "description": "Synthetic diagnosis"}],
    "rejections": {"EX": "Check the synthetic test record"}
  }
]
```

The preview lists changed codes and prices, including additions and removals. Periods match by start date. A change to the start date displays as a removed period and a new one. Verify rules, descriptions, diagnosis lists and other terms against the source, even when prices are unchanged. Use **Fee book history** and **Preview restoration** to compare an earlier version. Approval installs a new copy and keeps every previous version. First account for any generated files by recording the actual upload or withdrawing unuploaded files. Payment entry always uses the reason codes and correction rules in effect for the original attempt.

Dates are inclusive. Periods cannot overlap. Each code and diagnosis must be unique in its period. Omit `unitCents` for variable prices. A nonempty diagnosis list limits accepted diagnoses. Optional requirements include `diagnosis`, `referral`, `facility`, `admission` and `location`. The optional initial deadline is measured in days or calendar months after service. Month ends clamp to the last day of the destination month. The optional correction interval is measured in days after the recorded report date. Always check exceptions with the applicable program.

## Files and responses

- A generated file can be downloaded again before submission. The API reconstructs it from the ordered attempt snapshots, checks the chart and verifies the ledger’s SHA-256. Generating or downloading a file leaves claims in the batched state.
- After an actual external upload, record the confirmation reference for the whole file. If it was never uploaded, record why it was withdrawn and discard any downloaded copies. Withdrawal returns the claims to draft while preserving the original attempt. If delivery is uncertain, check GO Secure before taking either action.
- Enter a report date and reference under **Review OHIP claim**. Record each paid, adjusted or rejected service. A paid line must equal the submitted fee. Adjustments take the full revised payment, including zero. Rejections take zero. Both require a reason code. Each later adjustment replaces the previous amount in totals and keeps the earlier response in history. Use a distinct reference for each revision.
- Mixed results reopen only rejected services. Review the reason, correct the rejected services and repeat the review and batch steps. Settled fees and payments carry forward. If the financial discrepancy needs follow-up rather than rebilling, use **Track recovery** and assign an authorized reviewer.
- **Payment worksheets across all dates** lists submitted files with pending results. Download the clinic CSV for a batch. Reconcile it against the actual advice or error report in a secure workspace. The worksheet contains the internal batch ID, claim and service positions, fee codes and billed cents. The positions start at one, in file order. Patient names, chart IDs and card numbers are omitted. Treat it as sensitive.
- Keep the first five columns unchanged. Fill `outcome` with `paid`, `adjusted` or `rejected`, `paid_cents` with an integer and `reason` with an alphanumeric reason code where required. Omit an entire claim if any service remains uncertain. Keep the header intact and save as comma-separated UTF-8. Enter the shared report date and reference in the app. Preview, compare the patient and amounts line by line, then approve. An incomplete, duplicated, already posted or changed claim prevents the entire posting. This worksheet is specific to the clinic workflow. Never load a ministry file into this control.

## Balances and verification

Totals follow the selected service dates. The preparation balance includes drafts, ready claims and generated files. Awaiting payment ages from the recorded upload. The submitted total counts each service once across corrections. Payments, pending amounts, rejected fees and signed payment differences reconcile to that total. Export totals for a complete range to obtain a numeric CSV without patient identifiers. The service-date totals remain independent of bank reconciliation.

### Review OHIP revenue recovery

Open **End of Day → Visit billing and reconciliation → Review visits → OHIP revenue recovery**. The dashboard covers your local OHIP submissions for active charts at the current Ontario practice across all service dates. It includes closed inquiries. The board's visit date range and 500-row limit do not restrict this view. Partner claims remain in their own workflow.

- Select **Awaiting payment**, **Shortfall** or **Overpayment** to inspect the underlying submissions. Select a row under **Days since upload** to review all balances in that age range. Age starts on the recorded upload date in Toronto. A submission with an underpayment and an overpayment counts once in its age range. The two amounts stay separate.
- **Payments recorded in the last 7 days** covers today and the previous six Toronto calendar days. The first entry for a submission contributes its paid amount once. Each subsequent entry contributes only the increase or decrease from the preceding entry, even when the earlier entry falls outside this week. Check bank deposits before treating a recorded payment as received.
- **Recurring rejections** groups the latest report for each submitted attempt by fee and reason. The top ten pairs with at least two distinct claims in the last 365 report days appear here. A later correction can leave the original rejection visible for review. Opening a pair lists matching submissions, so several attempts can belong to one claim. Rejected lines never create shortfalls.
- **Imported lines for review** opens [unmatched and ambiguous report lines](ohip-reconciliation.md#review-imported-lines). Their amounts are excluded from all dashboard payment figures.
- **Export summary CSV** saves counts, CAD cents and rejection patterns without patient or claim identifiers. A blank maximum age means 90 days or more. Treat the summary as confidential practice information.

### Schedule payment reviews together

In **OHIP revenue recovery → Payment reviews**, select **No follow-up yet**. This list contains submissions without a report or with an accepted-service payment difference and no inquiry history. The oldest uploads appear first. For the same upload date, the largest differences appear first. Closed inquiries stay out of this list.

1. Check the original submission and its report. Use **Days since upload** to set a minimum age. Choose individual rows or **Select this page** for up to 25 submissions. A correction can appear separately from its original file. Changing the age filter or page clears the selection.
2. Set **Next review date** to today or later in Toronto. Choose **Preview reminders** and verify each patient, file position and amount. Awaiting payment, shortfalls and overpayments stay separate.
3. Use **Back** to change a selection or date. Choose **Confirm reminders** to add a planned entry to each inquiry history. If a report, visit or follow-up changed after preview, refresh the dashboard and review the selection again. The action saves all selected reminders together.
4. Open **Upcoming reviews** for future reminders. **Due or changed** includes reviews due today or earlier, plus any tracked submission with a newer report, even after closure. Record sent inquiries and close reviews individually.

These reminders are local to the signed-in clinician at the active Ontario practice. Scheduling does not send a message, submit a claim, change a payment or initiate a bank transaction. The summary CSV includes an attempt count for each review list.

### Follow up on payments across service dates

In **OHIP payment follow-up across all dates**, each row represents a claim at its original position in a submitted file. A corrected service can appear in a later file. The count beside the heading shows due reviews and changes since the last review, even with the section collapsed. The date range at the top of the visit board does not limit this list. The list is restricted to your own files in the current Ontario practice and active charts.

- **Needs attention** includes missing reports, payment differences and open inquiries. **Due or changed** shows scheduled reviews due today or earlier in Toronto and inquiries with a newer report. **All submitted claims** also includes settled and closed entries.
- Set the minimum **Days since upload** or search for a patient, fee code, latest reason code, file name, upload confirmation, report reference or inquiry reference. Totals cover the entire filtered list. Each page contains up to 25 claims.
- **Awaiting payment** counts the billed fees in files without a report for that claim. **Shortfall** and **Overpayment** compare each accepted service with its most recent reported amount. A $10 shortfall and a $10 overpayment both appear even when the claim total balances. Rejected fees are listed separately for correction. A rejected fee on an older file may already have been resubmitted. Never sum the original rejected fees as new receivables.
- Open the row to check the original upload and report history. For a missing report, enter the first result only after receiving it. For a revised report, enter the full revised payment for each affected service and leave the other payments unchanged. Check the change in payment and confirm the report. Use a distinct report reference. The bank matching view receives only the change.
- After a partial rejection, a later payment adjustment can apply to the accepted services on the original file, even after a correction was submitted. Previously rejected lines stay locked. Use the main visit editor to correct them. A change to accepted fees preserves the original correction deadline and any subsequent submission.

Choose **Track a payment inquiry** to schedule a review, record an inquiry made outside the app or close an existing inquiry. Enter a review date for open inquiries and a confirmation reference for an external inquiry. Do not include a health number, bank details or clinical text. These are local reminders. They do not contact the ministry, change financial balances, modify filing deadlines or close a separate recovery case.

Closing an inquiry removes it from the attention list. Financial filters still show any remaining difference. A later report brings the inquiry back for review, including one previously closed. Review the new report before scheduling another check or closing the inquiry again. **Inquiry history** retains earlier entries and the report each one referred to.

### Revise several payments in one file

Open a previously paid claim under **OHIP payment follow-up across all dates** and choose **Revise payments for this file**. The worksheet covers the original file, including paid services on partially rejected claims, even after a correction. It omits pending claims, fully rejected claims and archived charts.

1. Download the revision worksheet. The first column, `payment_version`, ties every service to its most recent report. Keep it and the next four columns intact. The sheet excludes patient names, card numbers, chart IDs and report references. Store it securely.
2. Compare the prefilled outcomes with the new report. Enter full revised amounts in cents. Never alter a rejected service or change a paid service to a rejection. Leave unchanged claims as they are or remove every row for those claims. Keep all lines of each claim you revise.
3. Enter the new report date and reference, then select **Preview**. Only changed claims appear. Check the previous report and both amounts on every line. The approval button shows the net change across the file. For example, a $5 reduction and a $2 increase produce a −$3 adjustment.
4. Approve the changes together. An incomplete claim, a stale payment version or a change after preview prevents the entire posting. If the report changed, download a fresh worksheet and compare it again. Previous reports remain in history. The deposit view receives the difference for each revised claim.

### Match deposits

Open **Bank deposits across all dates**. This view is specific to the signed-in clinician and Ontario practice. It includes manually posted advice and payment worksheets. It has no bank connection.

1. Select the reports on one deposit, up to 100 together. Each row groups currently unmatched entries by report date and reference. Use a consistent report reference across multiple worksheets. Reports posted later can appear separately under the same reference. The oldest 500 unmatched groups are displayed first.
2. Compare the total with the bank statement. Each adjustment contributes the difference from the previous paid amount on that attempt. For example, an initial payment of $40 followed by a revised amount of $35 contributes $40 and −$5. Rejected fees and unchanged payments add no movement.
3. Enter the deposit date, unique statement reference and signed amount in CAD cents. Use a negative amount for a debit. Explain any difference and confirm the match. Keep bank account details, patient data and clinical notes out of references and reasons. Variances remain visible and never change the payment on a claim.
4. To correct a match, open it in **Deposit history**, select **Reverse match**, enter a reason and release the reports. This retains the original entry and makes its reports available again. It does not move funds.

### Check a clinic file offline

From the `server` directory, use `npm run check:ohip -- book schedule.json` to validate the fee book and print the SHA-256 of the normalized schedule. Compare it with the preview or append an independently approved checksum as a second argument. Without a supplied checksum, the comparison result is `null`. The checksum confirms content identity only. Verify the source and effective dates separately.

Use `npm run check:ohip -- batch synthetic.json expected.txt` with authorized synthetic test data and an independent expected file. The JSON must contain `synthetic: true`, one `batch` matching `OhipBatchInput` and a `claims` array of 1–100 HCP `OhipClaimInput` records as defined in `server/src/billing/ohip.ts`. Preserve the exact expected bytes, including spaces and line endings. Keep both inputs outside the repository. The output gives file lengths, SHA-256 values and the first differing byte counted from one. A mismatch exits with status 1 and invalid input exits with status 2. An exact comparison does not establish ministry conformance or activate live submission.

Apply migrations through `0145_ohip_period_reviews.sql` for the filing calendar and month-end tools. See [clinic revenue and chart review](clinic-revenue-review.md) for the workflow and the additional chart migration. Run the schema checks, billing tests, `e2e/ohip-billing.spec.ts` and `e2e/ohip-fees.spec.ts` against an isolated synthetic database. Before any production billing, qualify the file writer and report formats with authorized ministry test materials. Verify pre-submission edits, mixed outcomes, rejections, corrections, advice adjustments, filing deadlines and authorized upload procedures with the clinic billing lead. Do not place real patient files in a test environment.
