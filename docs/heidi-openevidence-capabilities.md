# Heidi & OpenEvidence-Inspired Clinical Capabilities

Added across the standalone API (`server/migrations/0112_heidi_openevidence.sql`) and React workbench while preserving GPTDoc's clinical safety, PHIPA disclosure-before-transfer, RLS isolation, and zero-fabrication invariants.

## What a patient export contains

`server/src/clinical/patient-export-data.ts` assembles the PHIPA access bundle from `EXPORT_TABLES` and `VISIT_EXPORT_QUERIES`. It includes what the clinic actually issued or filed for the patient: signed notes and their revisions, addenda and cosignatures, prescriptions, lab orders and results, patient instructions and their versions and reviews, visit intake and its amendments and reviews, and filed documents with their review and filing records.

Two working stores are deliberately **not** in the bundle:

- `private.visit_document_drafts` — multi-document visit drafts that have not been issued. A draft is working material, not part of the signed chart; carrying it would give a patient a document their clinician never signed or sent.
- `private.research_threads` — the physician's own literature search threads. They are patient-free working material and belong to the clinician, not to the patient record.

The exclusion is pinned by a database test in `server/src/clinical/patient-export.test.ts`, so it cannot drift back in silently.

## Scribe & Visit Productivity (Heidi-inspired)

- **Capture style (`ambient` vs. `dictate`)**: Clinicians can switch between multi-speaker ambient capture and single-speaker direct clinician dictation (`server/src/ai/visitContext.ts`, persisted in `scribe_workspaces`).
- **Visit Context pane (`VisitContextPane.tsx`)**: Attach a pre-visit/in-visit scratchpad, recent chart labs, or pasted prior consult/imaging excerpts to the encounter workspace. Context is labelled explicitly as background material and passed to note grounding as `chart` context so it is never flagged as unsupported or fabricated as newly examined today.
- **Deepgram acoustic diarization (`server/src/ai/transcribe.ts`, `transcribe-capabilities.ts`)**: When `DEEPGRAM_API_KEY` is configured (without an overriding gateway audio URL), `/transcribe-audio` requests `nova-2` with `diarize=true&utterances=true`, validates utterance timestamps, emits opaque labels (`Speaker 1`, `Speaker 2`) without guessing clinical roles, and feeds them directly into transcript turns via `segmentsToAcousticTurns`.
- **Template from Example, Specialty Presets & JSON Sharing (`src/lib/templateFromExample.ts`, `src/lib/specialtyPresets.ts`, `ScribeTemplateEditor.tsx`)**: Paste a de-identified example note to extract only its section headings and inferred roles (all body text is stripped so clinical findings never enter a template), choose from 6 additional Canadian specialty presets (Psychiatry, Dermatology, Orthopedic/MSK, Cardiology/IM, Emergency/Urgent Care, Gynecology), or export/import templates as JSON.
- **Richer presentation-only style rules (`documentationPreferences.ts`, `server/src/ai/style.ts`)**: Adds deterministic `numbered-plan` and `concise-vitals-line` opt-in presentation rules carrying the clinical-fact preservation clause.
- **Persistent Multi-Document Visit Outputs (`private.visit_document_drafts`, `server/src/clinical/connected/visit-documents.ts`, `WriteFromVisitCard.tsx`)**: Save, reload, print/PDF, and switch between multiple document tabs per visit (Referral letter, Patient take-home, Work/School note, GP letter, Custom) with real-time deterministic number/dose grounding checks and `***` blank counts.
- **Visit Copilot (`server/src/ai/visitCopilot.ts`, `VisitCopilotPanel.tsx`)**: Ask questions strictly grounded in the visit note/transcript with verified verbatim quotes, or inspect review-only ICD-10-CA diagnosis code suggestions (provincial fee codes are never invented or auto-applied).

## Evidence, Calculators & Canadian CPD (OpenEvidence-inspired)

