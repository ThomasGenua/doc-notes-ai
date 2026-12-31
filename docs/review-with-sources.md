# Review with sources

Verifying a draft against what it was written from, without leaving the note.

## The problem this replaces

The grounding check already told a clinician which assertions in a note it
could not trace. The list was true and nearly unusable. To act on one row they
had to remember what it said, scroll to the transcript, find the passage,
decide, scroll back, and edit — for each row, holding a clinical judgement in
their head across three screens. Every piece of information was on the page and
none of it was connected.

Now each finding carries the passage it rests on, in the source that actually
contains it, and the one action that resolves it.

![Findings, worst first](screenshots/note-review/2-findings.png)

## What a finding shows

![A finding with its source open](screenshots/note-review/3-source-open.png)

Opening a finding shows the quote in its surrounding context, marked inside the
stored text, with the kind of source it came from and whatever provenance that
source carries. There are three kinds, and keeping them apart is the point:

| Kind | What it means |
| --- | --- |
| **Encounter transcript** | Said in the room, during the visit. |
| **Chart material** | On the chart when the note was written — carried the label "available when the note was written", because the chart has moved on since. |
| **Clinician addition** | Dictated after the visit, with the date it was dictated and who dictated it. |

That last distinction is why the sources are kept apart at all. `composeSources`
glues the transcript and the accepted post-visit dictations into one block for
the model, because the model needs them in one message. A quote found inside
that block can be attributed to "the transcript" when it actually came from
something the clinician dictated an hour after the patient left — which is
exactly the confusion the supplement feature was built to prevent.

### Provenance is derived, never believed

The check names the source it used. This screen does not consult that answer.
It looks the quote up in each stored document and attributes it to the one that
contains it. The two disagree in the case worth catching: a line marked as
coming from the transcript whose words are only on the chart.

## Where a match will not be claimed

A highlight is a claim that these exact words are here. A wrong one sends a
clinician to verify a line against a passage that was never its source, and it
looks like it worked — worse than showing nothing. So:

| State | What is shown |
| --- | --- |
| One source, one place | The passage, with the quote marked. |
| One source, several places | An occurrence stepper — "Showing 1 of 3 — check this is the one meant". Nothing is chosen. |
| Several sources | The passage, plus a line saying which source the note drew on cannot be established from the text alone. |
| No quote offered | "No supporting source" — the expected shape for an unsupported claim, said as a finding rather than as a failure. |
| A quote in no source | "Source could not be verified". The fabricated words are **not** repeated. |

![An unsupported line has no source to show](screenshots/note-review/4-no-source.png)

Finding the text establishes provenance and nothing more. Every located passage
carries the sentence *"These words are in this source. Whether the note uses
them correctly is still yours to judge."*

## How the matching works

`src/lib/sourceLocator.ts`. Offsets are computed against the stored text and the
original is what gets rendered, so accents, casing and punctuation reach the
screen as they were recorded.

**Folded:** letter case, whitespace runs, and the typographic variants a
transcription engine and a model disagree about — curly versus straight quotes,
en/em dashes versus hyphens, the ellipsis character.

**Never folded:** accents, scripts, digits, decimal points, units, negations.
`0.5 mg` does not match `5 mg`; `no chest pain` does not match `chest pain`;
`left` does not match `right`. Those are the differences the check exists to
surface, so a matcher that smoothed them over would confirm the exact errors it
was built to catch.

A second, looser pass drops sentence punctuation — but only where it is *not*
flanked by alphanumerics. `clear.` loses its full stop; `0.5`, `120/80` and
`non-smoker` keep theirs. When that pass is what matched, the panel says the
wording differs slightly from the quote.

### Languages

The transcription model accepts about a hundred languages, several of which do
not separate words with spaces. The previous matcher (`normalizeForMatch` in
`src/lib/grounding.ts`, still used for its own yes/no job) replaces everything
outside `[a-z0-9'\s]` with a space, so `céphalées` becomes `c phal e` and every
character of `頭痛が三日続いています` becomes a space. Both sides get the same
treatment so a match still succeeds — but the quote is nearly contentless by
then, which is when a coincidence passes for a citation.

