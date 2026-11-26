# French clinical starter notes: review record

Status: **not approved.** `TEMPLATES_FR_APPROVED` in `src/lib/visitTemplates.ts`
is `false`, so the note screen keeps offering the English starter bodies even
when the interface language is French. This file records what review is needed
and what flips the flag.

## Reviewer

None yet. No named clinician has reviewed the French starter bodies, so there is
no reviewer signature to record. A review is not a translation check: it is one
clinician accepting each French starter as a note they would sign their name to
after filling the blanks.

## Date

Prepared 2026-11-26. The approval date is the date the named reviewer signs
below; it is deliberately not filled in advance.

## What was reviewed

- `VISIT_TEMPLATES_FR` in `src/lib/visitTemplates.ts`: the five visit types
  (`annual`, `follow-up`, `acute`, `mental-health`, `prenatal`) and their French
  section headings (`SUBJECTIF`, `OBJECTIF`, `SÉCURITÉ`, `ÉVALUATION`, `PLAN`).
- The structural rule, held by `visitTemplates.test.ts`: every clinician-supplied
  field is a `***` blank, no finding, normal exam, denial or action taken is
  pre-filled, and a note started from a French starter cannot be signed until
  each blank is filled or deleted.
- The French names and descriptions in `visitTemplateMessages.ts`, which are
  already shown in the picker in every interface language.
- Quebec clinical vocabulary in the body: `rendez-vous`, `note clinique`,
  `suivi`, `signes vitaux`, `TA`/`FC`/`FR`/`T°`, `consignes de retour`,
  `âge gestationnel`, `méthode de datation`.

Not reviewed and out of scope: the note text a clinician writes after starting
from a starter, any worksheet or patient handout, and the English starter
bodies themselves. Automatic pre-chart drafts built from portal intake
(`preChart.ts`) also keep the English starter body; a reviewed French body
would need a separate change there before it could be used.

## Standing caveat

These bodies are translation aids, not validated clinical content. They do not
make the app a validated multilingual documentation system, they are not
patient-facing material, and they do not replace a qualified interpreter or a
clinician's own review of the note they sign. The interface translation remains
an implementation draft.

## How the flag flips

1. A named clinician reviews every French starter in `VISIT_TEMPLATES_FR` and
   the French labels in `visitTemplateMessages.ts`, and either accepts them or
   requests changes.
2. Record the reviewer's name and the review date in this file, with any
   conditions (for example, a province-specific wording change).
3. Set `TEMPLATES_FR_APPROVED = true` in the same commit that records the
   review, and run the visit-template tests. No code change may flip it on its
   own: the constant exists so a translation milestone cannot silently become a
   clinical claim.

If a later edit changes a French body, the flag returns to `false` until the
changed body is reviewed again.
