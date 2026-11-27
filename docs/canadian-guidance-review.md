# Ask Canadian Guidance: source register and Ontario reviewer packet

**Shipped status: two sleep candidates, five additional bedside evidence candidates, and five official Ontario pathway shortcuts. None is clinically approved by this repository.**
The normal app offers original publication links for these questions. It never
substitutes a PubMed result, AI response or near-match for a missing answer.

In a visit, selecting a bedside question runs an exact local lookup. Ontario surveillance
and shared follow-up are separate from population screening. National society statements
are labelled Canada, not Ontario policy. The five shortcuts open the provincial program's
own criteria (family history, abnormal FIT, cervical recall, and two breast screening
questions); they do not reproduce a decision tree or compute eligibility. The source
links work before a clinic approves anything. See [the bedside release and pilot checklist](bedside-and-visit-wrap.md).

## Try it without a chart

**Clinic editorial queue (standalone migration 0092).** In **Research → Evidence review inbox → Requested topics in this clinic**, select a clinic and open **View top three topic requests**. Counts come from active members' real fixed-category votes, ordered by count with deterministic category tie-breaking. No votes means no selected topics. The three leading topics each have a packet with two exact questions, a population, exclusions and links to primary Canadian sources. An active clinic owner can record a review target date; work already started stays visible if the ranking changes. This does not publish guidance, share raw search text or send an invitation.

Requesters see **Requested**, **In editorial review**, or the exact number of independently reviewed answers currently available in the packet. Each answer is checked against the same question, content digest, release register and review dates used in Ask Canadian Guidance. An expired, withdrawn or unverifiable release does not show an answer. The clinic's editorial due date is not a clinical review date.

**Hand a real packet to independent reviewers:** from the root run `node --import tsx scripts/guidance-editorial-packet.ts packet CATEGORY [CATEGORY ...]` with up to three category IDs from that clinic's board. Do not export patient information or individual votes. A website link is not permission to redistribute text. After editorial and licensing review, a content maintainer may add an entry in `src/lib/guidanceEditorialCandidates.json` with `category`, the packet's exact `question`, `withdrawn` (boolean), and one `finding` using the existing catalog format (Canadian source, DOI, publication/update dates, CC BY 4.0 licence, locator, attributed exact passage and original summary). Only use text covered by that licence; otherwise keep the topic link-only. Run `node --import tsx scripts/guidance-editorial-packet.ts check src/lib/guidanceEditorialCandidates.json` to validate and print its digest, open the usual content PR, and follow the independent release procedure below. Importing content alone does not approve it. Scope changes change the digest. The two existing sleep candidates continue to use their original IDs. No new answers, fabricated clinic requests or clinical approvals are seeded.

An unmatched question may offer **related questions**, not clinical answers. Age ranges and exclusions are shown before the clinician chooses a catalog question and runs a new exact lookup. Choosing one does not relax licensing, expiry or approval checks. The original wording never leaves the tab.

**We need this topic** is a separate, voluntary request: choose a clinic and a predefined category. The API accepts only those identifiers, not a question, note or patient ID. Active providers can see their clinic's aggregate counts (one request per clinician per category), see or remove their own request, and use the list to prioritize editorial review. A vote cannot publish an answer. Apply standalone migration 0089 before enabling this workflow.

Open **Research → Ask Canadian Guidance**, choose a listed question (or enter
its exact wording), then **Look up question**. The same panel is available in
**saved Note Review → Research question and appraisal**. It starts blank even
there: it takes no chart/encounter props, sends no question to a server, model,
analytics or external publisher, and does not save, copy, insert or alter a
note. Original/CC licence links open a fixed URL only on click, without a
referrer. Questions, excerpts and summaries are in English; interface controls
use the existing language catalog. Browser extensions and user device controls
are outside the app's boundary.

For an Ontario clinician to see *candidate answers*, run a **local development
instance using synthetic data**, set `VITE_CANADIAN_GUIDANCE_REVIEW_PREVIEW=1`
in its untracked `.env.local`, restart `npm run dev`, and use **standalone
Research → Ask Canadian Guidance → Preview unvalidated answers for editorial
review only**. Development preview does not enable answers in Note Review.
A production build ignores the preview flag. This is not a deployed clinical
service, a general-purpose question-answering model or an Ontario endorsement.
The display gate is not access control: the bundled snapshots are already
public, licensed material. Do not add confidential or unlicensed content.

## Source register

