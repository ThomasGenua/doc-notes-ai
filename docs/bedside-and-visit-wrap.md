# In-room evidence: clinical release checklist

The starter list is an editorial selection, **not** a claim about the pilot clinic’s demand.
Five fixed questions open official Ontario program material, including the
[Colorectal Cancer Screening Recommendations Summary](https://www.cancercareontario.ca/en/guidelines-advice/cancer-continuum/screening/resources-healthcare-providers/colorectal-cancer-screening-summary).
Program webpages are link-only. No permission to copy a screening algorithm is assumed.

| Candidate question | Primary publication and rights | What the reviewer must distinguish |
|---|---|---|
| Post-operative colonoscopy | [Kennedy et al., 2022](https://www.mdpi.com/1718-7729/29/2/62), CC BY 4.0 | Complete versus incomplete perioperative assessment; colon versus rectal cancer; age, inherited syndromes, and cancer team plan. Not population screening. |
| Who owns follow-up? | [Galica et al., 2022](https://www.mdpi.com/1718-7729/29/2/40), CC BY 4.0 | Shared responsibilities after curative treatment, not a default transfer to the family physician. |
| Mammography trade-offs | [Pillay et al., 2024](https://doi.org/10.1186/s13643-024-02539-8), CC BY 4.0 | Patient preferences, not provincial program criteria, individual benefit estimates or a screening directive. |
| Food allergy panels | [Al Ghamdi et al., 2024](https://doi.org/10.1186/s13223-024-00937-0), CC BY 4.0 | Repeatedly tolerated foods versus symptoms after a particular food. No advice to challenge at home. |
| Family penicillin history | [Jeimy et al., 2020](https://doi.org/10.1186/s13223-020-00494-2), CC BY 4.0 | Family history alone is not an unknown or positive personal history. No chart delabelling or prescription. |

Summaries and patient discussion wording are GPTDoc adaptations, not publisher endorsements.
Only short excerpts of the cited articles’ own text are reproduced, not their tables or graphics.
Check for corrections and newer evidence before each approval. Use `npm run guidance:review`
to list digests, or `npm run guidance:review -- --packet` to print the exact source and
clinician/patient wording together. Then use the [operator procedure](canadian-guidance-review.md).
No release credentials or approvals ship with the product.

For five clinic days ask clinicians to tally only categories: what did they leave the
app to look up, and what did they still have to write after a note? Use the counts to
select the next ten questions and two bundles. Do not collect names, chart text or recordings.

## Finish a visit

After signing, open **Finish this visit → Preview paperwork bundle**. Check the patient
and each proposed document, choose the kinds, and confirm. Optionally remember those
kinds for **your** visits of the same linked appointment type; unlinked notes have their
own bucket. No patient text is stored in preferences. The source is the persisted
signed note, never a transcript or an early AI assessment. If an addendum exists,
clinical sections stay blank until reconciled. Work notes never inherit the diagnosis.
The result opens the existing visit document editor. A retry keeps all existing tabs
of the selected kinds, including manual drafts. Nothing is signed, sent, prescribed
or filed. Apply standalone migration **0114** before using this feature.

## Morning change list

**Today** prepares a first page of up to 40 appointments for the current clinician. Only a count appears until you expand **Morning list: what changed?**. Each row can show the latest reviewed upload, the earliest outstanding test, an unresolved booking request, one outstanding abnormal result, one overdue task and one missing referral report.

A prescription appears when a new record since the previous completed visit has no earlier record with the same medication name, or the dose or frequency text differs from the previous record. Only the latest qualifying prescription is shown. Spelling and formatting changes can matter. Verify actual medication use with the patient. A first visit has no comparison period.

Click an item for a fresh check of its chart source. The app discards the snapshot when closed, hidden or a minute old. Refresh after a schedule change. A missing item establishes nothing about clinical status. These checks use GPTDoc records and create no chart entries.

## Clinical safety inbox

Open **Today → Clinical safety inbox** to review active charts belonging to the signed-in clinician. Restricted and archived charts are omitted. Filters cover outstanding abnormal labs, overdue result follow-up, overdue investigations, overdue referrals, reports awaiting acknowledgement, overdue chart tasks, unreviewed correction links and open decisions with a current evidence assessment marked for reconsideration or uncertainty.

Use **Overdue only** for items with explicit due dates before the clinic day. An abnormal result without a due date remains visible in the full inbox. The date shown for an undated obligation is its source date. The list orders overdue items first and shows 30 rows per page. It makes no clinical urgency assessment.

**Open chart** leaves the source pending. Complete the work at its source, then refresh. Reviewing a linked correction clears just that link. An evidence reminder applies to the specific decision version the clinician assessed. A new version or a closed decision ends that reminder. The inbox clears the snapshot when hidden, closed or a minute old.

## Turn the screen toward the patient

Only a live, independently released question that has its own reviewed patient wording
offers **Show this to my patient**. The first two such candidates cover mammography
trade-offs and food allergy panel testing. The opaque view has no patient identifiers,
no model-generated advice, no recording of a preference and no portal delivery. Both
views are bound to the same source and digest. Editing even one word of the card
invalidates the old release. Offline, expired or withdrawn content disappears behind
a neutral screen until the clinician explicitly returns. The clinical wording stays
in its reviewed English; changing interface language does not translate medical advice.