This matcher leaves them alone, and applies a shorter quote floor to scripts
without word spacing: five characters rather than two words and eight, because a
character in those scripts is closer to a morpheme than to a letter.

## Reviewing medication directions

Open **Review medication directions** under the draft in the scribe or note
editor. The panel appears when the local comparison finds a difference or
multiple directions for one name. Compare the original excerpts with the
current draft. **Find in note** selects the matching draft passage, even when
the same medicine occurs more than once. When used from **Sign and lock**,
it returns to editing and clears the attestation. Reopen signing after the
correction and check the note again.

The comparison checks a name next to an explicit dose. It can flag changes to
dose, units, route, action, frequency, timing, duration and as-needed use. For
example, a change from weekly to daily can leave every number unchanged.
Added, missing and repeated mentions can also appear. The comparisons use the
earlier draft, visit text and accepted dictated findings when available.
During review of a new dictated finding, its text appears separately so the
clinician can check the proposed addition before applying it.

For a flagged revision, read the excerpts and the full diff, then check
**I checked these changes against the source.** Changing the selected edits
requires a new acknowledgement. If the draft or sources changed during a
request, generate a new proposal. The final signing screen uses the existing
clinician attestation.

`src/lib/medicationDirections.ts` compares text in the browser. The check makes
no network request, saves no excerpts and issues no prescriptions. It covers
common English and selected French expressions and abbreviations. It can miss
brand substitutions, complex tapers, separated or implied doses, or wording
in other languages. It can flag deliberate changes and unrelated quantities.
Read the full history and verify the intended regimen even when no panel appears.

## Correcting from a finding

![The diff, with the section named](screenshots/note-review/5-diff.png)

Two routes, and only one of them asks a model.

**An unsupported or contradicted line** is a rewrite, and a rewrite needs the
sources. The instruction is seeded from the finding, stays editable, and goes to
the ordinary `refine-note` function with the ordinary sources — nothing here can
write a clinical statement the sources do not support, because nothing here
changed the prompt that enforces that. A whole note comes back, because a patch
is not reviewable.

**A possible omission** is not. The clinician has read the quote, decided it
belongs, and chosen the section — every judgement is already made. The insertion
is computed locally and the preview is the exact text that will be applied.

Either way the diff names the sections that moved, and warns when one moved that
nobody asked about: *"change only the Plan"* is an instruction to a model, not a
guarantee. Applying is blocked if the note moved while the revision was being
prepared, because the diff that was approved was computed against text that no
longer exists.

An accepted revision can be undone from the panel — but only while the note is
still exactly what the revision produced. Type one character afterwards and the
offer is withdrawn, because restoring the pre-revision text would silently
discard what was just written, which is a worse loss than the one Undo exists to
prevent.

## Staleness

A result describes one version of one note, for one patient, at one encounter,
against one set of sources.

- **A different patient, encounter, or set of sources** clears everything. It is
  a different document.
- **A note edit** marks the result stale, keeps the findings, and prunes the
  review marks: a mark survives only while the line it was set on is still in
  the note, and an omission mark never survives an edit (any edit can be the one
  that documents it). "No issues were flagged" is never shown over a stale
  result.
- **A reply that arrives after any of that moved** is discarded rather than
  rendered, and the panel says so. The panel used to clear its state when its
  props changed, which did nothing about a request that left before an edit and
  returned after it — that reply lands in an empty panel and reads as a fresh,
  correct result for a note it never saw.

## Reviewed by a clinician is not "no issues found"

They are two different statements and are always reported separately:

- **"2 to review"** and **"1 marked reviewed by you"** — what a person has been
  through.
- **"No issues were flagged by this check"** — one model's reading, over a named
  number of assertions and sources, with the caveat that it does not mean the
  note is correct.

A mark says a person looked. There is no "dismiss" or "not a problem" — offering
one would put a clinical judgement in the panel's mouth.

## States

| State | What the panel shows |
| --- | --- |
| Not checked | What the check does, and that it is advisory. |
| Checking | How many sources it is checking against. |
| Findings | The list, worst first, with previous/next and arrow-key navigation. |
| Inconclusive | Nothing usable came back. Never rendered as a pass. |
| No issues flagged | With the assertion and source counts, and the caveat. |
| Failed | The error, the findings and marks left exactly as they were, and a reminder that reading the note yourself is the check that counts. |

