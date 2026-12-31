# Post-visit dictation

A clinician remembers the examination they did not narrate, or the result that
arrived after the patient left. Until this, the choices were to retype the note
by hand or to re-record — and re-recording replaces the transcript of a
consultation that has already happened, losing the encounter to gain a
sentence.

## The distinction the whole feature rests on

Dictation after a visit is two different things wearing the same voice:

| What was said | What it is |
| --- | --- |
| "chest is clear, no added sounds" | a clinical **finding** |
| "move the differential into the plan" | an **instruction** about the document |

They must not be treated alike, and the difference is not audible.

A **finding** is source material. The note may assert it, and it is composed
into the sources the grounding check reads.

An **instruction** says how to write, never what is true. Nothing in it may
become a clinical claim. Admitting one as a source would let *"say the chest was
clear"* become evidence that the chest was clear — and the grounding check would
then confirm the note against the request to write it.

**The classification is the clinician's.** `guessKind` reads imperative openings
and nothing more; it seeds the control and decides nothing. Once the clinician
touches the control it stops following the text, so the classification cannot
change under them while they keep typing. It is deliberately weak: *"add that
the chest was clear"* is an instruction by that reading and a finding by any
sensible one, which is exactly why a person decides it.

## The workflow

Open a saved draft note → **Dictate an addition** → speak or type → classify →
aim it at a section → generate → read the diff → apply.

**Dictation lands in a box the clinician can correct**, never straight into the
note. Transcription is wrong often enough that an uncorrected supplement is a
clinical risk of its own. (The note editor's older behaviour — dictation
appended directly to the note body — is untouched and remains available.)

**The row is written when the dictation is recorded, not when it is accepted.**
A supplement that was dictated and then discarded stays on the record with
`applied_at` null, so *"I dictated that and it did not take"* has an answer. A
generation failure leaves a record. Retrying in the same dialog reuses it
only for the same clinician, patient, note, text, classification and target
section. Editing the addition after **Back** creates a separate entry when
the clinician generates another proposal.

**Check flagged changes against the source before applying.** For a
[medication direction difference](review-with-sources.md#reviewing-medication-directions),
review the original wording and the proposed note side by side. A dictated
finding can be evidence. An instruction to edit cannot.

**Accepting stamps `applied_at`.** The update must return the recorded entry
for this clinician and note. A failed or unmatched update leaves the draft
untouched. If the note or source changes during the request, the editor
refuses the stale proposal.

**Nothing reaches the note until a diff is read and accepted**, and applying only
puts the text in the editor. The clinician still saves, which keeps a dictated
addition on the same footing as anything else they type.

## What is refused

- **A contradiction is reported, never resolved.** If the dictation disagrees
  with what the note already says, the model is told to make the addition and
  add a final `CONTRADICTS:` line naming both sides. That line is lifted out
  above the diff before the text is shown, so a clash cannot be filed into the
  chart as clinical content.
- **A note that moved under the request refuses the apply.** Generation is slow
  enough to keep typing through, and the proposal describes the note as it was
  when the request left. Applying it would discard what was typed in between,
  and that loss would not appear in the diff that was approved — because the
  diff was computed against a note that no longer exists.
- **A signed note takes an addendum, not a supplement.** Refused by a database
  trigger, not by hiding a button: a hidden button is not a control. The
  addendum workflow records a reason and leaves the signed text intact.
- **A supplement cannot belong to a different patient than its note.** Enforced
  by a trigger, because nothing in the client can prevent it — a stale prop, a
  re-render mid-save, or a second tab is enough.
- **A supplement is immutable once recorded.** Only `applied_at` may change. The
  body and the kind are what the clinician said and how they classified it;
  letting those change afterwards would make the stored source disagree with the
  note built from it. There is no delete: the cancelled case is
  `applied_at IS NULL`, not absence.

## Invention is the failure mode this feature has

A dictated examination sits in a shape a model knows how to finish. *"Swelling
over the lateral malleolus"* invites range of movement, neurovascular status, and
the joint above and below — every one a normal finding nobody examined. That is
the specific way this feature could put fiction into a chart, so the prohibition
is stated at the top of the prompt and repeated against the section boundary,
which is where it fails: the way a model overruns a section is by filling in what
it thinks belongs there.

The prompt also requires that every section other than the target come back
character for character.

That requirement is checked, not assumed. The review step compares the note
section by section (`changedSections` in `src/lib/noteRefineScope.ts`, on
whitespace-normalised text so a re-wrapped paragraph does not count) and names
what moved above the diff. Aimed at one section, any other section that changed
is a warning: "Requested section: Objective. Other changed sections: Plan." Aimed
at nowhere in particular, the sections it touched are listed. Neither blocks
Apply; the diff is still the clinician's to approve, and the names say where to
read it.

## Grounding

Accepted findings are composed into the sources the grounding check reads, each
under a heading naming it as a later addition with its timestamp. Without that,
the check reports everything dictated after the visit as unsupported — flagging
the note for containing exactly what the clinician added on purpose. With it,
and without the labelling, a supplement would read as something said in the room.

Only accepted findings. A supplement still awaiting review has not been agreed to
by anyone, and instructions are never sources at all.

## Validation

Software tests, all synthetic data, reported separately from model evaluation.

- `src/lib/noteSupplement.test.ts` — the fact/instruction split, `composeSources`
  labelling and filtering, contradiction extraction, staleness.
- `src/components/medical/DictationSupplementDialog.test.tsx` — the guess is a
  seed and the clinician's choice is what is sent; the choice survives further
  typing; the dictation is recorded before generation and not recorded twice on
  retry; a contradiction is lifted above the diff; nothing applies until
  accepted; a moved note blocks the apply; a failed stamp applies nothing.
- `server/src/ai/supplement.test.ts` — the prompt's shape and the
  no-invention clause on every path.
- `server/src/authz/note-supplements.test.ts` — against Postgres as the ordinary
  API role: patient identity, signed-note refusal, immutability, isolation.
- `server/src/ai/evals/supplement-score.test.ts` — the eval scorer itself,
  including that reflowed whitespace is not counted as a stray edit.

**Model evaluation is separate.** `npm run eval:supplement` scores six invented
encounters against a real gateway: completing an examination nobody performed,
writing an instruction as a finding, hardening a hedge, inventing a measurement,
losing a pertinent negative from another section, and resolving a contradiction
silently. It needs `DEEPSEEK_API_KEY` and exits 2 saying so rather than
scoring against a fake gateway.

## End-to-end coverage

`e2e/post-visit-dictation.spec.ts` drafts a note in the scribe, attaches it,
and dictates two additions from the note screen against the stub gateway
(`supplementedNote` in `e2e/stub-gateway.mjs`, which puts the dictated words
verbatim into the named section). One also changes Plan and must be named
above the diff, then discarded without touching the note; the other is
applied, saved, and read back after a reload. Another case introduces different
directions for the same dose. It exercises the required check, opens signing
and selects the exact draft passage for correction without signing.

## Known limitations

- **`src/lib/dictationFixture.ts` is a fixture, not a screen.** The synthetic
  encounter it holds is used by the docs and by hand; nothing renders it.