- **22 Validated In-Visit Calculators with Confirmed Draft Prefill (`src/lib/consultationCalculators.ts`, `ConsultationCalculators.tsx`)**: Expands the consultation drawer from 3 to 22 validated equations (BMI, BSA, CKD-EPI 2021 eGFR, Cockcroft-Gault CrCl, MAP, CHA₂DS₂-VASc, HAS-BLED, HEART, Framingham/CCS 10-yr CVD risk, Wells DVT, Wells PE, PERC, Centor/McIsaac, CURB-65, PHQ-9 with item-9 safety alert, GAD-7, AUDIT-C, MELD-Na, Child-Pugh, Payne corrected calcium, Anion Gap + albumin-corrected, and systemic corticosteroid dose equivalence) plus an explicit, clinician-confirmed draft-value prefill helper.
- **Cited Literature Search, PMC Open Access, Deep Evidence Brief & Ontario ODB Badges (`server/src/clinical/connected/research-deep.ts`, `ResearchDeepWorkbench.tsx`)**: Plain-question PubMed search (up to 8 records) + PMC Open Access full-text excerpts, verbatim-quote-verified Deep Evidence Brief with structured trial comparison table, cross-checked Ontario ODB/Limited Use/EAP formulary badges, persistent private multi-turn threads (`private.research_threads`), and a browser-only PHI redaction helper (`src/lib/deidentifyCase.ts`).
- **Open-Licence Canadian Guidelines & Health Canada Monographs Directory (`canadian-guidelines-index.ts`, `CanadianGuidelinesDirectory.tsx`)**: Version-hashed local index of CTFPHC, PHAC/NACI, Ontario Health/CCO screening programs, and direct Health Canada DPD Product Monograph links by DIN.
- **Canadian CPD Export (`research-notebook.ts`, `src/lib/researchNotebook.ts`, `ResearchLearningJournal.tsx`)**: Canadian reflection fields support CFPC Mainpro+ Self-Learning and Royal College MOC Section 2 Personal Learning Project. The formula-safe CSV exports the displayed entries, their source references and self-reported hours. Credit awards require a separate accredited process.

## Formulary badges

The only drug-benefit snapshot bundled with GPTDoc is the Ontario Drug Benefit (ODB) release at `server/assets/ontario-formulary.json.gz` (`schema: 1`, `effective: YYYY-MM-DD`). Ontario badges are matched against that local release and are withheld as `outdated` when the release is older than **45 Ontario calendar days** or is dated in the future (`server/src/clinical/ontario-formulary.ts`). The 45-day rule is a safety limit, not a licence to serve a stale list.

Outside Ontario there is no bundled provincial snapshot, so the workbench does not show an Ontario status, colour or DIN. It shows the province's real plan name (for example `BC PharmaCare`, `Alberta Drug Benefit List`, `RAMQ Liste des médicaments`), a one-line "Ontario ODB snapshot only" notice, and — only when a human has verified them — links to that province's own public formulary and official monograph. The single map is `server/src/clinical/provincial-formulary.ts`; every entry starts `verified: false` with `publicLookupUrl`/`monographUrl` set to `null`, and the UI says the link is not configured. A URL must never be guessed: a wrong provincial link reads as local coverage.

### Refreshing the Ontario snapshot

Who: the release owner — the clinician/operator accountable for the deployment — not the CI runner and not an automated job. From where: the Ministry's Edition 43 XML data-extract link on [the ODB Formulary/CDI download page](https://www.ontario.ca/document/ontario-drug-benefit-odb-formulary-comparative-drug-index-cdi-and-monthly-formulary-0), used from the repository root with `node scripts/import-ontario-formulary.mjs <official-XML-URL>`. That command verifies the extract, writes the compressed asset and leaves the prior asset in place on failure.

Verify the new file's `schema` is `1` and that `effective` is a real `YYYY-MM-DD` release date (the import also records `edition`, the source URL and a SHA-256), then run:

```bash
cd server
npm run check:formulary
```

`check:formulary` loads the bundled index and prints the effective date, edition, product count and Toronto-calendar age. It exits `0` only for an age of 0–45 days, and exits `1` with an actionable refresh line when the snapshot is stale, dated in the future or malformed. It performs no network request.

CI should run the same script so a stale snapshot becomes a visible failed job instead of quietly turning every ODB badge into `outdated`. Add it to the `server` job in `.github/workflows/ci.yml`, after the existing `Test` step:

```yaml
      - name: Formulary snapshot freshness
        run: npm run check:formulary
```

That workflow edit is deliberately left to the repository owner.

### Legal and regulatory reading