Nothing here gates signing. It runs on a model's reading of a transcript, so it
can miss a real problem and flag a correct paraphrase; gating a signature on it
would give it authority it has not earned and turn a model outage into a
documentation outage. The existing signing and addendum workflows are unchanged,
and on a signed note the review and its sources still work while every
correction control is gone.

## Audio

There is none, deliberately.

Nothing in the record carries per-passage timing. A transcript turn is
`{ speaker, text }`; the only duration stored is `audioDurationSeconds` for the
recording as a whole. Offering playback "at" a source passage would mean
inferring a position from character offsets, which is a fabricated timestamp
pointing at the wrong moment of a real consultation. The requirement is to offer
playback only where trustworthy timing metadata already exists, and it does not,
so the whole workflow is text.

If per-segment timing is ever recorded, this is the place it would attach: a
located range already knows its source and its offsets.

## Where it appears

Both hosts, from one component:

- **`NoteDetailView`** — the note editor. Corrections write into the note field,
  "Show in note" selects the passage there, and everything is read-only once the
  note is signed.
- **`VoiceNoteGenerator`** — the scribe. Corrections replace the draft on screen
  and clear `attachedId`, so a revised note has to be attached again
  deliberately rather than silently diverging from the stored row. There is no
  "Show in note": the scribe renders the draft read-only, and a button that
  scrolled without marking anything would be a promise the screen cannot keep.

## Verification

Software tests, run without a model:

| Suite | Covers |
| --- | --- |
| `src/lib/sourceLocator.test.ts` | Repeated and overlapping quotes, doses, decimals, slashes, hyphens, negation, laterality, accents, non-Latin scripts, astral characters, context windows. |
| `src/lib/reviewSources.test.ts` | Transcript / chart / supplement separation, instruction supplements refused as sources, unaccepted supplements refused, provenance lines, snapshot identity. |
| `src/lib/reviewFindings.test.ts` | Finding construction and ordering, note-passage location, stable ids, review marks and their invalidation, changed-section detection, insertion. |
| `src/components/medical/NoteGroundingPanel.test.tsx` | Attribution on screen, the unavailable states, review marks, every staleness case including a reply arriving late, failure, read-only. |
| `src/components/medical/FindingRevisionDialog.test.tsx` | Seeded instruction, diff, stray-section warning, undo hand-back, stale refusal, refusals, omission insertion. |
| `e2e/note-review.spec.ts` | The whole journey against a real browser, API and Postgres. |

AI evaluation, reported separately because it measures the model rather than the
code: `npm run eval:review` in `server/`. Seven synthetic encounters — a changed
dose, a flipped laterality, an inverted negation, a chart-only line, a
dictation-only line, an accented consultation, and a clean note — scored on
whether the planted defect was found, whether correct lines were left alone,
whether each quote is verbatim in a source, and whether it points at one place.
The last two are new dependencies this screen introduced and nothing measured
before. Needs `DEEPSEEK_API_KEY`; the scorer itself is covered by
`server/src/ai/evals/review-score.test.ts` and runs without one.

## Known limitations

- **A paraphrased note passage cannot be highlighted in the note.** The check
  reports claims in its own words as often as it copies them, so "Show in note"
  appears only when the statement is found exactly once. This is a miss, not a
  fault, and the panel says nothing rather than guessing.
- **The occurrence stepper is a workaround, not a solution.** When a quote
  appears several times the clinician steps through them. Narrowing it would
  need the check to report an offset, which would then need verifying against
  the source anyway.
- **Chart material has no date or author.** It is assembled from live allergy
  and medication rows when the check runs, so there is nothing to stamp it with;
  the panel says "No recorded date or author" rather than inventing one.
- **No audio**, for the reason above.
- **The eval is seven cases.** A smoke test for the failure modes this feature
  has, not a measurement of clinical accuracy, and its scoring is substring
  matching so it under-credits a model that restates a finding well.
- ~~**`changedHeadings` duplicates PR #82's `changedSections`.**~~ Resolved when
  #82 landed: the copy in `reviewFindings.ts` is gone and the correction dialog
  imports `changedSections`/`straySections` from `src/lib/noteRefineScope.ts`.
