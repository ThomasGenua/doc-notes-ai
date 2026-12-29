# Drug–drug interactions

Status: **provider seam implemented; licence and clinical-use review outstanding.**
The licensed path is not enabled by this document, and no interaction data is
bundled, scraped or approximated.

## What exists

| Piece | Where | Behaviour |
| --- | --- | --- |
| Provider seam | `server/src/terminology/drug-interactions.ts` | Normalizes a drug set, calls a contracted source when configured, maps severity, caches for 7 days. |
| Route | `POST /terminology/interactions` | Authenticated, per-clinician limited, 2–10 drugs, rejects any field outside `name`, `din`, `ingredient`. |
| Local duplicate check | `src/lib/duplicateIngredients.ts` | Lowercases and splits combination products on `+` / `/`; flags a shared ingredient and a repeated DIN. No licence, always on. |
| UI | `src/components/medical/DrugInteractionView.tsx` → `MedicationListInteractionPanel` | Keeps the Health Canada product directory; adds a typed medication-list check. |

The list is typed by the clinician. It is not read from a chart, an encounter or a
patient record.

## Data boundary — what leaves the server

Only normalized drug identifiers. The exact outbound body is:

```json
{
  "drugs": [
    { "name": "warfarin", "din": "02242837" },
    { "name": "amiodarone", "ingredient": "amiodarone hydrochloride" }
  ]
}
```

`din` and `ingredient` are omitted when absent. The request has:

```text
POST <DRUGBANK_INTERACTIONS_URL>
Authorization: Bearer <DRUGBANK_API_KEY>
Content-Type: application/json
Accept: application/json
```

Nothing else is added: no patient id, name, date of birth, health-card number,
note, indication, free text, visit date or tenant id. The route rejects a body
field outside the three allowed keys with `400` rather than silently dropping it,
so the boundary is visible to callers and covered by tests.

Two residual facts an operator must not forget:

- Drug names, DINs and pairs can still be sensitive in context, even though they
  are not patient identifiers. The vendor's request-logging, retention and
  subprocessor terms are part of the licence review.
- The cache key is a SHA-256 digest of the **sorted** drug set. The in-process
  cache never uses a drug name as a key. The cache itself is process memory only;
  it is lost on restart and is not shared between instances.

`DRUGBANK_INTERACTIONS_URL` is deliberately operator-supplied. The exact vendor
path and response schema must come from the signed DrugBank documentation; this
repository does not guess an endpoint. If the key is set but the URL is not, the
seam reports `unconfigured` and makes no request.

## Unconfigured, unavailable and empty are different

| Result | Server shape | UI copy |
| --- | --- | --- |
| No key / no endpoint | `source: "unconfigured"`, `pairs: []`, one warning | **“No interaction data available — source not licensed”** |
| Licensed, no records for this set | `source: "licensed"`, `pairs: []`, no warnings | “No interaction records returned for this set in … This does not establish that the combination is safe.” |
| Timeout, 5xx, unreadable payload | `source: "licensed"`, `pairs: []`, warning | The warning is shown; the empty licensed copy is suppressed. |
| Licensed pairs | `pairs` sorted by severity in the UI | `contraindicated` and `major` are styled distinctly. |

There is no “no interactions found” state. Absence of data is never presented as
safety. A timeout gets one retry and a 10-second limit per attempt; a 4xx is not
retried.

## Configuration

```text
DRUGBANK_API_KEY=            # server-side only; never sent to the browser
DRUGBANK_INTERACTIONS_URL=   # full URL from the signed vendor documentation
```

Both are optional. Empty counts as unset. There is no default interaction URL,
because a guessed endpoint is not a contract.

## Tests

```powershell
cd server
npx.cmd tsx --test src/terminology/drug-interactions.test.ts src/terminology/interaction-route.test.ts
cd ..
npx.cmd vitest run src/lib/duplicateIngredients.test.ts src/components/medical/MedicationListInteractionPanel.test.tsx
```

The server tests stub `globalThis.fetch`: they assert the outbound body has only
`name`/`din`/`ingredient`, that an unconfigured source makes zero outbound
requests, that a timeout becomes a warning, and that the route rejects a
`patientName` field and more than ten drugs with `400`.

## Licence prerequisites

Before enabling the licensed branch in a clinical deployment, all of the
following need to be settled:

1. **Clinical-use rights** for a commercial clinical product — not an academic
   download and not a developer/API key alone.
2. **Rights to display, cache, derive text from and update** the interaction data,
   plus attribution wording and audit-retention requirements.
3. **Data-boundary review** of the exact outbound payload above, the vendor's
   request logging, retention, residency and subprocessors.
4. **Contracted endpoint and response schema** entered as
   `DRUGBANK_INTERACTIONS_URL`, with a test pair set reviewed by a clinician.
5. **Intended-use / regulatory decision**, including whether Health Canada
   software-as-a-medical-device requirements apply.
6. **An owner** for data updates, outage handling and safety reports.

The endpoint is unset in every environment today. A deployment with no
`DRUGBANK_API_KEY` behaves exactly as it did before this seam: the product
directory still works and the list check says the source is not licensed.

## Intended-use caveat

This is **not a prescribing mandate**. The panel reports what a licensed source
returns plus duplicate ingredients and DINs in the list the clinician typed. It
does not recommend a drug, a dose, a substitution or a monitoring plan, and it
does not replace a pharmacist, product monograph, or clinical judgement. A
negative or empty result is not evidence that a combination is safe. The local
duplicate check is a list-hygiene aid, not an interaction database: it matches
normalized ingredient strings and does not resolve brand-to-generic equivalence.

## Local Canadian product reference

The DIN lookup can show licensed contraindications and renal guidance alongside the Ontario formulary lookup. The interaction checker continues to require its own licensed source. No reference products or dosing cutoffs ship with GPTDoc.

Use a publisher-approved dataset for one practice. Mount the UTF-8 JSON at `CLINIC_DRUG_RULES_FILE`, a detached binary Ed25519 signature over the exact file bytes at the same path with `.sig` appended, and a separately pinned publisher public key in PEM format at `CLINIC_DRUG_RULES_PUBLIC_KEY_FILE`. Use protected read-only paths in the API environment. Keep private signing keys out of the deployment. Confirm licensing rights, safe display and clinical review with the publisher and clinic before activation.

This example illustrates the format with a fictional product and no dosing instructions.

```json
{
  "country": "CA",
  "practiceId": "22222222-2222-4222-8222-222222222222",
  "publisher": "Synthetic test source",
  "edition": "fixture-1",
  "license": "test-only",
  "effective": "2026-01-01",
  "expires": "2026-01-31",
  "products": [
    {
      "din": "00000001",
      "name": "Synthetic product",
      "source": "https://example.invalid/fixture",
      "contraindications": ["Synthetic text for testing only"],
      "renal": [{"metric": "CrCl", "lower": 0, "upper": null, "text": "Fixture only"}]
    }
  ]
}
```

The practice, signature, licence window and unique eight-digit DIN must match. Renal bands are lower-inclusive and upper-exclusive. A null upper bound is open-ended. Bands for a given measure cannot overlap. Creatinine clearance uses mL/min and eGFR uses mL/min/1.73 m². The clinician chooses a measure and enters its value locally. Switching measures clears that value. Gaps are flagged, and there is no conversion or prescribing action.

Only the DIN is posted to the local API. Unavailable data, a lookup failure or an expired reference requires independent review of the current product monograph.
