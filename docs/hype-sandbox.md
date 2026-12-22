# Ontario billing handoff for technical review

GPTDoc proposes a **synthetic, offline exercise** for HYPE Systems. HYPE has yet to confirm a supported interface or sandbox. The five requests contain invented services, test dates, a dummy account and an invalid health number. Keep all of them out of production and out of ministry submission systems.

## First discussion with HYPE

1. Identify a technical owner and the available non-production route. Can we exchange files, use a test API, or walk through an export together?
2. Confirm how to match a claim and service line to the original visit, how retries are identified, and how corrections and replacements appear. Ask about acknowledgements, remittance timing, reduction reasons and late changes.
3. Agree on a secure channel, sandbox key verification, test window and deletion date. Ask for the applicable specification and a wholly invented sample if the proposed format differs. Keep credentials and signing keys in the systems that manage them.

## Four cases for a joint session

Each two-line request totals CAD 62.00. Compare the first report and current balance for the **same visit**. A revision replaces a balance. Never sum revisions.

| Case | First CAD | Current CAD | Decisions | What to check |
| --- | ---: | ---: | ---: | --- |
| Partial payment | 50.00 | 62.00 | 2 | Keep the original rejection of the second line and apply the correction once. |
| Full rejection | 0.00 | 62.00 | 2 | Link the replacement to its rejected original using `corrects` and `priorReference`. |
| Reduction | 62.00 | 50.00 | 2 | Preserve the first report and display a decrease of 12.00. |
| Retry and conflict | 50.00 | 50.00 | 1 | Ignore the exact replay. Refuse a changed outcome with the same revision. |

## Proposed reply format for the test operator

Use this format only if both parties agree to the exercise. The two files are a batch for testing. Individual GPTDoc imports normally contain one signed receipt.

- `request-set.json` holds five `requests`. Each carries a `requestId`, opaque `requestHash` and `packet`. Each `receipts` entry supplies an expected business payload. Match by request ID and hash. Amounts are cumulative CAD cents and service positions start at 1.
- For each of the eight payloads, create a compact signed JWT including the business fields as supplied. Add `iss` equal to `hype-sandbox`, `aud` equal to `gptdoc-visit-v2`, and numeric `iat` and `exp` in Unix seconds. Use an Ed25519 test key and protected header `{"alg":"EdDSA"}`. Arrange a short validity window that allows verification during the session. Keep the private key with the signer.
- Put one signed token in each matching reference slot in `reply-template.json`. Save as `signed-replies.json`. `TEST-CONFLICT` is intentionally a second signed outcome for revision 1 of `TEST-RETRY`. GPTDoc checks that it is authentic and refuses the change. GPTDoc performs the exact replays locally.
- Return the reply file through the agreed channel. Confirm the test public key separately with the technical owner. Do not include credentials, patient details, production keys or real transactions.

A match establishes that GPTDoc can verify these specific signed examples with the supplied public key. It leaves partner identity, transport, clinic performance, filing authority and production readiness to be confirmed separately.

## GPTDoc operator instructions

From a clean checkout of the candidate commit with server dependencies installed, choose a new private directory outside the repository. The self-test generates temporary keys in memory and makes no network requests. Preparation never contacts HYPE.

```sh
npm --prefix server run --silent pilot:hype -- self-test
npm --prefix server run --silent pilot:hype -- prepare --output "$HOME/hype-exercise"
```

Keep your original `request-set.json` unchanged. Share only copies of the exercise files after confirming the recipient and test plan. Verify returned replies before expiry, on the same commit that generated the requests. Use the public key confirmed through an independent channel in SPKI PEM format.

```sh
npm --prefix server run --silent pilot:hype -- verify \
  --requests "$HOME/hype-exercise/request-set.json" \
  --replies "$HOME/hype-inbox/signed-replies.json" \
  --public-key "$HOME/trusted-keys/sandbox-public.pem"
```

Input limits are 64 KiB for the request set, 256 KiB for the reply file, 24,000 characters per token and 4 KiB for the public key. Exit 1 means the check did not complete successfully. Stop and reconcile any discrepancy with the test operator. Never edit expected outcomes to fit a response. `SIGNED_FIXTURES_MATCHED` leaves clinic validation and live filing disabled. Record clinic observations separately using the [paired exercise](hype-pilot.md#paired-sandbox-exercise).
