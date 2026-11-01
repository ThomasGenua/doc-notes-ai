# Missing launch features: scoped delivery plan

Reviewed 2026-11-01 against `gptdoc-v1-launch` at `00f9b238`. This is a planning document, not a commitment that a feature is live or approved. Estimates are engineering person-weeks for an experienced full-stack engineer, with fractional clinical, QA, privacy and regulatory support. They exclude procurement, vendor access, certification and regulator waiting time. Re-estimate after discovery; do not promise launch dates from these ranges.

## What exists today

| Area | Repository evidence | Remaining launch gap |
| --- | --- | --- |
| Drug lookup | `server/src/clinical/health-canada-drugs.ts`, `DrugInteractionView.tsx` query Health Canada's DPD | A product lookup is not a two-drug interaction checker. The AI registry's `drug-interaction` function is also not a licensed, validated interaction dataset. |
| OHIP | `server/src/billing/ohip.ts`, its tests and the OHIP UI include claim validation and a batch-file prototype | The source explicitly says it has not passed Ministry conformance. The OHIP view is outside the default launch navigation. Tracking and safe reconciliation need a qualified workflow. |
| EMR | `server/src/interop/emr-adapter.ts` defines a reviewed-document contract; `server/src/oscar/*` has an OAuth adapter and capability checks | General readiness returns `live: false`, with no approved adapters. OSCAR live capabilities begin unverified. Test mode and export formatting are not evidence of a live clinic integration. |
| French | `useLanguage`, UI message catalogues and language checks already exist | Coverage and review of every shipped screen, error, email and exported UI label are incomplete. Interface language and generated clinical-document language are separate settings. |
| Evidence | `EvidenceView.tsx` calls `evidence-search`; `server/src/citations/*` checks candidate citations against PubMed/Crossref | No separately routed PubMed research hub was found at this revision. Evidence is outside the default launch allowlist and its AI function is gated. Checking whether a citation exists does not establish that it supports an answer. |

The merged source dispatches the older `Index` shell; several V1 components remain alongside it without being imported into that shell. First record the deployed commit, active entry point and feature flags, and reconcile them with the intended launch build. Do not enable legacy views just to make a marketing claim true.

## Suggested order and shared prerequisites

