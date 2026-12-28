# Ontario 90-day billing audit

A clinic can review an export before connecting a billing partner. The audit compares the latest recorded outcomes, flags services to check and keeps program payments and deposits separate. A flagged amount is a question for review. Only subsequent payment records can establish recovery.

## Try it with synthetic records

1. Open **End of Day → Visit billing and reconciliation → Review visits** for an Ontario practice. Expand **90-day billing audit**. You can also open the standalone HTML file on a clinic-controlled computer.
2. Choose **Try synthetic data**. The six fictitious visits show CAD 75 paid, CAD 24 rejected, CAD 5 underpaid and CAD 40 awaiting payment. One visit is unbilled. The separate program and deposit checks show a CAD 2 and a CAD 1 difference respectively. Keep each amount separate.
3. Look at `V-0001` in the sample CSV. It was rejected and later paid. The superseded rejection contributes no outstanding balance. Expand `V-0002/1` to inspect a shortfall. Verify the original record before drafting a payment inquiry.
4. Filter by reason and mark items **Reviewed**. **Export summary CSV** writes numeric counts, cents, dates and check indicators. **Clear** removes the selected files and review state. Changing inputs, rerunning or closing the panel discards the current review. A downloaded file remains on disk.

To build and check the standalone copy from the repository root, use a new output path each time.

```sh
npm run audit:billing -- --output /tmp/gptdoc-ontario.html
npm run test:billing-audit -- --file /tmp/gptdoc-ontario.html
```

The test uses Chromium. The standalone file contains its own script and styles. Its content security policy blocks remote connections, external resources and form submission. No account is required. The in-app audit runs in memory within the authenticated workspace. Both variants use the same calculations. No claim is created or filed. Only the signed-in app can save a case. Clearing local files leaves previously saved cases intact.

## Prepare clinic files

Work on an approved device. Obtain permission and use coded identifiers assigned for this review. Keep the lookup table in the clinic. Even with codes, service dates and patterns may identify patients. Treat inputs, reports and downloads as confidential. Keep names, card numbers, birth dates, contact information and clinical text out of these files. The importer checks the mapped service fields and rejects ten consecutive digits in a canonical CSV row. It cannot verify de-identification.

**Files and examples** supplies the exact headers and sample rows. Use UTF-8, comma-separated fields without quotes or embedded commas, valid calendar dates in `YYYY-MM-DD` and nonnegative integer CAD cents. The limit is 8 MiB per file and 50,000 data rows per CSV. The whole run stops on a validation error. Check the file name and row shown.

### Map an existing service export

Expand **Map a clinic export** and select a UTF-8 file with a single header row. It can use commas, semicolons or tabs, quoted fields, escaped double quotes and CRLF or LF endings. The mapper supports up to 128 columns and two million cells overall. Use the exact templates for deposits, roster and fee rules.

Confirm the proposed columns or select each one manually. Each column can supply only one field. The three optional columns are minutes, reason and remittance. Individual outcomes can still require a reason. Unmapped cells stay out of the audit. Keep the source coded even when ignoring a column.

Select the date order and the units for both amounts. Enter dollar amounts with a decimal point and up to two decimal places, for example `35.75`. Use integer cents for `3575`. The mapper accepts `denied`, `pending`, `partial` and `voided` as aliases for `rejected`, `submitted`, `adjusted` and `void`. **Use mapped services** validates the converted file. Set **Through** and select **Run local audit**. Fix errors in the original export. The reported number counts logical records with the header as record 1.

### Service history

```csv
visit,member,date,model,line,revision,code,units,minutes,billed_cents,outcome,paid_cents,reason,remit
```

- Supply every visit in the cohort, including visits with no billing record. A claims-only export cannot reveal visits missing from it.
- Use stable `V-` visit, `M-` member and `R-` remittance codes with 4–16 uppercase hexadecimal characters after the prefix. Use a single member, service date and model (`FFS`, `FHO` or `FHN`) per visit.
- Number each service line from 1. Keep its number through corrections. Use an increasing positive revision and report the full revised amounts. Only the largest revision per visit and line counts. Exact duplicates are counted once. Conflicting versions stop the import. A latest `void` retires its line.
- Use a single `unbilled` row for a visit with no active lines. Leave its code, reason and remittance empty and enter zero units, charges and payments.
- Use `submitted` for pending services and `rejected` for rejected services. Both carry zero payment. Use `paid` for full payment and `adjusted` for a revised amount, including zero. Supply the report reason for rejections and adjustments. A reason has up to 12 uppercase letters or digits. Only paid and adjusted lines can carry a remittance code.
- `shadow` is available for FHO and FHN with zero charges and payments. For coded lines use a fee code of the form `X100A`, 1–99 units and optional documented minutes. Use totals for the entire line.
- **Through** includes that day and the preceding 89 calendar days. For frequency checks, set **Earlier history from** to the first day of complete records, up to 364 days before the audit starts. Include that history in the same file. Earlier lines inform frequency alone. The date range selects service dates. The latest supplied revision governs even when it was reported later.

### Deposits and roster

```csv
remit,amount_cents
```

Supply one net deposit per remittance covering exactly the audited service cohort. Split mixed deposits in the source ledger first. Each comparison uses the sum of current payments for one key. Missing keys, unmatched entries and differences need manual reconciliation. Previously paid amounts from earlier revisions are excluded.

