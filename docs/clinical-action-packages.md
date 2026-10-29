# Clinical action packages and longitudinal review

Technical qualification: 2026-10-29. These are clinician-reviewed preparation and tracking tools, not autonomous care, clinic approval, EMR integration or regulatory qualification. Part of the implementation was already saved in PR #285; the follow-up completes the public-form catalog, research UI, translations, accessibility and regression coverage.

## Available workflows

- **Document action package:** open a reviewed incoming document and refresh its action package. It joins actual task states, saved/unsent message drafts, portal release/open/reply receipts and recorded medication comparisons. It never treats a review, a portal opening or a task status as proof that care occurred. The snapshot displays its retrieval time and bounds each list to 100 items. Changed sources suspend task progress; withdrawn/unavailable documents are not returned.
- **Cross-record discrepancies:** under a patient's Clinical workflows, compare two explicitly linked records with exact passages, historical/current/planned/reported context and optional event dates. Neither the newest record nor AI wins automatically. Each discrepancy remains pending until the clinician assesses it; unresolved follow-up blocks closure. Creating a follow-up review item is distinct from creating a task. Saved comparisons and their history cannot silently disappear.
- **Treatment response review:** record a source-linked change, question, dated observations, reporter, units and missing follow-up. Observations sort before/on/after the recorded change; temporal sequence does not establish causation or adherence. Changing source evidence clears the UI's prior conclusion. No prescription or chart fact changes automatically.
- **Medication-use check-in:** Practice follow-through can prepare up to 12 selected entries from chart summaries and active prescription records. Both may overlap, so review duplicates. The patient/caregiver/clinician-attributed response distinguishes as listed, taking differently, not taking and uncertain, with actual-use details and a separate additional-products question. The full snapshotted medication wording is displayed, including long dose/frequency suffixes. Review requires fetching and confirming the current recorded list. No response silently reconciles the chart. Sharing uses the existing assignment/portal access rules, not an automatic email or SMS.
- **Research evidence brief:** the visit research worksheet retrieves up to five PubMed records only after the clinician approves the exact general query. It shows abstracts, search interpretation, publication notices, retrieval time and source hashes. Missing abstracts are not invented. Manual applicability/limitations and clinician assessment are required before an explicit clipboard copy. This is an abstract-only, non-systematic research aid; it neither writes into a chart nor recommends patient treatment.
- **Public original-layout forms:** load the public-example catalog, download a blank from its publisher and upload it through Original PDF forms. Exact SHA-256 matching offers mappings for explicit review. The existing preview, approval, overflow and archived-export protections remain in force.

Static controls have catalog coverage in French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese and Italian. Patient content, source quotations, public forms and clinician-reviewed question text are not automatically translated. Translation coverage is not clinical-language validation.

## Public form qualification

These are public hospital examples, not a claim that they are the clinic's three most-used forms. Publisher originals were inspected on 2026-10-28; synthetic outputs were rechecked on 2026-10-29. No publisher PDFs are committed to this repository.

