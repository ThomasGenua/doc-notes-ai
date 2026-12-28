# Consultation, research and clinic review

Apply migration 0150 with `npm --prefix server run migrate`. No carrier, model or billing destination is turned on by this migration. Use a local synthetic practice when testing.

## During a visit

In **Consultations**, open **Live visit prompts** as speech arrives or after entering a transcript. Choose the specialty if the template did not select it. The panel shows English keywords and the four most recent questions ending with a question mark. Select a match to locate the exact text. An absent keyword is a prompt to check the history. A match can refer to a denied symptom, a past event or someone else.

While a speech preview is available the panel follows that text. The preview stays separate from the completed transcript. On devices without live speech preview, the panel updates when transcript text becomes available. The panel adds no microphone access, transcription, diagnosis or model request. Existing consent and recording controls still apply.

For a Canadian workspace, matching the last 2,000 characters can suggest general questions from the public guidance catalog. Review a question before looking it up. Never put patient identifiers in a research question.

## Comparing studies

In the literature workbench choose **Compare four PubMed searches**. Review the general question, publication year and open-access option, then confirm retrieval. The app runs guideline, systematic review or meta-analysis, randomized trial and unrestricted searches. It interleaves results in rank order and retrieves up to eight distinct records. Totals overlap and a limited retrieval cannot establish a gap in the literature. An unavailable search stops the comparison.

Each search lists the actual query, total and retained articles. Saving the thread keeps this search history. Reopened sources still need citation checks. Synthesis is a separate action using the existing provider and quotation checks. Check the study design, population, outcome and caveats in the source before applying a result.

## Personal layout

In **Documentation preferences** select **Learn layout from signed notes**. The service checks up to 40 recent signed, edited drafts for this physician. Only a matching section structure and language can contribute. Archived charts and active consent directives are excluded. A rule must reproduce the whole edit using only capitalization of headings, line spacing or plan numbering. Changing even one clinical word excludes the example.

The preference store keeps rule identifiers and deduplicated encounter hashes. It does not copy clinical text. Existing audit logs record access to the source notes. Two distinct examples support a suggestion. Review and enable each rule separately. Disable or undo it in the same panel. Signing and prior notes remain unchanged.

## Daily clinic huddle

Open **Review clinic outcomes** on the dashboard. The huddle uses the configured clinic day. It shows chart-linked scheduled, confirmed and completed visits for today, upcoming overlaps, visits awaiting confirmation, completed visits missing a signed note, overdue tasks, and open booking requests whose window ends today or has passed. Declined requests for the current booking revision are excluded. Review overlap flags in the schedule because double booking may be intentional.

Each clinician sees their own counts. The practice owner also sees combined counts from current clinicians who have explicitly opted in for this clinic. The huddle shares no patient identities. Rejoining the clinic requires a new opt-in. Sharing is independent of monthly metrics, financial reporting and coverage. The links open your own workspaces.

## Ontario billing

Open **Visit billing and reconciliation** and review a date range.

* **Before submission** ranks original local drafts or ready claims and prepared partner fee claims by the lower bound of the historical rejection rate. Each eligible service shows its full charge, observed rejection count, sample size, rate and 95% Wilson interval. Local advice may include a recurring reason code. Estimates require at least 10 matching visits in the last 365 days for the signed-in clinician, clinic, channel and fee code. Partner results also require the same billing account. Only the first recorded decision contributes. A repeat code is counted once per visit. The estimates describe past outcomes and cannot establish a particular claim's eligibility or predict its payment. An empty list can mean limited data. No service is added, submitted or booked as revenue.
* **Compare signed visits** checks up to 12 visits per page against local FHIR receipts and the billing ledger. Each check reuses the chart, consent, profile and signed-source checks for filing. The comparison includes identity, visit day, signed text, addenda and destination. Resolve an uncertain write before attempting another filing. Open the visit to review the note or the claim. This check performs no remote read or write. Refresh after a new payment or correction. Narrow a truncated date range before treating it as a complete cohort.

HYPE Systems is a proposed billing partner. The local demonstration and signed receipt fixtures exercise the proposed protocol. A production connection requires confirmed vendor specifications, credentials, qualified clinical and billing destinations and clinic approval. See [the pilot proposal](hype-pilot.md) and [clinical exchange](clinical-exchange.md).
