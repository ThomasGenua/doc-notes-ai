# OHIP reconciliation

The separate [Ontario visit billing workflow](ohip-workflow.md) in End of Day records manually verified outcomes and clinic worksheets. This page describes the legacy full-surface screen and its synthetic report importer.

The OHIP loop now has both halves in code: claims go out as a deterministic v03
MC EDT batch file, and the ministry's answer is imported back into a
reconciliation the billing screen can read.

## What the loop covers

1. **Send.** `server/src/billing/ohip.ts` validates claims and builds the v03
   file; `server/src/billing/routes.ts` writes the batch ledger row and pins its
   SHA-256. Generation is still never treated as submission; the clinician
   attests the upload through GO Secure.
2. **Receive.** `POST /billing/ohip/remittances` accepts the raw report text,
   caps it at 2 MB, hashes it, and stores one `ohip_remittances` row plus its
   `ohip_remittance_lines`. An unrecognised header is refused rather than
   guessed at.
3. **Idempotence.** The file hash is unique per physician, so importing the same
   bytes twice is a no-op: the original row and counts are returned and no line
   is added.
4. **Match.** A line is matched against `ohip_claims` by the identity the batch
   writer already embeds — health number, service date and fee code. Exactly one
   candidate is `matched`; none is `unmatched`; more than one is `ambiguous`.
   Ambiguous lines keep `claim_id` null and are surfaced, never silently
   assigned.
5. **Read.** `GET /billing/ohip/reconciliation?period=YYYYMM` returns paid,
   rejected and adjusted totals, per-line detail, unmatched and ambiguous
   lines, top rejection codes with counts, and `signedUnbilled` — signed notes
   in the period with no `ohip_claims` row at all. A note with no patient is
   excluded: it cannot become a claim and the existing claim path cannot open
   for it.
6. **Screen.** The Remittance panel in `OhipClaimsView` imports a report, shows
   the period totals, unmatched count, rejection codes and signed-unbilled
   count, and links back to the existing signed-visits claim path. No new
   screen.

Reconciliation is additive. No endpoint rewrites `ohip_claims` amounts or
status; a line is evidence that arrived, and paying or rejecting a claim remains
an explicit action on the claim (or an eventual, separately reviewed
reconciliation step).

## Review imported lines

Under **End of Day → Visit billing and reconciliation → Review visits → OHIP revenue recovery**, choose **Unmatched** or **Ambiguous**. This queue covers new reports imported by the signed-in clinician while the current Ontario practice was active. Reports imported before practice tracking or without an eligible Ontario practice remain in the clinician's period reconciliation. Uploading an identical file again keeps its original scope.

Use the report period, import time, service date, fee, amounts and original one-based line number to check the source. Skipped entries keep their places in that numbering. The queue omits health numbers, filenames and free-text explanations. A batch edit report carries no payment.

1. Choose **Start review** and **Save review** to record work in progress.
2. After verifying the line outside the application, choose **Mark reviewed externally** and confirm. If several claims remain plausible, keep the line under review.
3. Find completed lines under **Reviewed externally**. Use **Reopen** and **Save review** to return a line to its original queue.

Each step adds a dated review event. Concurrent stale changes require a refresh. The original match status and reconciliation counts stay intact. Reviewing a line never assigns a claim, posts a payment or transmits a correction. The current import path accepts the documented synthetic format only.

## What still needs a real sample

The importer reads a labelled synthetic JSON document, not a fixed-width MC EDT
report. No real batch edit report or remittance advice was found in this
repository. `docs/reference/ohip-remittance-format.md` records the exact search,
the synthetic schema, the matching identity, and the five questions a real
sample must answer — record shapes, the ministry's claim reference, rejection-code
framing, amount encoding, and the header/trailer that ties a file to a batch.

Until that sample and an MC EDT test-environment run exist:

- `parseRemittance` / `parseBatchEdit` must not be described as conformant to
  the MC EDT specification.
- Do not replace the synthetic header check with a best-effort fixed-width
  reader.
- Do not import a real patient's remittance into a development or test
  database.
- `ohip-claims` stays `unreviewed` in `src/lib/viewReadiness.ts`: the screen has
  no end-to-end spec against a real ministry file, which is the repository's
  evidence bar.

## What remains unverified

- The v03 claims file has not been conformance-tested against MC EDT; that
  warning predates this work and is unchanged.
- How the ministry actually names or numbers a claim on its answer, and whether
  the identity used here is unique across a period in real files.
- Whether an RA line can cover several service items at once, and how a partial
  payment is represented.
- Whether rejection codes arrive in a fixed column, a code table, or free text.
- Period boundaries and timezone: the reconciliation groups by the synthetic
  document's `period`, not by a ministry header.

## Guardrails kept

- No claim is submitted to MC EDT by this code.
- Health numbers are never logged. Parse warnings name only the line number.
- The batch file bytes are unchanged; `ohip.test.ts` still pins the header
  offsets and the deterministic output.
- The import runs under the same subscription/record access rule as the rest of
  the chart (`middleware.requireRecordAccess`, built on `billing/access.ts`),
  and the row-level policies scope every row to `auth.uid()`.