A formulary badge describes a public listing in one province's published extract. It is not a determination that a drug is covered for a particular patient, and it is not a statement of regulatory compliance. Whether presenting a public formulary listing as a badge is permissible in each province's professional and legal context needs human legal/regulatory review; this document records the implemented behaviour only and asserts no compliance conclusion.

## Regional discovery after sign-in

The dashboard and the research workspace feature Canada, United States, United Kingdom or International. **Profile Settings → Featured resources** shows the selected region and how the app determined it. Automatic selection first uses the sign-in country from a configured trusted gateway. Without that signal it uses a country-specific device time zone, then the clinician’s practice, profile country and regional locale. An unrecognized country gets international resources. The clinician can follow their practice while travelling or pin a region across devices.

In server deployments behind a gateway that overwrites the country header and prevents direct client access to the origin, set `SIGN_IN_COUNTRY_HEADER` to that gateway’s header as listed in `server/.env.example`. The default leaves header processing disabled. The device estimate is calculated in the browser. The app sends no IP address or device location to a geolocation service.

| Featured region | Research references | Learning export |
| --- | --- | --- |
| Canada | Health Canada and the Canadian Immunization Guide | Self-documented Canadian CPD |
| United States | USPSTF recommendations and DailyMed | Personal learning log |
| United Kingdom | NICE guidance and MHRA safety updates | Personal learning log for CPD reflection |
| International | WHO and Cochrane | Personal learning log |

These directories open the issuing organization’s website. Clinical chart tools use the actual practice jurisdiction, with the profile as the fallback for a clinician without a practice. Billing and EMR routing use their existing practice settings. Discovering a region grants no access to a different clinic’s records or templates.

## Clinic template library

In the clinic knowledge library, create a playbook version, choose its practice, enter the content owner and optional scribe template headings, then record approval for that version. In the scribe, choose **Manage templates → Browse clinic-approved note templates**. Active providers in that practice can preview the headings against a fictional visit, check the author, version and approval reference, and adopt a personal copy. The catalog also includes the clinician’s own validated specialty packs. Adoption rechecks eligibility on the server. Subsequent edits to a personal copy are independent.

Open **Compare template editing time** in a template. Select the clinician’s usual template and generate both previews. The service uses the same fixed fictional encounter for both drafts and randomly assigns the review order. Review each draft against the transcript, record important corrections and download the paired result. The file contains identifiers, template versions, active editing times and correction counts. Drafts and edited text stay out of the result. Clinician review sessions supply the measurements.

## Regional evidence retrieval benchmark

In **Research → Review a regional benchmark**, edit the 25 questions for the featured region. Each set shares 21 questions and includes four regional questions. The Canadian starter uses Ontario screening questions. Choose the decisive source and its PMID when indexed, then confirm that the question contains no patient information. Retrieve the sources, generate a cited answer if a model is configured or enter the answer under review, and record the exact passage and your assessment. Deep brief generation rechecks each selected abstract and full-text excerpt against NCBI. Download the worksheet to resume later. Scoring a saved worksheet compares its saved contents locally. The score report counts retrievals, decisive reference matches, verified supporting text and clinician judgments. It ranks missing feeds or publishers recorded by the reviewer.

From `server/`, the CLI can also prepare, retrieve and score worksheets.

```sh
npm run research:benchmark -- prepare questions.json US
npm run research:benchmark -- run questions.json results
npm run research:benchmark -- score questions.json results
```

Preparation accepts `CA`, `US`, `GB` and `international`, with `CA` as the default. The CLI reads either a 25-case packet or an exported browser worksheet. Retrieval requires the normal database configuration, confirmed patient-free questions, prespecified references and access to NCBI. Completed searches are written individually so a later run can resume. The CLI produces no model-generated answers. A failed provider request leaves the case pending. A publication notice excludes a source from the verified-support count.

## Clinic accreditation partner decisions

In **Research → Personal learning journal → Clinic accreditation partner decision**, an owner or administrator can record a partner’s written decision for a named activity, along with its reference, eligibility, evidence requirements and authorized wording. An approved decision requires effective and expiry dates. Current clinic providers can read the status. A revision creates a new version. The clinic country determines the scope of the record.

The Canadian journal also offers a downloadable partner review worksheet. The clinic obtains a real decision from its partner through its usual channel. Learning exports continue to report the clinician’s own time. Issuing or submitting accredited credits requires a partner agreement and an issuance workflow.