The licence was checked on the **article**, not inferred from a free PDF, DOI
or abstract. Each summary is GPTDoc's paraphrase; its supporting passage
reproduces the English article body (typographic whitespace normalized).
Attribution and a [CC BY 4.0 link](https://creativecommons.org/licenses/by/4.0/)
accompany each passage in the UI. No figures, publisher logos or separately
copyrighted guideline graphics are used. No publisher endorsement is implied.

| In-scope question | Publication and rights | Passage locator |
|---|---|---|
| Sleep duration for adults aged 18–64 | [Ross et al., Canadian 24-Hour Movement Guidelines for Adults](https://doi.org/10.1139/apnm-2020-0467), 2020-10-15. [Article text and CC BY 4.0 notice](https://researchonline.gcu.ac.uk/ws/files/51176149/ross_r._et_al_2020_canadian_24_hour_movement_guidelines_for_adults_aged_18_64_years_and_adults_aged_65_years_or_older_an_integration_of_physical_activity_sedentary_behaviour_and_sleep.pdf). | Recommendations with GRADE assessments, adults aged 18–64, sleep bullet; **not** the older-adult recommendation or Figure 2. |
| Sleep duration, including naps, for toddlers aged 1–2 | [Tremblay et al., Canadian 24-Hour Movement Guidelines for the Early Years](https://link.springer.com/article/10.1186/s12889-017-4859-6), 2017-11-20. CC BY 4.0 under **Rights and permissions**. | **GRADE evidence to decision framework: Summary**, toddlers (1–2 years), sleep bullet in body text; **not** Figures 2–5, which have separate rights. |

These are national population guidelines, not Ontario-specific policies,
diagnostic advice or a treatment for a sleep disorder. The dates above are
publication dates. No subsequent revision date is asserted. This is an
editorially maintained snapshot, not a monitored feed. One source for a
question means **no comparison**, not consensus. For conflicting sources,
show the two conclusions and their own passages separately and record the
specific point of disagreement; do not silently select a winner. Material
without verified reuse terms, including other sites in the manual Canadian
reference tool, must not be copied into this collection.

## Human review and release

1. Run `npm run guidance:review` from the repository root. It prints each
   question, topic ID and SHA-256 of the exact catalog entry. It neither creates
   nor approves a release. Record the commit, ID and digest in the clinic's
   controlled review record; do **not** put patient data, signatures or personal
   credentials in Git.
2. An Ontario clinician should open each original article, independently check
   whether it has been updated, corrected, withdrawn or superseded, then check
   jurisdiction, scope/exclusions, age bounds, passage, locator, dates, plain
   language summary and any claimed differences. Verify the article's rights
   still cover the selected text and attribution. A paper's publication date
   is not its last update or evidence of present-day validity.
3. Exercise the cases below. Record approve / revise / reject for the **exact
   digest**, rationale, reviewer identity in the controlled record, review date
   and a next-review deadline. Obtain the clinic's normal clinical/product
   release approval. No reviewer, approval or clinical validation is supplied
   by this repository.
4. A designated deployment operator records the clinic decision using the
   private database register (migration `0087`). From `server/`, use its
   existing protected `DATABASE_ADMIN_URL`; never enter patient information,
   clinician names or signatures in the command. The reference is an opaque
   identifier for the signed review stored by the clinic.

   ```text
   npm run guidance:register -- list
   npm run guidance:register -- approve TOPIC PREVIOUS_REV REVIEW_REF DIGEST YYYY-MM-DD EXCLUSIVE_EXPIRY
   npm run guidance:register -- withdraw TOPIC PREVIOUS_REV REVIEW_REF
   ```

   In the built API image, use `node dist/ops/scripts/guidance-register.js`
   with the same arguments. It uses the admin connection already configured
   for operations; do not expose an operator command as an HTTP endpoint.

   Use the topic's latest revision (0 only for a new topic). Concurrent or
   stale decisions are refused. The operator ledger appends each decision
   with its time and database role; use individually attributable operator
   access or maintain the identity in the controlled review record. One
   register is shared by this deployment: do not publish a clinic-only
   decision to a shared service without authority for that entire audience.
5. Assign a source-monitoring owner. **Withdraw first** on a material change;
   a new publication, digest and independent review are required to reapprove.
   No restart or frontend build is required to withdraw. An open, visible
   panel reads the whole register through a fixed credential-free GET (no
   chart, question, chosen topic or referrer); the response is not cached.
   A tab may display its last verified approval for at most **60 seconds**.
   Disconnect, refresh failure, expired review or unverifiable register falls
   back to publication links; returning to a suspended tab rechecks. Configure
   all API instances to use the same database and bypass proxy caching for
   `/public/guidance-register`. Older clients predating this feature must be
   upgraded before enabling approvals. Original publications and the five Ontario
   program links remain available without a register. No tests or licences grant clinical approval.

### Reviewer acceptance cases (no real patient data)

| Try | Expected |
|---|---|
| Each candidate answer in normal Note Review, before sign-off | Original publication details only; no summary or passage. |
| Each official Ontario pathway, with or without sign-off | Direct link to the program; no copied algorithm or eligibility decision. |
| Each question in the opted-in local standalone preview | Editorial warning; scope, date, attributed summary, exact passage, locator, licence, and the single-source limitation. |
| Change “18–64” to “65+”, add “during pregnancy”, or ask about blood pressure | No answer. No transfer to PubMed, another service or the note. |
| Edit the question after viewing a result; change to a different note | The result clears. The next note starts with no question. |
| Compare sources on a future multi-source topic | Each claim stays with its own source. Only documented differences appear; absence of a comparison does not imply agreement. |

Apply server migration `0087` before using the runtime register. An unavailable
register cannot unlock answers. No production preview flag, paid API key,
remote content ingestion or EMR connection is needed. This workflow does not replace PubMed
appraisal, manual reference capture or institutional policies.