```csv
member,model,enrolled,through,month,program,expected_cents,paid_cents
```

Use one statement line per member, calendar month (`YYYY-MM`) and program (`capitation`, `incentive`, `premium` or `shadow`). Enter the FHO or FHN model and inclusive enrolment dates. Leave `through` empty for a continuing enrolment. Use a consistent enrolment period within each member-month. Include every calendar month touching the audit, even at a partial boundary. Totals use whole monthly amounts supplied by the clinic. The audit flags inconsistent service dates, missing roster evidence and program differences. It does not derive contractual entitlement or prorate monthly amounts.

### Fee rules

Only use clinic-approved terms for the applicable service dates. The example uses fictional codes. Supply a JSON array of nonoverlapping windows with `from`, `through`, `source` and `codes`. Each code may specify `unitCents`, `maxUnits`, `minutesPerUnit`, `requiresAny`, `excludes` and `frequency` with `days` and `maxUnits`. A frequency window includes the service date and up to 364 previous days.

The audit also accepts documentation requirements, descriptions, rejection guidance and `review.withAny` from a clinic fee book. An explicit `requiresAny` takes precedence. Companion codes must exist in that window. Apply audit-specific extensions to a separate copy. Keep the live schedule in its approved format.

Same-day comparisons use the member and calendar date across visits. Frequency counts units from current coded lines, including submitted, rejected and shadow services. Check each flag against the contract, paid history and original documentation. Missing coverage is flagged. Neither a clear row nor a supplied schedule establishes eligibility. The tool never fills fee or diagnosis codes. Use the authorized system for review deadlines, appeals, corrections and filing.

## Check a later payment

Run the audit with the original service file, then open **Compare remittances** and load the later service file. Either file can use the mapper. The built-in synthetic preview is isolated from this workflow. To rehearse the comparison, download the sample service file and import it as the baseline.

- The comparison starts with rejected and short-paid service lines. It uses the newest revision for each visit and line. The member, service date, payment model, fee code, units and billed amount must match.
- Paid and adjusted revisions need a remittance code. Rejected and void revisions can reduce the previously reported payment to zero. Missing lines, older revisions, pending submissions and mismatches supply no payment evidence.
- The change is the new payment less the previous payment, with each capped at the charge. A change can be negative. Compare the remittance and bank records before treating any figure as cash received.

### Save a case in the Ontario workspace

**Audit follow-up → Save coded case** sends the selected line’s visit, member and remittance codes, date, billing model, service code, units, revision, outcome, amounts, assignee and due date. The file, unmapped columns, draft text, reason and minutes stay local. Treat stored codes as confidential. The same clinician can open a given visit and line only once per practice. Use a stable coding system across exports.

1. Assign the case to yourself or authorized billing staff. The staff reception screen shows only assigned open cases with their visit code, line and due date. Acknowledgement does not close the case.
2. Choose **Refresh cases** to return to a saved queue without the original file. Load a newer export inside **Audit follow-up**. Expand the matching case, check the source and select **Verify and save this revision**. A full payment closes the case. A later downward revision can reopen it. Refresh on a stale update.
3. **Additional payments** sums positive changes above each opening payment, capped at the charge. Closing a case manually creates no payment. A reversed payment reduces this total. No action resubmits a claim.

### Compare clinicians

Under **Today → Coverage and clinic outcomes → Review clinic outcomes**, choose **Billing by service month** and **Review billing**. These named monthly totals have a separate sharing choice from activity and workload. Each clinician sees their own numbers. Only current clinic owners can also see staff who opt in to sharing all service months. Uncheck the box to stop sharing. A new membership requires fresh consent.

The report uses service dates and the current claim state. It counts drafts, recognizes linked partner replacements, excludes shadow submissions and excludes overlapping claims for the same note. Balance sums positive shortfalls per claim. It does not offset an unpaid claim against an overpayment elsewhere. The last two columns cover imported cases independently. A case can refer to a claim already counted. Never add the two sets of payments together.

Deploy API migration `0149_audit_follow_through.sql` before enabling signed-in case tracking and the monthly report.

## Compare participating clinics

Use **Compare clinics** only after permission and agreement on a single unique code per clinic, such as `B-ABCDEF`. Each participant imports its own data and exports **Download rates only**. The JSON file carries that code, dates and rounded percentages. Exchange only approved rate files using the clinic’s secure process. The ordinary summary CSV contains financial totals and is unsuitable for this comparison.

- Rejection rate divides rejected lines by decided lines. Unbilled rate divides unbilled visits by all visits.
- A rate requires at least 30 observations and at least five observations on either side of its split. Suppressed rates are absent from the median.
- Select 5–100 other files for the same dates. Duplicate codes, your own code, malformed fields and date mismatches stop the comparison. At least five reported rates are needed per median. Each clinic has equal weight.
- Codes and reported rates are self-declared. Confirm distinct participants and comparable service mix before drawing conclusions. Small-cell suppression can affect which clinics enter each median. The result cannot establish quality, causation or expected revenue.

For a proposed partner demonstration, use only the synthetic example and the [HYPE pilot guide](hype-pilot.md). The demo has no live HYPE, ministry or bank connection.
