# Missing-feature roadmap

Reviewed against the repository and public vendor documentation on 2026-11-01.
This is a planning document, not a release announcement or compliance assessment.
No integrations, billing submission or clinical decision-support features are enabled
by this document.

Estimates below are engineering person-weeks including automated testing and a
small supervised pilot. They exclude procurement, vendor onboarding, independent
clinical/regulatory review and waiting for clinic decisions. One engineer cannot
deliver all workstreams at once. Re-estimate after a clinic and vendor are selected.

## Recommended sequence

| Order | Deliverable | Engineering estimate | Gate |
| --- | --- | --- | --- |
| 0 | Deploy and verify this audit | 1–2 days plus deployment investigation | Resolve the live alerts 500, verify WebSocket 101, storage/provider geography and refresh behaviour |
| 1 | Research workflow hardening, not another search hub | 2–4 weeks | Source/licensing review and clinician acceptance criteria |
| 2 | Complete French UI and patient-facing review | 4–8 weeks | French-Canadian clinical translator and representative clinic reviewers |
| 3 | OHIP tracking only, then remittance import | 4–6 weeks | Approved billing workflow, current specifications and clinic authorization |
| 4 | One vendor's live EMR read/filing pilot | 8–16 weeks for the first vendor; 4–8 per additional vendor | Clinic selection, approved API/sandbox, contract and supported write scope |
| 5 | Licensed drug-interaction support — provider seam implemented; licence and clinical-use review outstanding | 4–8 weeks after licence/API access | Clinical-use rights, data-boundary review and intended-use/regulatory decision |

Start vendor and drug-data procurement discussions in parallel, without sending
patient data or promising dates. If the first clinic needs a different order,
prioritize its observed daily workflow rather than adding every capability at once.
Use synthetic fixtures until the clinic explicitly authorizes a pilot.

## 1. Two-drug interaction checker

**Current state:** `DrugInteractionView` is a Health Canada drug-product directory.
It can find products and display ingredients, routes and market status; the product
directory itself does not establish whether two medicines interact. Do not
reinterpret an empty product search as evidence of safety.

**Provider seam implemented (2026-11-26):** `server/src/terminology/drug-interactions.ts`
and `POST /terminology/interactions` now define the licensed boundary and send only
normalized names, DINs and ingredients. With no licence the source reports
`unconfigured` and returns no pairs; it never approximates an interaction. A
licence-free duplicate-ingredient and duplicate-DIN check is always on, because it
reads only the list the clinician entered. The DrugBank endpoint must come from the
signed contract (`DRUGBANK_INTERACTIONS_URL`), and the clinical/regulatory gates below
remain open. See [drug-interactions.md](drug-interactions.md).

**Scope:** two selected, normalized drug products/ingredients; explicit resolution
of combination products; duplicate-ingredient checks; interaction severity,
evidence/source version, clinical explanation and reviewed management guidance.
Distinguish “no listed interaction in this source” from “safe”, “unsupported drug”,
“coverage incomplete” and “service unavailable”. No automatic prescribing,
patient-specific dose advice, chart scanning or chart changes in v1; the
medication list is typed by the clinician, not read from a chart.

