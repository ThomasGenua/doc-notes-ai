# OpenEvidence-Style Features to Add

OpenEvidence (openevidence.com) is the free clinician-facing tool that answers medical questions with citations from peer-reviewed literature (NEJM, JAMA, Cochrane, guidelines). Clinicians love it for: point-of-care lookup, inline citations, patient-context-aware answers, and landmark-trial summaries.

Your app already has `medical-chat` (general Gemini chat), `clinical-decision-support`, `differential-diagnosis`, and `treatment-suggestions` — all use Lovable AI but **none cite primary literature**. That's the gap.

## Proposed Build: "Evidence" module

A dedicated evidence-lookup surface, plus citation upgrades to the existing AI features.

### 1. Evidence Q&A view (new sidebar entry `evidence`)
- Ask any clinical question ("First-line treatment for HFpEF in CKD stage 4?")
- Answer synthesized with **numbered inline citations** [1][2][3]
- Citation panel on the right with: title, journal, year, authors, PMID, DOI link to PubMed
- "Apply to current patient" — re-runs the query with the open patient's problems/meds/labs as context
- Follow-up questions maintain thread (reuses `chat_conversations` / `chat_messages`)
- Copy-to-note button → drops answer + citations into `patient_notes`

### 2. Landmark trials & guidelines quick-lookup
- Search box that resolves trial acronyms (DAPA-HF, PARADIGM-HF, EMPEROR) and guideline names (KDIGO 2024, GOLD 2025)
- Returns: population, intervention, primary endpoint, NNT, key exclusions, citation

### 3. Citation upgrade for existing AI features
- `differential-diagnosis`, `treatment-suggestions`, `clinical-decision-support` currently return prose. Add a `citations[]` array to each response and render a "Sources" footer.

### 4. Patient-context "Evidence for this patient" button
- On patient chart, one-click: "What does the latest evidence say for this patient's active problems + current meds?" — runs Evidence Q&A pre-loaded with the chart context.

## Technical Notes

- **New edge function** `evidence-search`: Gemini 2.5 Pro with grounded search enabled (Lovable AI Gateway supports Google grounding for citations with real URLs) — returns `{ answer, citations: [{title, source, year, url, snippet}] }`.
- **New table** `evidence_queries` (id, user_id, patient_id nullable, question, answer, citations jsonb, created_at) + RLS + GRANTs, so users can revisit prior lookups.
- Reuse existing `chat_conversations` schema for threaded follow-ups; add `kind='evidence'` discriminator.
- **New view** `src/components/medical/EvidenceView.tsx` lazy-loaded in `Index.tsx`, added to `Sidebar.tsx` (icon: BookOpen).
- **Citation component** `src/components/medical/CitationList.tsx` reused across Evidence, DDx, CDS, Treatment views.
- Update `differential-diagnosis`, `clinical-decision-support`, `treatment-suggestions` prompts to require a `citations` array; update client renderers.
- Mobile: card-stack citation list, collapsible per Core memory rule.

## Scope Question

Two paths — pick one:

**A. Full module (recommended)** — Evidence view + landmark lookup + citation upgrades to the 3 existing AI features + patient-context button. ~1 new table, 1 new edge function, 1 new view, 1 shared component, 3 edge-function prompt updates.

**B. MVP only** — Just the Evidence Q&A view with citations. No landmark lookup, no upgrades to existing features. Fastest to ship.

Reply "A" or "B" (or name specific pieces to include/skip).