| Original | Pages retained | Mapped controls | Manual requirements |
| --- | ---: | ---: | --- |
| [UHN cardiology](https://www.uhn.ca/UHNReferrals/Cardiology_Clinic_Referral_Form.pdf), ACC03/2016 | 1 | 19 | Choose the applicable patient-identity section, destination and urgency; verify current referral criteria and attachments. |
| [UHN infectious diseases](https://www.uhn.ca/UHNReferrals/ID-Clinic-Referral-Form.pdf) | 3 | 26 on page 2 | Preserve instructions and directory; verify the named clinician, current contact details, attachments and signature. |
| [Women's College Hospital general internal medicine](https://www.womenscollegehospital.ca/wp-content/uploads/2024/06/F-8148-_-GIM-Referral-Form-_-Oct-2023.pdf), F-8148 (10-2023) | 1 | 39 | Verify eligibility, urgency, attachments, disclosure scope, destination and signature. |

Hashes, coordinates, versions and mutually exclusive checkbox groups live in `server/src/clinical/connected/public-form-examples.ts`. Changed publisher bytes never inherit these suggestions. No signature is mapped, generated or applied. Publisher-protected Ontario laboratory and WSIB forms remain unsupported: this work does not decrypt, strip protection or flatten them. Other public forms with active content are also refused.

All 84 synthetic control values were reopened and checked in both the canonical AcroForm tree and page widgets, including Parent/Kids relationships, effective values and nonempty normal appearances. Every output page was rendered and visually inspected. Positioned fields use transparent backgrounds so printed rules and checkboxes remain visible. Overlong answers are rejected rather than clipped. These checks establish technical behavior only; they do not establish recipient acceptance or clinical correctness.

To repeat with independently downloaded, unchanged blank originals:

```text
cd server
npx tsx scripts/qualify-public-forms.ts <directory-containing-uhn-cardiology.pdf-uhn-id.pdf-wch-gim.pdf>
cd ..
python scripts/verify-public-form-widgets.py <same-directory>/qualified
```

Then render **all five pages** with Poppler and inspect them, including signature lines, printed instructions, checkbox outlines and text fit. Outputs are synthetic TEST artifacts, never completed patient forms. Do not reuse mappings for another version without requalification.

## Release and privacy boundaries

- Apply migration `0075_longitudinal_reviews.sql` with the existing migration runner. It extends the versioned care workspace and source-availability checks; it adds no autonomous chart writes. Keep restricted-role/RLS enforcement enabled.
- `AI_DISCREPANCY_DRAFTS_ENABLED=false` and `AI_RESEARCH_BRIEFS_ENABLED=false` by default. Discrepancy assistance additionally requires the existing care-draft flag, current consent and data-boundary checks. Quote verification establishes an exact passage, not that an interpretation is clinically valid. No paid model evaluation was performed for these new capabilities; keep them off until separately evaluated and approved.
- Public research accepts a manually reviewed **general query**, never automatic chart context. This is not a de-identification system: do not enter names, identifiers, dates or patient-specific narratives. AI synthesis, if subsequently approved, separately confirms transmission of only the selected public abstracts and general query to the configured provider.
- Retrieval uses fixed NCBI endpoints, no redirects or caller-supplied URLs, bounded response bodies, timeouts and a shared database lock limiting calls to at most two per second. All replicas using the same database share this limit. Operators must account for other users of their outbound IP and follow [NCBI E-utilities guidance](https://www.nlm.nih.gov/dataguide/eutilities/utilities.html), including configuring/registering `RESEARCH_CONTACT_EMAIL` for operational use and observing [NCBI's disclaimer and copyright terms](https://www.ncbi.nlm.nih.gov/About/disclaimer.html).
- PubMed notices are displayed, but their absence is not proof of no correction/retraction. Full text, current guidance, Canadian applicability and evidence interpretation need independent review.
- Clipboard copy is explicit and may expose content to other apps. The manual critical-appraisal worksheet remains tab-only with an unsaved-work warning. Retrieved evidence briefs can now be explicitly saved to the existing private evidence library; see below.
- Live TELUS/other EMR filing, public desktop signing, production deployment and Ontario qualification are unchanged and are not claimed by this work. Forms still require manual release and destination verification.

## Qualification evidence

Local synthetic PostgreSQL used a non-superuser, non-BYPASSRLS API role. A separate fresh database was migrated from current sources rather than changing checksums in an older test database. No production data or credentials were used.

Checks include backend/frontend typechecks, schema invariants, generated types, static SQL checks, lint, focused UI/translation tests and connected workflow database regressions. The Playwright longitudinal scenarios save/reload both review kinds and exercise medication assignment, attributed response, current-list review and unchanged chart medications. Existing practice follow-through remains covered. The first browser run caught imprecise dropdown accessible names; explicit labels fix that defect.

Final local results: **204 connected-workflow tests**, **23 focused frontend tests** and **six Playwright checks** (four workflow scenarios plus two sign-in fixtures) passed. The production frontend build passed; lint has no errors (warnings remain). New PDF archives identify the changed renderer as `original-pdf-v2`; already archived bytes remain unchanged on re-download.

A live retrieval-only smoke test with `exercise adults systematic review` returned five PubMed records with abstracts on 2026-10-29. It sent no patient context and made no model call. Initial document regressions required adding the existing full Poppler runtime to PATH (`pdfinfo`, `pdftotext`, `pdftoppm`); the smaller bundled runtime lacked `pdftotext`. Production extraction still needs its documented native dependencies.

CI was not changed or relied on. Clinical acceptance, actual recipient-form acceptance, licensed/full-text access, AI quality evaluation and any production approval remain separate work.

## Saved research appraisals

The subsequent [standalone Research workspace and learning journal](./research-hub.md) adds saved general questions, an evidence review inbox, manual study comparisons and private learning entries. That extension requires migration `0076_research_notebook.sql`; the original snapshot-save feature described below did not need a new migration.

From **Research question and appraisal**, retrieve sources for a reviewed general query, select references, enter local applicability and a clinician assessment, then open **Save private evidence snapshot**. Enter a name, owner, province, appraisal date and review-by date. Preview the exact text and explicitly confirm permission to retain the excerpts and absence of patient-identifying information.

The initial save is always private to the clinician and unapproved, with no patient/chart association. It retains selected source metadata, retrieval time, source hashes, selected reviewed findings and clinician-entered appraisal. It does not automatically save full abstracts or unreviewed AI findings. The shared copy/save serializer ensures the displayed preview is the submitted appraisal; content over 12,000 characters is refused without truncation. This saves the displayed snapshot without another PubMed request. A hash identifies the historical retrieval, not current evidence, study quality or independent clinical validation.

Open **Saved evidence library**, search under **External evidence**, and reopen the saved entry after reload. Existing immutable revision, withdrawal and approval/visibility controls apply. Clinical preparation remains blocked until a separate approval is recorded with a current review date; initial saving never approves or shares the entry. Same-request retries reuse the ID; a delayed save cannot mark later edits as saved. No new database migration, model enablement or live EMR connection is required.

Follow-up qualification uses synthetic data only: frontend snapshot/retry/consent tests, restricted-role database tests for private access (including same-practice peers), immutability and unapproved-link rejection, and a browser save/reload/reopen scenario against the real local API/database. The browser stubs only public retrieval and disabled model capabilities; it verifies unchanged chart text and denial of another clinician's access. No paid model call or clinical-quality evaluation is performed.

Saved-appraisal follow-up results (2026-10-29): **40 focused frontend tests**, **14 restricted-database workbench tests** and **seven Playwright checks** (five workflows plus two sign-in fixtures) passed. Frontend/server typechecks, changed-file lint and the production frontend build passed. Reopened snapshot layout was inspected on desktop and at 390 px width; the mobile regression verifies no horizontal overflow. These are technical checks, not clinical acceptance.