1. **Release and privacy baseline (2–4 days):** reconcile source/deployment, identify production data stores, backups, transcription and text-model providers, countries, retention, subprocessors and failover paths. Obtain clinic agreements and record consent/disclosure requirements. Complete a threat model and privacy impact assessment with the privacy lead; use the [Ontario IPC's PIA guidance](https://www.ipc.on.ca/en/resources-and-decisions/privacy-impact-assessment-guidelines-ontario-personal-health-information-protection-act). Default external AI processing must not be represented as Canada-only.
2. **French launch journey and retrieval-only evidence search:** relatively contained work that reuses existing infrastructure. Begin EMR partner discussions and interaction-data procurement in parallel; these have long external lead times.
3. **OHIP tracking without electronic submission:** deliver the ledger/reconciliation workflow before promising payment processing or submission.
4. **First EMR connector:** pick the vendor with a committed pilot clinic and approved sandbox. OSCAR is a candidate because code exists, not an automatic winner. Qualify one deployment before adding PS Suite and Accuro.
5. **Two-drug interaction checking:** ship after data licensing, a documented intended-use assessment and pharmacist validation. Start those gates early. Reorder ahead of EMR only if those prerequisites finish first.

For every release: verify tenant isolation, audit events, failure and retry behavior, role permissions, accessibility, account deletion/retention behavior and rollback. Clinical AI stays off until separately assessed. Assign an engineering owner, clinical reviewer and privacy approver; no identities are invented here.

## 1. Two-drug interaction checker

**MVP:** choose exactly two Canadian products or ingredients, resolve both to confirmed ingredient identifiers (including combination products), then display curated interaction severity, mechanism, management text, supporting source and dataset version/date. Distinguish “no interaction found in this dataset” from “safe”, “unknown product” and “service unavailable”. Do not infer safety from an empty response. Exclude dosing recommendations, whole-chart screening, automatic prescriptions and patient-specific risk scores from v1.

**Data and licensing:** use DPD for Canadian product/DIN identity, not as an interaction knowledge base; see the [DPD API guide](https://health-products.canada.ca/api/documentation/dpd-documentation-en.html). Evaluate DrugBank's commercial Clinical API and a second licensed clinical reference vendor against Canadian coverage, pharmacist-reviewed provenance, update frequency, severity semantics and outages. DrugBank documents [interaction checking with Canadian DIN mappings](https://blog.drugbank.com/leverage-drugbanks-clinical-api-with-the-drug-drug-interaction-checker/); obtain a contract covering clinical/commercial display, attribution, redistribution, caching, derived data, record retention, termination and any French content. Its [general terms](https://trust.drugbank.com/drugbank-trust-center/terms-of-use) are not permission to ship a commercial clinical product. Do not build on RxNav's retired interaction endpoint: [NLM says it was discontinued on January 2, 2024](https://lhncbc-portal.lhcaws-prod-pub.nlm.nih.gov/RxNav/information/FAQs.html).

**Implementation/dependencies:** vendor evaluation and identifier mapping; server adapter and bounded versioned cache; two-product UI; combination-product expansion; source display; a pharmacist-authored reference set; monitored data refresh and license-expiry handling. An LLM may not fill a missing interaction record.

**Effort:** 1–2 weeks evaluation/spike, 3–5 integration/UI, 2–3 validation and controlled pilot: **6–10 person-weeks**, plus contracting.

**Privacy/regulatory:** send ingredient IDs only, without patient identifiers, diagnoses or free-text chart content. Assess query logs, retention and vendor countries even for a standalone lookup. Determining intended use and whether this is regulated clinical decision support is a release prerequisite; a disclaimer alone does not settle it. Use [Health Canada's SaMD definition/classification guidance](https://www.canada.ca/en/health-canada/services/drugs-health-products/medical-devices/application-information/guidance-documents/software-medical-device-guidance.html) with qualified review.

**Done when:** agreed critical, moderate, combination-product, duplicate, unknown and outage cases pass; clinicians can see the evidence and limitations; no unsupported “safe” result occurs; licensing and intended-use decisions are recorded. Ship behind a dedicated feature flag, independent of general generative AI.

## 2. OHIP billing tracking

**MVP:** a clinic/provider-scoped ledger linking an encounter to service date, fee/diagnostic codes, units, amount and review status. States distinguish draft, ready, exported, reported submitted, accepted, rejected, paid and adjusted. “Exported” never means “submitted” or “paid”. Allow reviewed import of batch edit/remittance results, reconcile by stable identifiers, flag unmatched rows and preserve an audit trail. Track retry history and outstanding balances. Exclude autonomous coding, guarantees of reimbursement and direct Ministry submission initially.

**Reuse and dependencies:** audit existing OHIP validation and file generation against current [Ministry manuals and technical specifications](https://www.ontario.ca/page/ohip-publications-medical-claims-and-health-card-validation); retain verified tests instead of rewriting the module. Add schema/RLS for the ledger, fee-schedule versioning, provider billing configuration, duplicate-import protection and a billing-specialist-approved fixture set. Agree an import format and obtain de-identified sample reports through the pilot clinic. Do not treat the existing US claims screens as OHIP-compatible.

**Effort:** 1–2 weeks specification/data review, 3–4 ledger/import/UI, 2–3 reconciliation/security/pilot: **6–9 person-weeks**. Direct MCEDT service integration is a separate **6–10+ week** project after access and conformance; not part of the tracking MVP.

**Privacy/regulatory:** health numbers, version codes, diagnoses and billing identifiers are sensitive records. Minimize access, encrypt retained imports, avoid PHI in logs, define retention with the custodian, audit exports and reconcile corrections without silently changing source records. Validate billing interpretation with a specialist. Ontario requires conformance before software accesses MCEDT/HCV web services; [the MCEDT page](https://www.ontario.ca/page/medical-claims-electronic-data-transfer-mcedt) distinguishes the manual interface from integration services. Do not automate the web portal or store a clinician's portal password.

**Done when:** duplicate/remitted/part-paid/rejected/corrected claims reconcile deterministically; an export can be traced to its exact reviewed contents; tenant-isolation tests and billing review pass. No submission claim appears before a real receipt is captured.

## 3. Live EMR integration: PS Suite, Accuro, OSCAR

**Common MVP:** read a schedule and minimal chart context where permitted, confirm an exact patient match, preview a clinician-approved note and file that document with a durable receipt. Display pending/failed/unknown delivery states. Reconcile a timed-out write before retrying, using stable idempotency keys and document hashes. No autonomous orders, medication changes, billing writes or broad bidirectional chart synchronization in v1. Keep manual export available during outages.

**Common foundation (3–5 person-weeks):** reuse `EmrAdapter`, `ReviewedEmrDocument`, receipt and sandbox scenario contracts; implement secure credential storage/rotation, per-clinic authorization, adapter isolation, queue/reconciliation, redacted operational logging and connection revocation. Verify reviewed text has not changed before filing, reject ambiguous matches, and test wrong-clinic/wrong-patient, revoked access, duplicate delivery and downtime scenarios.

| Vendor | Access dependency and scope | Additional engineering estimate |
| --- | --- | --- |
| PS Suite | Contact TELUS for the supported PS Suite partner interface, clinic/version requirements, sandbox, permissions and production approval. Do not assume the CHR Enterprise API applies to PS Suite: [TELUS's add-on catalogue](https://www.telus.com/en/health/health-professionals/clinics/emr-add-ons) distinguishes its products. Confirm schedule/chart/note-write capabilities before committing. | **6–10 weeks** after documented access |
| Accuro | Follow [QHR's API onboarding](https://accuroemr.com/accuroapi/technical/using-accuros-rest-api/): agreed use/terms, tokens and sandbox, testing/certification and production agreement. Verify the exact endpoints/scopes for reviewed note filing; don't assume access from public marketing. | **5–9 weeks** after access |
| OSCAR | Select one named distribution, hosting partner and version with a pilot clinic. Qualify the existing OAuth1 adapter, capability probes and writeback against that environment. OSCAR's [integration administration](https://oscargalaxy.org/knowledge-base/integration-management/) does not establish universal compatibility across distributions. | **4–8 weeks** for the first supported deployment |

These are additional to the shared foundation, not simultaneous delivery promises. Vendor wait time can dominate. Start with the first approved partner; add the others after the shared contract has survived a pilot.

**Privacy/regulatory:** map the custodian/agent relationship and vendors' subprocessors, storage, access and backup locations; document least-privilege grants, termination, breach handling and audit access. Get clinic/vendor agreements and privacy/security approval before sending PHI. Treat clinical content and patient matching as safety-critical even when functionality is administrative. Record vendor certification claims only when written approval exists; general EMR compatibility is not certification.

**Done when:** a supervised pilot proves schedule/read/write scope, patient matching, reviewed content integrity, external document receipt, duplicate prevention, permission revocation and recovery. Never show “filed” for an HTTP timeout, export download or test-mode acknowledgement.

## 4. Full French UI

**MVP:** complete Canadian French for the supported launch journeys: public pages, registration/subscription, setup, navigation, consultation/consent, note review/export, schedule, drug lookup, notifications, settings and all loading/error/empty states. Include transactional email and printable interface labels. Keep stored clinical text, source quotations, identifiers and generated document language unchanged when the interface language changes. Extend to newly enabled features as part of their own acceptance criteria.

**Dependencies/implementation:** audit existing catalogues and string extraction against the actual route tree; translate missing strings with a Canadian French medical translator; review privacy/consent language with the privacy lead; use locale-aware dates, numbers, pluralization, accessibility labels and layouts. Do not send production patient content to translation vendors for UI localization. Replace raw server errors with stable codes and translated messages while preserving safe operational diagnostics.

**Effort:** 1–2 weeks coverage audit, 3–4 localization and editorial review, 2–3 accessibility/E2E and regression: **6–9 person-weeks**, plus translator availability. The whole dormant legacy surface is a separate estimate; do not call an incomplete legacy app “fully French”.

**Privacy/regulatory:** translated consent must preserve meaning and disclosure of external processing. Review language obligations for the actual jurisdictions/customers rather than assuming an Ontario release establishes Quebec compliance. Clinical document generation/translation needs its own quality assessment; changing interface labels does not validate clinical translation or model output.

**Done when:** automated checks find no untranslated shipped strings; French E2E flows include failures and billing; a native reviewer signs off, screenshots fit mobile/desktop, screen-reader checks pass, and switching language never modifies chart text.

## 5. Cited evidence search

**Decision:** existing citation verification does not cover a retrieval-first PubMed research hub. Reuse its parsers and identity matching, but do not expose the current model-first `EvidenceView` as a finished evidence search merely by adding a navigation link.

**MVP:** a standalone, non-patient search accepting a clinical question/topic. Retrieve PubMed records before displaying answers; show PMID/DOI, title, authors, publication date/type, links and retrieval date. Support date/type filters, pagination and clear empty/timeout states. Start with a source list and abstracts where permitted. A later optional synthesis must attach each material claim to retrieved passages and distinguish source identity from support for the claim. “Citation verified” alone is insufficient.

**Dependencies:** NCBI E-utilities access/rate limits, source attribution and licensing review, configurable contact identity, server-side cache/backoff, retrieval relevance evaluation, retraction/correction handling and a clinical evidence reviewer. Replace the placeholder contact in `server/src/citations/lookup.ts` before launch. PubMed metadata availability does not grant blanket full-text reuse rights; follow [NCBI's usage/copyright policies](https://www.ncbi.nlm.nih.gov/home/about/policies/) and the [PubMed search guide](https://pubmed.ncbi.nlm.nih.gov/help/). Do not scrape paywalled articles.

**Effort:** **3–5 person-weeks** for retrieval, source display and qualification using existing citation code; **3–5 additional weeks** for grounded synthesis and clinical evaluation. No requirement to enable treatment suggestions to release a retrieval-only hub.

**Privacy/regulatory:** don't attach charts by default. Warn against identifiers in free-text searches; redact and ask the user to confirm any future patient-context query before external transmission. Document external query processing/logging and retention. Assess intended use before clinical recommendations or patient-specific synthesis; carry the shared SaMD review into that phase.

**Done when:** sources resolve, retrieval outages never fabricate results, retracted/uncertain items are labelled, clinician-authored relevance cases pass and no chart content is sent implicitly. Only then expose the hub and update marketing to its qualified scope.
