# HYPE Systems pilot proposal

This is a proposed GPTDoc interface for discussion. HYPE Systems has yet to confirm its protocol, supported operations or sandbox access. The repository includes a local simulation. No practice is enrolled by default.

## Demonstrate the handoff

From `server/` run `npm run demo:hype`. The script uses invented data, an invalid test card and temporary signing keys. It makes no network requests. The proposed request includes two services worth $62 in total. A signed receipt pays $50 and rejects the second service. A later signed revision records the full $62 for the same request. The demo also verifies that a receipt for a different request hash fails.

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

## Confirm with HYPE before a live pilot

- Confirm the supported transport, credentials, key exchange, field mapping and callback or polling model. Agree on correction and duplicate prevention procedures.
- Verify data residency, consent, access control, disclosure logging, retention, incident handling and ownership of support. Obtain the clinic's written approval and run synthetic conformance tests with the partner.
- Measure first-pass acceptance, time spent on reconciliation, and recovered payments after confirmed receipts. Track software cross-referrals separately from patient claims.
