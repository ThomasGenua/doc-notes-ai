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
- **Canadian CPD Export (`research-notebook.ts`, `src/lib/researchNotebook.ts`, `ResearchLearningJournal.tsx`)**: Optional CFPC Mainpro+ Self-Learning and Royal College MOC Section 2 Personal Learning Project (2 credits/hr) reflection fields, cycle totals, and formula-safe CSV export (honestly labelled as clinician self-documented CPD, not third-party accreditation).
