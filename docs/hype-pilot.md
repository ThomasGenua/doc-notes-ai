# HYPE Systems pilot proposal

To run a rehearsal inside an Ontario clinic, see [HYPE onboarding](clinic-reviews.md#hype-onboarding).

This is a proposed GPTDoc interface for discussion. HYPE Systems has yet to confirm its protocol, supported operations or sandbox access. The repository includes a local simulation. No practice is enrolled by default.

For a technical meeting, see the [four synthetic cases and offline verifier](hype-sandbox.md). Confirm HYPE's supported interface before exchanging files.

## Run the interactive walkthrough

The root project builds a single HTML file for an offline meeting. It is separate from the public site, clinical application and live billing configuration. Use Node 22, the installed root and server packages, Git and FFmpeg with Flite and libmp3lame. Use a new output file outside a clean checkout. No microphone, credentials, patient data or server are needed to view the result.

```sh
npm run demo:hype -- --output "$HOME/ontario-walkthrough.html"
npm run test:hype -- --file "$HOME/ontario-walkthrough.html"
```

The second command uses Playwright Chromium. Set `E2E_CHROMIUM_PATH` to a local Chromium executable if needed. The build renders the fictional practice transcript with synthetic voices. It runs the four billing exercises through the same local signer and receipt checks as `pilot:hype -- self-test`. A failed check stops the build. The page replays fixed results without carrying signing keys or signed receipts.

1. Open the HTML file in a browser. Play the consultation, select the highlighted quote or use the transcript. Check the duration against the source and correct the deliberate error before signing the sample note.
2. Choose both invented services explicitly. Review the request fields and the clinical material that would stay behind. Approve the test request. Nothing leaves the device.
3. Compare the first report with the incoming revision. In the partial-payment case the cumulative balance goes from CAD 50 to CAD 62. Use **Next case** or the scenario selector to try a linked replacement, a reduction and a replay followed by a conflict. Restart affects only the selected example.
4. Use **Pilot worksheet** for independently observed local comparisons. The sheet starts blank even if every walkthrough is complete. Each arm takes entry and reconciliation seconds, retyped fields, first and current payments in CAD cents and decision count. A safety issue or mismatch hides savings. Preserve actual observations and investigate discrepancies.
5. Export the worksheet before closing or refreshing. The page keeps progress in memory. A clean build exports only the structured `billing-pilot.json` measurements for that commit. Working copies disable export. Score the file using the [paired exercise](#paired-sandbox-exercise). A local exercise stays `LOCAL_REHEARSAL` and exits 1 even if all four pairs match. Use a fresh worksheet for an authorized partner session.

## Print the proposal or test the clinical workflow

From `server/` run `npm run demo:hype`. The script uses invented data, an invalid test card and temporary signing keys. It makes no network requests. The proposed request includes two services worth $62 in total. A signed receipt pays $50 and rejects the second service. A later signed revision records the full $62 for the same request. Replaying either receipt leaves the balance at $62. The same checks used by signed imports refuse a conflicting revision, a different request hash and an inconsistent line total. Storage is simulated in memory.

For a printable one-page meeting proposal, run `npm --prefix server run demo:hype -- --output /tmp/hype-brief.html` from the repository root. Use a new file. The handout contains the synthetic amounts, discussion points and pilot measures. It excludes keys, tokens and request identifiers.

For a clinic walkthrough, use synthetic data in an isolated Ontario test practice. Follow [partner setup](clinic-partners.md) and the [fee review workflow](ohip-workflow.md). Use different visits for local drafts and partner requests. Each visit has one billing path.

1. Use the local assistant to verify a signed excerpt against a dated fee book. Save a draft with only the base service. Open **Potential missed billing** and review the possible additional service.
2. For the second signed visit, choose **Partner claim** and **Fee for service**. Use **Find documented services** to review entries shared by the effective fee book and partner checklist. The same optional AI filter works here. Add reviewed lines individually or enter them manually with **Add service**. Review the total, patient, service date, and each code's checklist. Link the exact supporting passages and approve the request. Clinical text and passages stay out of the claim packet.
3. Open the request and verify the fields before authorizing a download or direct delivery. Import a signed receipt or use **Send or check receipt** with an approved endpoint. Review each line in history. Resolve a mixed outcome against the existing request. A fully rejected claim can be corrected and linked to the prior request.

## Proposed service contract

Set `"claimProtocol": "services-v2"` on the applicable clinic entry only after both sides agree. Use a unique account and an operator-controlled signing key configuration. Keep credentials outside the browser and repository. The option applies to new fee-for-service partner claims. Other payment models, eligibility checks and existing single-service requests keep the original v1 format.

The existing request envelope includes `requestId`, `requestHash` and `packet`. Treat the hash as opaque. Reuse the request ID for retries. The packet uses `protocol: "services-v2"`, `model: "fee"`, the usual visit, clinic, patient and referral fields, an ordered `services` array and `amount` equal to the sum of all lines in CAD cents. Each line holds `code`, `diagnosis`, `units` and `amount` for all units. Limits are 20 distinct service codes, 20 supporting passages per request and a total of 999999 cents. The clinical records remain in GPTDoc. A packet contains personal health information and requires an approved secure channel.

Return a JSON object with a `signed` EdDSA JWT using the configured issuer, audience `gptdoc-visit-v2`, `iat` and `exp`. Include the original request ID and hash, increasing positive revision, reference, stage and cumulative paid cents. Intermediate `received` and `submitted` receipts carry zero paid cents and omit service outcomes. A final receipt carries every line in order. Example outcome fields follow.

```json
{
  "revision": 1,
  "reference": "TEST-1",
  "stage": "adjusted",
  "paidCents": 5000,
  "services": [
    {"position": 1, "code": "X901A", "status": "paid", "paidCents": 5000},
    {"position": 2, "code": "X902A", "status": "rejected", "paidCents": 0, "reason": "Synthetic correction needed"}
  ]
}
```

Paid lines match the requested amount. Adjusted and rejected lines require a reason. Rejected lines have zero payment. Set the overall stage to `paid` for complete payment, `rejected` for complete rejection or `adjusted` otherwise. Complete rejection also needs the overall reason and `rejectedOn` date. Only complete rejection allows a replacement request. Identical revisions are idempotent. A different outcome at the same revision fails.

## Measure the billing workflow

In an Ontario practice, open **End of Day → Visit billing and reconciliation**, select service dates and choose **Review visits → First report and current payments**. The panel covers the current clinician’s signed visits in this practice across the full selected range. Search and queue filters only change the list below it. If the board is partial, narrow the dates before measuring. No summary or outcome export is available from a partial list.

| Measure | Interpretation |
| --- | --- |
| Awaiting first report | A recorded local upload or signed partner submission has no payment decision yet. A prepared request, generated file or receipt acknowledging delivery alone stays outside the cohort. |
| No rejections on first report | Visits with no rejected service divided by visits with a first payment decision. Includes adjustments without rejection. This describes recorded outcomes. It does not prove acceptance by the ministry. |
| Paid as billed on first report | Visits paid as billed on every service divided by visits with a first decision. A payment adjustment stays separate even if the totals balance. |
| Payment change | Current cumulative recorded payment less the first recorded payment on the same visits. Reductions count as negative amounts. Differences may reflect corrections to billing or payment. They do not establish cash collected or revenue attributable to GPTDoc. |

A single rejected service counts as a rejection for that visit. Select **First report with rejections** to review those visits, including ones later corrected. Each local visit keeps its first submitted file and earliest recorded advice. Partner visits keep their first fee-for-service request with a submission or decision and its earliest decision. A revision or linked replacement can change the balance while preserving the original result. Shadow billing, private invoices, excluded or conflicting visits, legacy claims without reviewed local attempts and eligibility checks stay outside this comparison.

**Export monthly outcomes** saves counts and CAD cents by service month for local OHIP and partner claims. The dates identify the requested range, including partial months. Pending reports have no payment values. The file omits people, claim IDs, service codes and free text. Treat small groups as sensitive and follow clinic disclosure rules. The separate fee-code rejection history counts attempts over 365 days using the latest report for each attempt.

### Paired sandbox exercise

From a clean candidate checkout, run the following commands with a new private directory. The second command should initially report eight unperformed observations and exit 1.

```sh
npm --prefix server run pilot:review-packet -- --output /tmp/billing-review
npm --prefix server run pilot:billing-summary -- /tmp/billing-review/billing-pilot.json
```

Use the four scenarios in `review.html` with fresh synthetic visits. Compare the clinic’s usual workflow with the proposed handoff. Alternate which workflow goes first. Use a fresh worksheet for each environment. Set `environment` to `LOCAL_REHEARSAL` or `PARTNER_SANDBOX` according to the actual setting. A partner sandbox requires authorization and independent verification. Never enter names, patient details, reference numbers, notes or credentials in this file.

- For each `usual` and `handoff` observation, set `outcome` to `OBSERVED` only after checking the intended visit and the full payment history. Record whole active `entrySeconds` and `reconciliationSeconds` separately. Exclude unattended waiting. Count fields manually re-entered in `retypedFields`.
- Record `firstPaidCents`, `currentPaidCents` and `decisions`. Count distinct recorded payment outcomes, including complete rejections. Exclude acknowledgements and exact replays.
- Keep numbers null for `NOT_RUN` or `BLOCKED`. If a wrong visit, duplicate claim or accepted invalid receipt occurs, stop and record `WRONG_VISIT`, `DUPLICATE_CLAIM` or `INVALID_RECEIPT_ACCEPTED` with null numbers. Stop on a ledger mismatch too. Preserve actual measured values for that observed mismatch.

Run the summary again. It reports the number of matched pairs and total usual minus handoff measurements across those pairs. Negative values mean the handoff took more time or more re-entry. A safety failure or ledger mismatch suppresses the comparison. Exit 2 indicates invalid input or a different commit. Exit 1 indicates unresolved work or a local rehearsal. Exit 0 means all four pairs were recorded against the expected results in a declared sandbox. The declaration alone gives no deployment, clinical or partner approval.

## Confirm with HYPE before a live pilot

- Confirm the supported transport, credentials, key exchange, field mapping and callback or polling model. Agree on correction and duplicate prevention procedures.
- Verify data residency, consent, access control, disclosure logging, retention, incident handling and ownership of support. Obtain the clinic's written approval and run synthetic conformance tests with the partner.
- Measure first-pass acceptance, time spent on reconciliation, and recovered payments after confirmed receipts. Track software cross-referrals separately from patient claims.
