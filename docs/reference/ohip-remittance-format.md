# OHIP remittance format

**Status: layout pending a real MC EDT sample. Do not ship the fixed-width
reader until one is supplied.**

No real batch edit report or remittance advice exists in this repository. A
search of `server/**/fixtures/**`, `docs/reference/**`, and every file named
`*.ra`, `*.rpt`, `*remit*` or `*batch*edit*` returned nothing on 2026-11-26. The
parser in `server/src/billing/remittance.ts` therefore does **not** claim
conformance to the MC EDT specification, and it does not guess at byte offsets
from memory.

What ships today is the reconciliation machinery around a clearly-labelled
synthetic JSON document. When a real sample arrives, derive the field layout
from it, replace the reader behind `parseRemittance` / `parseBatchEdit`, and
record the byte offsets and one annotated example in this file before removing
the "layout pending" warning.

## The synthetic document

Two fixtures exist:

- `server/src/billing/fixtures/synthetic-remittance.json` — kind `ra`
- `server/src/billing/fixtures/synthetic-batch-edit.json` — kind `batch_edit`

Both carry `"synthetic": true` and a `_label` saying they are not real MC EDT
files. The reader accepts only this header:

```json
{
  "format": "gptdoc.synthetic-remittance.v1",
  "kind": "ra",
  "period": "202609",
  "lines": []
}
```

- `format` must be exactly `gptdoc.synthetic-remittance.v1`. Anything else is
  rejected with `Unrecognised remittance header`; the reader never falls back to
  a different layout.
- `kind` is `ra` or `batch_edit`. `parseRemittance` refuses `batch_edit` and
  `parseBatchEdit` refuses `ra`.
- `period` is `YYYYMM` with a real month (`202613` is refused).
- `lines` (RA) or `errors` (batch edit) is an array. A malformed row becomes a
  warning and is skipped; its health number is never echoed into the warning.

### Remittance advice line

```json
{
  "healthNumber": "9876543217",
  "serviceDate": "2026-09-04",
  "feeCode": "A007A",
  "submittedCents": 3745,
  "paidCents": 3745,
  "adjustmentCents": 0,
  "rejectionCode": "A4",
  "rejectionText": "…"
}
```

- `healthNumber`: exactly 10 digits.
- `serviceDate`: a real calendar date in `YYYY-MM-DD`, validated without the
  local timezone.
- `feeCode`: `A`–`Z`, three digits, `A`–`Z` (the same shape `ohip.ts` writes).
- `submittedCents`, `paidCents`: whole cents at or above zero.
- `adjustmentCents`: whole cents; negative when the ministry reduces payment.
- `rejectionCode`, `rejectionText`: optional.
- `claimId`: optional in the document; it is not used for matching. Matching
  uses the identity the batch writer already embeds.

### Batch edit error

An `errors` entry is the same identity plus a required `rejectionCode` and an
optional `rejectionText`. A batch edit line is stored with `paidCents = 0` and
`adjustmentCents = 0`; `submittedCents` is whatever the report states (default
zero).

`parseBatchEdit` also returns `errors`, keyed by
`healthNumber|serviceDate|feeCode`. That is the only claim identity this module
creates, and it is exactly what `buildBatchFile` writes: the health number in
HEH, the service date and fee code in HET. There is no second identity scheme.

## What a real sample still has to settle

1. The record shapes, lengths, character set and delimiters of the batch edit
   report and RA, and whether they differ from the claims-side HEB/HEH/HET/HEE
   records.
2. Where the ministry's claim reference (if any) appears, and whether it is
   stable enough to match on instead of health number + service date + fee code.
3. How rejection codes and explanatory text are separated, wrapped or
   continued across records.
4. Whether amounts are dollars-and-cents, pennies, or a signed adjustment, and
   whether negative adjustments use a sign column.
5. The header/trailer that identifies the batch, period and provider so an
   import can be tied to a ledger row.

Until each of those is answered from a sample and a test-environment run, the
fixed-width reader must not ship, and the screen must keep saying so.
