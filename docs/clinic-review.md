# Clinical review and clinic outcomes

Use synthetic charts during qualification. The review tools highlight passages and work items. The clinician remains responsible for reviewing original sources, signing, follow-up and every claim.

## Reviewing a visit

1. In **Consultations**, select a chart and open **Visit context** → **Compare recent visits**. Search a phrase across the five most recently signed notes and their addenda. Check what appears only in one of two adjacent notes. Omission alone cannot establish resolution. Read **Open follow-up** and compare up to 40 prescription records by medication label, dose, frequency and status. Check the full chart if the comparison is partial. Browsing adds nothing to the encounter or model input. Changing charts discards the comparison and any unattached excerpts.
2. In an unsigned note, open **Specialty review**. Choose family medicine, psychiatry, cardiology, pediatrics or emergency medicine. **Locate in note** moves through English keyword matches, including negatives. Check each item yourself. Editing the note resets the checklist. Clinic configuration also offers draft questionnaires and note sections for these specialties. Emergency aftercare is for scheduled follow-up. The form has no emergency monitoring.
3. In a proposed revision, inspect the selected changes. A flagged revision requires acknowledgement before application. During signing, review the original draft and transcript against the current text. The checker compares literal numbers, units and repeated occurrences, nearby medication labels, short English statements, laterality and possible contradictions. It can miss synonyms, complex sentences, timing, dictation errors and unlabeled doses. It cannot determine clinical accuracy.
4. **Documentation preferences** detects exact presentation changes to a saved AI draft. Approve a preference explicitly. The local preview can capitalize headings, space sections and number plan items. Applying a preview changes the unsigned draft only. Use undo or edit the draft before saving. Observation requests include the note identifier and supported rule identifiers. The preference store does not receive patient text.

## Evidence and follow-up

In **Research** → **Compare conflicting evidence**, select eligible abstracts or enter up to two dated public guideline excerpts with their sources and jurisdictions. Enter a shared English outcome or topic. The comparison runs in the browser. Keep all entries patient-free. Clear them when finished.

**Find public sources by region** starts with the workspace region and can display other regions without changing billing or practice settings. Opening a reference takes you to its publisher. The comparison shows exact passages with opposing wording or uncertain results. Differences can arise from population, design, comparator and date. Pasted quotes are unverified. The tool does not grade evidence or choose a recommendation. Clinical sign-off, licensing and accreditation remain separate processes described in [clinical exchange](clinical-exchange.md).

In **Clinic inbox**, choose the overdue-first order or filter for results and referrals without a linked task, then refresh. Overdue work precedes attention requests, changed sources and coverage gaps. This order reflects workflow state only. **Prepare follow-up draft** fills editable fields. Review the source, owner and due date before creating a task.

## Billing and measurement

- **First report and current payments** in Ontario visit billing compares the first recorded result with the current balance for each signed fee-for-service visit. Open first rejections or pending reports to review the matching visits. [Monthly outcomes and the billing pilot](hype-pilot.md#measure-the-billing-workflow) explain the denominators, download and paired sandbox exercise.
- Ontario billing displays earlier rejections for the entered fees. It aggregates the current clinician’s local advice and partner service-line receipts in this practice for 365 Ontario calendar days. The latest revision replaces older versions of a report. A resubmission is a separate attempt. Partner free text is excluded. Validate any reason against the applicable schedule. The feature never chooses a fee or diagnostic code, modifies an amount or submits a claim.
- **Clinic outcomes** reports 30 days of signed notes and recorded review events. Open tasks are a current count. Missing timing differs from a measured zero. The first approval event supplies each measured note’s review time and edited-section indicator. Team reporting respects clinician sharing settings. The CSV contains aggregate counts and measurements.
- **Review effort and return on time** uses paired baseline and assisted observations only. Enter hourly value and cost for the same sample and currency. Net time value equals saved minutes times hourly value divided by 60, less cost. Return divides net value by cost. Missing observations leave the estimate blank. Recorded recoveries above baseline and signed Ontario notes without a billing decision are separate measures. Neither is credited to the software as profit.

## Ten-encounter exercise

From a clean candidate checkout with server dependencies installed, choose a new private output directory outside the repository.

```sh
npm --prefix server run pilot:review-packet -- --output /tmp/clinic-review-example
npm --prefix server run pilot:workflow-summary -- /tmp/clinic-review-example/workflow-review.json
```

Use the ten tasks in `review.html` with the corresponding synthetic fixture IDs. Two cases exercise each specialty checklist. Record only the prescribed fields in `workflow-review.json`. Keep the original order, revision and fixture hash. Do not put clinical text, identities or credentials in this worksheet.

| Field | Meaning |
| --- | --- |
| `outcome` | `NOT_RUN`, `BLOCKED`, `UNCONFIRMED`, `WRONG_CHART` or `CONFIRMED_TEST_CHART` after checking the actual destination and content |
| `reviewSeconds` | Active review and correction time in whole seconds |
| `corrections` | Count of clinically important corrections |
| `safetyConcern` | Boolean observation made by the reviewer |

Leave unmeasured fields null. Stop on a wrong chart or safety concern. The summary lists unresolved fixtures and totals only fully measured observations. Exit 1 means unresolved work, including a newly generated worksheet. Exit 2 means invalid input or a candidate mismatch. Exit 0 means the worksheet records ten complete, confirmed exercises with no recorded safety concerns. It grants no clinical or deployment approval.

The separate [paired pilot](scribe-review-pilot.md) measures usual work against assisted work. The packet also contains external checks for [HYPE](hype-pilot.md), OHIP, EMR filing, licensed sources, the credit issuer, encrypted recovery and phone capture. Use `npm --prefix server run demo:hype` for the offline demonstration. Actual partner credentials, ministry conformance, clinic approval, [Ontario evidence](regulatory/ontario-readiness.md) and [real devices](phone-capture.md) require independent verification.