**Data and licensing:** evaluate a licensed DrugBank clinical API (or an equivalent
contracted clinical knowledge source). Obtain rights for commercial clinical use,
display, caching, derived text, update distribution, attribution and audit retention.
An API key or academic download is not a clinical-use licence. DrugBank's commercial
licensing requirements and request-logging practices need explicit review; send
normalized drug identifiers only — a name, DIN or ingredient — not health-card
numbers, chart text, patient IDs, notes or dates.
Drug pairs and request metadata can still be sensitive in context.
See [DrugBank licensing FAQ](https://dev.drugbank.com/guides/faqs),
[API reference](https://docs.drugbank.com/api-docs),
[clinical API privacy](https://trust.drugbank.com/drugbank-trust-center/drugbank-clinical-api)
and [terms](https://trust.drugbank.com/drugbank-trust-center/terms-of-use).

Do not plan around the retired RxNav interaction endpoint: NLM discontinued its
interaction features in January 2024. Identifier normalization is not an interaction
database. [NLM RxNav FAQ](https://lhncbc-portal.lhcaws-prod-pub.nlm.nih.gov/RxNav/information/FAQs.html).

**Dependencies / risks:** Canadian product-to-ingredient mapping; clinically
reviewed test pairs; provenance/version storage; licence and subprocessor terms;
bounded timeouts and outage behaviour; an owner for data updates and safety reports.
Determine intended use and whether medical-device requirements apply before
enabling or advertising decision support. Human review alone does not determine
exemption. [Health Canada SaMD guidance](https://www.canada.ca/en/health-canada/services/drugs-health-products/medical-devices/application-information/guidance-documents/software-medical-device-guidance-document.html).

**Acceptance:** licensed clinical reference agrees on the reviewed test set;
combination products, spelling ambiguity, unknown medicines, stale data and outages
never produce false reassurance; provenance is visible; no PHI leaves in requests
or logs; clinician explicitly acknowledges limitations. Licensed interaction
results remain unavailable until the clinical and regulatory release gates are
signed off; the licence-free duplicate checks may run because they display only
what the clinician entered.

## 2. OHIP billing tracking

**Current state:** generic billing/code scaffolding is not an operational OHIP
claims ledger, submission service or reconciliation system. Marketing must not
describe it as one.

**Phase A, 4–6 weeks:** clinic-authorized ledger linked to patient/encounter and
billing provider; manually reviewed service date, fee/diagnosis codes, units and
amount; draft/exported/submitted/rejected/paid/reconciled states with evidence for
each transition. Explicitly distinguish staff-recorded submission from an official
acknowledgement. Add scoped roles, immutable audit entries, corrections, duplicate
detection, filters and CSV exports. Introduce validated remittance/rejection-file
imports with preview, idempotency and a reconciliation queue. Keep source files
encrypted and out of application logs. Never label an export “submitted” or a
submitted claim “paid” without the appropriate evidence.

**Later phase, separately estimated:** approved MCEDT web-service submission and
acknowledgement handling; estimate another 6–12 engineering weeks after access and
specification review. Ontario requires conformance testing before the web services
can be used. Do not automate the manual MCEDT website or collect a clinician's
portal password for browser scripting. [Ontario specifications and conformance](https://www.ontario.ca/page/ohip-publications-medical-claims-and-health-card-validation),
[claims submission](https://www.ontario.ca/document/resources-for-physicians/claims-submission).

**Dependencies / risks:** current fee-schedule and file-format terms, versioned
rules, billing-number authorization, a billing specialist, redacted/synthetic
remittance fixtures and clinic reconciliation procedures. PHIPA/privacy and
record-retention review must cover health numbers, service details and claim files.
AI must not invent services, attestations, eligibility or higher-paying codes.
Tracking is administrative support, not a guarantee of correct reimbursement.

**Acceptance:** balance reconciliation against known synthetic remittances;
repeat import creates no duplicates; partial payments and corrections are explicit;
cross-clinic access is refused; audit records identify the source and reviewer;
submission remains off without approved access.

## 3. Live EMR integration: PS Suite, Accuro and OSCAR

**Current state:** export profiles and connector scaffolding are not a working
vendor connection. Copying or downloading a document does not confirm it reached
the intended chart. Live filing stays disabled while the first clinic/vendor is
unknown and no approved sandbox/API documentation is supplied.

**Common implementation:** retain manual export; use a shared adapter contract with
per-clinic capability flags. Start with read-only patient/appointment identification,
then an explicitly reviewed note/document filing action if supported. Require an
authoritative patient identifier plus human identity confirmation, a preview of the
destination and document, idempotency keys, least-privilege scopes, version/conflict
handling and receipt reconciliation. A timeout after a write becomes “outcome
unknown—check receipt”, not an automatic duplicate submission. Provide a per-clinic
kill switch, visible disconnection state and revocation procedure. No browser
automation, direct EMR-database writes or autonomous clinical orders.

**Vendor-specific gates:**

- **TELUS PS Suite:** ask TELUS for the clinic's edition/version, integration
  onboarding, sandbox and explicit document-write capabilities. TELUS advertises
  partner add-ons, but that does not authorize GPTDoc or establish its available
  scopes. Do not substitute CHR Enterprise API documentation for PS Suite.
  [TELUS EMR add-ons](https://www.telus.com/en/health/health-professionals/clinics/emr-add-ons).
- **Accuro:** obtain QHR's agreement and approved development/qualification process,
  then validate patient lookup and the specific document-write endpoints/scopes.
  [Accuro API access](https://accuroemr.com/accuroapi/).
- **OSCAR:** establish whether the clinic uses OSCAR Pro or another distribution,
  its hosting/version and who authorizes the API. OSCAR Pro's documented open API
  does not imply identical APIs or permissions across every OSCAR deployment.
  Obtain deployment-specific documentation and supported authentication/write
  behaviour. [OSCAR Pro product/API distinction](https://oscarsupport.zendesk.com/hc/en-us/articles/26578784388500-What-is-the-difference-between-OSCAR-Pro-and-IndiviCare).

**Dependencies / privacy:** signed clinic/vendor authority, approved sandbox,
credential provisioning outside chat, encrypted secret storage, residency and
subprocessor review, audit access controls, retention rules and incident response.
Review intended-use/regulatory consequences separately if the integration later
adds clinical recommendations or ordering; document transfer is a different scope.

**Acceptance:** synthetic wrong-patient, duplicate-click, token expiry, permission
revocation, conflict, retry and outage tests; verified vendor receipt for the right
chart/document; no PHI/tokens in logs; a clinic-supervised reconciliation pilot.
Only then change the relevant vendor's public claim from manual export to live
integration. Estimate 8–16 weeks first vendor and 4–8 each additional vendor,
excluding vendor waiting time and major protocol differences discovered in discovery.

## 4. Full French UI

**Current state:** language selection and substantial translated catalogs exist,
but they do not establish complete French coverage across every screen, error,
email, document and clinical workflow. Continue to describe language support as
partial until completion is measured.

**Scope, 4–8 weeks:** inventory enabled routes, navigation, loading/error/empty
states, dialogs, server error codes, onboarding, consent notices, account emails,
accessibility labels and supported export templates. Make the promised surface
explicit; hidden experimental screens must not imply release-level support.
Use a French-Canadian terminology glossary, correct dates/numbers/plurals and
clinician-reviewed medical copy. Separate UI language from patient record,
transcription and document language; never silently translate a signed record,
patient-entered text, drug name or retrieved quotation.

**Dependencies / risks:** native French-Canadian translator, clinician and privacy
reviewers, deterministic message keys, screenshot/keyboard testing and catalog
coverage reports. A language toggle is not evidence that informed consent is
understood. Preserve exact policy meaning and identify untranslated external
content; do not send chart text to an external translation service as a shortcut.
Review jurisdiction-specific language obligations before expanding beyond Ontario.

**Acceptance:** zero missing keys or unintended English fallbacks in the declared
surface, locale-aware formatting, language preference persistence, screen-reader
labels and narrow-screen layouts verified, and a French-speaking clinician can
complete signup → consent → note review → manual export → support without changing
language. Record reviewer/date and limitations; do not fabricate certification.

## 5. Cited evidence search: extend the existing Research hub

**Already implemented:** `ResearchHubView` / `ResearchWorkbench` provide a general
research-question workflow. `ResearchEvidenceBrief` retrieves up to five PubMed
records, source links and abstracts, displays publication notices, and supports
manual appraisal and private evidence snapshots. Source-linked AI appraisal is
separately gated; a retrieved citation or matched quotation does not verify the
clinical interpretation. The audit exposes this existing workflow in public copy.
There is no need to build a second evidence-search page.

**Next scope, 2–4 weeks:** test discovery with clinicians; measure retrieval failure
and time-to-first-source; make query/time/source identity and result limits obvious;
exercise retry, no-results and missing-abstract states. Strengthen saved-snapshot
freshness/recheck tests, correction/retraction notice handling and quote/source
integrity, including negative tests for invented IDs, altered quotes and changed
abstracts. Do not promise systematic-review completeness or always-current guidance.

**Dependencies / licensing:** follow NCBI API usage requirements and publisher
rights. PubMed availability does not grant unrestricted redistribution of abstracts
or full text. Restrict retained/displayed material to permitted use and review any
new full-text source before ingestion. [NCBI disclaimer and copyright](https://www.ncbi.nlm.nih.gov/About/disclaimer.html).

**Privacy / regulatory:** only clinician-reviewed general queries go to PubMed;
no automatic chart enrichment or patient identifiers. Keep optional model appraisal
behind its existing provider-disclosure and release gates. Query logs and saved
research may reveal sensitive interests; define access/retention. A recommendation
engine is a separate intended-use/regulatory decision, not a cosmetic extension
of literature retrieval.

**Acceptance:** every displayed reference resolves to a retrieved record; findings
remain linked to their exact source/version; missing or stale sources are explicit;
the UI separates quotation, model interpretation and clinician assessment; saved
private research never files itself into a patient chart.

## Release discipline for every workstream

Keep credentials and real patient data out of fixtures and tickets. Record owners,
dependencies and stop/go criteria before implementation. Verify permissions and
clinical failure states as well as the happy path. Update privacy notices and
marketing only after the deployed workflow is verified. Vendor marketing, a test
pass or an encrypted connection is not a compliance badge or provincial approval.
