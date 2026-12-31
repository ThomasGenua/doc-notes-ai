# Patient-free research workspace and personal learning

Technical qualification: 2026-10-29. This extends the [saved research appraisal workflow](./clinical-action-packages.md#saved-research-appraisals). It is not clinical validation, an accredited learning program, a systematic review, a de-identification service or permission to use patient information.

## Available workflows

1. **Standalone Research workspace:** open Research from More in the pilot navigation, or Tools in the full navigation. No patient chart is required or imported. Save a named, general PICO question privately, reload it later, and explicitly approve the exact query before any search. Loading a saved question never initiates a search. Existing saved evidence appraisals can be reopened and revised in the evidence library.
2. **Evidence review inbox** lists your latest active appraisals by due date in clinic time. You can check several appraisals together and explicitly renew an eligible private version. A separate section shows updates for questions you follow. Both sections are on demand, with no email reminders.
3. **Source-linked study comparison:** select retrieved studies and enter population, design, intervention/comparator, outcomes, harms and limitations. Each filled cell requires an exact, unique excerpt from that study's retrieved abstract and explicit review of the exact comparison. Empty cells remain “not reported in this comparison”; they never mean no harm or no effect. The saved text and structured table must agree. Editing the free-text library body removes the structured table rather than retaining inconsistent rows. No new model call is required.
4. **Private personal learning journal:** choose an owned evidence appraisal in the inbox, record a question, reflection, actual self-reported minutes and learning date, then explicitly confirm no patient information or credit claim. Reopen, archive/restore, and export the currently displayed entries as plain text. A page contains at most 30 entries; the export is not the entire journal. The journal retains the evidence ID/hash, name, version and URL, not a copy of the appraisal or full abstracts. Missing/withdrawn references are marked unavailable. Unapproved evidence can support a learning reflection, but learning never approves it for clinical use.
5. **Resume visit review:** the existing Finish this visit panel now offers “Resume next unfinished review.” It fetches the saved encounter status and opens the next review step. It never signs, sends, exports or confirms filing. Unsaved note edits disable the shortcut, and existing chart identity, stale-response, approval and handoff controls remain intact. Moving between review steps does not refetch an unchanged status board; explicit refresh, reopening and persisted-data changes still do. The snapshot shows its check time.

Editors remain mounted across Research tabs and use the existing unsaved-work guard when leaving the workspace or replacing an appraisal. Account changes remount the workspace. Saved questions and journal entries are immutable snapshots: save a separate entry for changed content. Archive is recoverable hiding, not deletion. Normal account-deletion coverage includes the reused owner-only store.

## Check saved appraisals together

1. Open **Research → Evidence review inbox**, choose a review window and select **Load review inbox**. Choose **All current entries** to include work outside the next 30 days.
2. Under **Check saved appraisals**, select up to five entries on the current page. Review the displayed PubMed IDs (PMIDs) and choose **Check selected sources**. A paper cited by several selections is fetched once. The lookup sends up to 25 distinct PMIDs plus the configured NCBI service metadata. Questions, interpretations and review notes stay in the application. This check uses no language model.
3. Look under **Shared publications** to see which selected appraisals cite the same paper. Each version is compared with its own saved record. A change may affect only some of those versions. Entries needing review appear first. Select **Needs review only** to focus on them.
4. Expand a result and open the linked paper. For saved findings and study comparison cells, check each quoted passage in its surrounding text. An exact match means that the wording appears once in the current abstract. It cannot establish clinical accuracy, relevance or agreement with the full text. Missing or repeated passages require manual review.

The API checks ownership and current versions before and after retrieval. If any selected version becomes unavailable, a record is missing or the provider fails, the batch returns no partial results. Reload the inbox and try again. Review clinician-entered Canada.ca sources directly on the original site.

### Renew an unchanged private appraisal

**Review for renewal** is available only for an eligible private, unapproved PubMed appraisal. Read the saved appraisal and original publications. Enter a **Review note** without patient information, choose a **Next review date** after today in clinic time, and confirm your review. Choose **Recheck and save private version**. The server retrieves the papers again before saving. Changed records, missing abstracts, publication notices, inconsistent references and missing or ambiguous quotes block renewal. Use the library editor for substantive revisions.

A successful renewal creates a new private, unapproved version with the original appraisal text, the review note and the next date. It leaves the earlier version intact. Reload the inbox and open **Private review history** on the latest private entry to read dates and available notes, ten versions at a time. Shared, approved and withdrawn versions are excluded. A renewal never grants clinic approval.

## Protocol source reviews

In **Research → Evidence review inbox → Clinic protocol source reviews**, open **Manage my protocol sources**. Choose a clinic playbook version you own with a current approval. Enter a PMID cited by that version, preview its returned title, date and notices, then explicitly link it for repeated checks. Only public PMIDs go to PubMed through the shared limiter. No chart text, user identity, protocol name, full abstract or patient list is sent. Linking is a clinician assertion that this version cites that source, not verification of clinical applicability. A new protocol version never inherits these links automatically.

The scheduler compares each linked PubMed record's fingerprint and notice metadata, and groups changes into **one open review per protocol version**, visible only to its owner. Inspect previous/current titles, publication details and notices, and whether abstract text or authors changed. Abstracts are fingerprinted, not archived; open PubMed for the actual text. Marking the displayed revision reviewed archives that task only. It does not reapprove, revise or withdraw a protocol, change a chart, or contact other clinicians. Stale reviews must be refreshed. Unlink to stop future checks; history remains. Withdrawn, expired and unauthorized versions are not polled. A failed fetch is retried, never recorded as “no change.” This monitors linked PubMed metadata, not every external publisher or guideline.

Apply standalone migrations 0089 and 0090 before updating the API/frontend. Keep the existing scheduler running, set the deployment's registered NCBI contact, and allow its existing NCBI endpoint. No new provider, signing key or AI flag is required.

Each task preserves the original linked citation separately from the start and end of the current change. If a record returns to its earlier state while the review is open, the last intervening version remains visible. **Inspect cited protocol version** opens the exact owner-authored playbook text after a fresh access and approval check; a withdrawn or expired version no longer returns its text.

## Follow a question

In **Research → Saved research questions**, save or load a general question. Review the **Query sent to PubMed**, confirm repeated searches separately, then select **Follow this question**. Saving, loading, or searching once is not consent to follow. A publication-year filter has an open-ended upper bound in the displayed watch query, so it still works next year.

Open **Evidence review inbox → Followed-question updates**. New PubMed records and publication notices appear separately. Each update identifies the matched question, exact search, source link and detection date. Marking one as read does not approve it or update any chart. Unfollowing (or archiving the saved question) stops future checks and removes its watch history. It cannot recall an already transmitted request. Restoring the question never re-enrolls it. No emails or push messages are sent.

The scheduler processes completed UTC days starting with the enrollment day, not historical search results. It uses PubMed [create dates for discovery and revision dates for linked notices](https://pubmed.ncbi.nlm.nih.gov/help/), with a two-day overlap bounded by enrollment. “New” means new to the index, not necessarily newly published. Notices depend on PubMed metadata and continued matching of the query; this is not a comprehensive retraction or clinical safety service. A late or missing record is possible. A failed page is retried without advancing. A query with over 100 results in either scan window pauses visibly until replaced with a narrower question. Each clinician may follow up to 20 questions.

## Ask about selected abstracts

Retrieve PubMed sources, select the ones to examine, and enter a general **Follow-up question**. **Find passages in selected abstracts** is local: it returns verbatim candidate passages and source links, not an inferred clinical answer. If it finds none, consult the original; silence does not establish absence.

Where explicitly enabled, **Ask the model about these sources** names the provider and requires confirmation for each request. The server re-fetches only the selected PMIDs, compares their hashes and refuses changed, missing or flagged abstracts. Only the current question, the last two **model** questions, and those public titles/abstracts are sent. Questions asked locally are never included. Each draft claim must have a unique verbatim quotation from its attributed PMID, or the whole answer is refused. A model may return no claims. Quotation matching does not clinically validate its interpretation. Recent turns are kept in this tab only and reset when sources change; no chart, library item or learning entry is modified.

**Operations:** apply standalone migration `0088_research_question_watches.sql` before updating the API and frontend. The private tables are outside the generic data API and have owner-only access. The existing scheduler runs `research-question-watches` every five minutes, up to eight watch pages per run. Keep a scheduler running; check its job status and the question’s “checked through” date. Configure the deployment’s registered `RESEARCH_CONTACT_EMAIL` and allow outbound HTTPS to `eutils.ncbi.nlm.nih.gov`. No mail service is required. Model answers have an independent, default-off `AI_RESEARCH_FOLLOWUPS_ENABLED` flag and use the existing gateway boundary and account-access checks. Do not enable until the deployment and clinical reviewers approve this use. Passage search needs neither model access nor a flag.

## Canadian guidance references: external discovery and manual citations

If the local guidance lookup has no approved answer, **Continue in PubMed
research** opens an editable draft containing only the general question.
This is a separate literature search, not a substitute approved answer.
No chart, note, transcript or patient identifier is passed in by the app.
Remove any identifying details you typed, approve the exact query and click
**Retrieve PubMed sources** to send it. Opening the draft, checking the box,
or editing the query does not search. Edits clear the approval. The draft
stays in this view and replacing it requires confirmation; previously open
PICO worksheets are not overwritten. Model use, appraisal saving and
external links retain their own controls.

**Ask Canadian Guidance** is a separate, local lookup at the top of this
workspace and in saved Note Review. It uses a small, versioned collection of
licensed passages, not the external links or clinician notes below. An exact
question without a current clinical release shows an original source link but
no answer. See the [source register and Ontario reviewer packet](./canadian-guidance-review.md).

The Research workspace also contains **Canadian guidance reference (manual)**.
This is a bounded, clinician-controlled pathway using the existing evidence
library, not a second retrieval provider. No permissioned Canadian guideline
feed or full-text redistribution agreement is configured in this repository.
Public availability alone does not grant ingestion or redistribution rights.

Three fixed, official English-language entry links were inspected on **2026-11-04**:

| External entry link | Publisher | Purpose |
|---|---|---|
| [Canadian Immunization Guide](https://www.canada.ca/en/public-health/services/canadian-immunization-guide.html) | Public Health Agency of Canada | Discover the guide and its chapter/update references |
| [NACI statements and publications](https://www.canada.ca/en/public-health/services/immunization/national-advisory-committee-on-immunization-naci.html) | Public Health Agency of Canada | Discover statements, summaries and archived publications |
| [MedEffect Canada](https://www.canada.ca/en/health-canada/services/drugs-health-products/medeffect-canada.html) | Health Canada | Discover health-product safety information |

These are **external reference links, not retrieved evidence**. Selecting one
opens its fixed URL in a new tab without a referrer. No PICO question, query,
patient/chart context or clinician notes are appended or sent. The app does not
prefetch, embed, search, scrape, cache, monitor or summarize these pages.
Inspection of an entry link is not verification of the publications it links
to, their currency, or any clinical claim. Links may later move or become
unavailable; there is no silent fallback to another source.

After personally reviewing a specific original page, the clinician can record
its URL, title, source revision (or an explicit “not stated”), optional source
publication/update date, access date, section/recommendation locator, local
applicability/gaps and **their own** review notes. Do not copy source text or
enter patient information. Supported citation URLs are direct HTTPS
`www.canada.ca/en/health-canada/services/...html`,
`www.canada.ca/en/public-health/services/...html`, and the corresponding
`fr/sante-canada` and `fr/sante-publique` paths. Query strings, fragments,
credentials, redirects/search URLs, PDFs, other hosts and other departments
are not supported. Other material reached from the entry pages must be reviewed
externally; this feature does not import it. The publisher label is inferred
from the URL path, **not independently verified**.
URL validation is syntactic: it does not check reachability or detect server-side
redirects. A page that fails to open must remain unverified, not be treated as
retrieved evidence.

The exact citation must be attested patient-free before its user-entered link is
exposed for opening or the snapshot becomes saveable. The existing separate
permission/exact-snapshot confirmation is still required to save. Changes to
source metadata or notes invalidate both confirmations. Unsupported URLs and
incomplete/impossible/future dates keep saving blocked; an unknown source date
must remain blank, not be invented. Server checks also use the clinic date to
reject future access dates. These are human attestations, not PHI detection or
de-identification.

Saving retains structured provenance and a matching human-readable citation
in `workbench_library` as a private, unapproved `evidence` version, with the
existing owner, province, appraisal/review dates and permission checks. The
server rejects mismatched citation text/URL/revision, unknown chart fields and
non-evidence use. The existing library hash identifies the **saved metadata and
notes**, not a downloaded document or proof of authenticity. No full text,
abstract, clinical recommendation, model finding or patient association is added.
Existing access control, immutable-version/idempotency checks, audit metadata,
withdrawal and account-deletion boundaries apply. No migration or new storage
permission is needed. Later clinic approval/sharing remain separate explicit
library actions.

Reopen the reference through the saved evidence library or review inbox. The
inbox explicitly shows that an automated check is **unavailable**, and offers
the original external link rather than a PubMed recheck. The API also refuses
automatic rechecks of these references before any provider call, even if notes
contain a PubMed-looking reference block. Review-date/owner/approval metadata
can be revised as a new immutable library version while preserving source
provenance. To change the original source or notes, create a new manual Canadian
reference; the generic editor locks those source fields rather than retaining
inconsistent structured metadata. A new review date is not a new source check.
Source withdrawal, updates and applicability require the clinician's explicit
review and revision/withdrawal decisions; nothing automatically renews approval.

Automated Canadian retrieval remains an external dependency: select a specific
provider/feed and obtain documented API access, permitted retention/display and
redistribution terms, operational limits, update/withdrawal semantics, and
privacy/clinical release approval before adding ingestion. No proprietary
guideline support, full-text licence or always-current Canadian recommendations
are claimed by this link-and-citation workflow.

### Canadian-reference qualification (2026-11-04)

Focused local runs passed **27 frontend tests** and **26 backend tests**, including
10 real restricted-role PostgreSQL persistence/isolation tests covering this
pathway and existing research-notebook behavior. Coverage includes canonical
URL restrictions, exact provenance/text agreement, dates, source/permission
confirmation invalidation, idempotent retry, late-save edits, private ownership,
review revisions, withdrawal and refusing automated manual-source checks before
network access. Six-language catalog coverage, frontend/server typechecks,
changed-file lint and the production frontend build passed.

The three official entry pages were inspected directly; that is link
qualification only, not a clinical content review. No new browser end-to-end,
native-language clinician acceptance, source-content validation, production
deployment or production migration is claimed for this extension.

## PubMed rechecks and evidence limits

The recheck request accepts only the owned saved evidence ID/hash and explicit confirmation. The server extracts up to five unique canonical PubMed ID/hash reference blocks from the stored appraisal, including the previous saved-appraisal format. It accepts neither arbitrary caller URLs nor chart context. Invalid/ambiguous reference sets require manual source review.

The existing fixed NCBI endpoint, timeouts, response limits, no-redirect policy and shared two-requests-per-second database limiter apply. The response shows the check time, old/new hashes, current source metadata and returned notices. Missing records or provider errors fail closed; a failed retry clears the previous displayed result. Ownership and withdrawal are checked again after the network request. See the existing NCBI operational guidance in [clinical action packages](./clinical-action-packages.md#release-and-privacy-boundaries).

Rechecking leaves saved versions, dates and approvals intact. A changed hash calls for review. An unchanged hash or absent notice cannot establish validity, currency or absence of retraction. Use the library controls for revision, withdrawal and approval. Full text, current guidance and local applicability require separate review.

At initial save, the browser matches comparison excerpts against the retrieved abstract. The server checks field limits, canonical links, unique study IDs and agreement with the saved text. A later source check or renewal retrieves fresh records and matches saved excerpts on the server. The clinician remains responsible for the interpretation. The research tools exclude papers with detected publication notices from AI synthesis, including when the notice appears only in the publication type.

## Privacy, release and operational boundaries

- Apply `0076_research_notebook.sql` using the existing migration runner before deploying this frontend/API pair. It adds two kinds and an immutability trigger to `practice_work_configs`; it creates no new table. Restricted-role RLS, workflow-only writes and account-deletion cascade remain required. Generated database types are unchanged.
- Questions and journal entries are owner-only, including against same-practice peers, with no sharing or patient association. Their dedicated API uses strict request schemas, bounded pagination, idempotent retries and version checks for archive/restore. The generic data API cannot expose or mutate them. Audit metadata contains the operation and kind, not the reflection or question text.
- No-patient-data checkboxes are attestations, not detection or de-identification. Do not enter patient narratives, names, identifiers or identifying dates. Downloads and the clipboard leave the application's access controls; the clinician must protect them. Journal exports are plain text, not spreadsheet formulas.
- Self-reported minutes are not verified attendance or accredited CME/CPD credits. No credit submission, certification, automatic activity timer or accreditor integration is implemented or claimed.
- Static controls have catalog coverage in French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese and Italian. Clinician text, publication text and export provenance are not automatically translated. Native-language and clinical-language acceptance remain outstanding.
- AI research synthesis remains default-off. No paid model calls, live EMR filing, production migration, deployment, release signing, patient recruitment or Ontario qualification are part of this change.

## Verification and usability scope

Synthetic local qualification covers owner isolation, immutable content, stale/altered retries, pagination, future-date rejection, source withdrawal, unchanged approvals after recheck, current snapshot matching and explicit save/review consent. All persistence uses the real local API and restricted PostgreSQL role. Browser tests stub public retrieval/recheck and disabled model capabilities only; backend tests separately exercise recheck authorization and parsing with a stubbed provider response.

The synthetic visit-navigation comparison measures opening the next unfinished review from the closed guide: the previous path uses two navigation clicks; the shortcut uses one. Its test attaches observed timings for diagnosis only, checks allowed read-only requests, and verifies unchanged signed note text and no filing confirmation. These numbers are not clinician time saved, clinical outcomes or evidence of usability in practice. A real clinician task study, keyboard/screen-reader acceptance and device/language qualification are still required before pilot approval.

Final local results: **76 frontend tests**, **41 backend/authorization/database tests**, and **nine Playwright checks** (seven workflows plus two sign-in fixtures) passed. Frontend/server typechecks, schema invariants, generated-type consistency, static SQL checks, the production frontend build and shipped-bundle scope check passed. Changed-file lint had no errors and seven existing warnings in Sidebar/Index. Desktop comparison and 390 px comparison/journal layouts were visually inspected; the mobile tests check that the surrounding content does not overflow. The table scrolls horizontally on narrow screens. CI settings were not changed and hosted execution is not claimed by these local results.
