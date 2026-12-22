# Finish my day

Every encounter that is not finished, and the one thing each needs next.

A solo clinician has nobody else to notice that a visit was never documented,
that a recording was interrupted, that autosaved edits were never reconciled,
or that a signed note never reached the EMR. Each of those is invisible on the
screen where it happened, and none of them announce themselves.

![Outstanding encounters](screenshots/finish-day/1-outstanding.png)

## What it covers

| Outstanding | Shown as | Next action |
| --- | --- | --- |
| A recording written to moments ago | Recording may still be running | Open the encounter |
| An interrupted recording with audio | Recording interrupted | Recover recording |
| An artefact not linked to a visit, where a candidate visit exists | Encounter link unresolved | Resolve encounter link |
| Autosaved edits never reconciled | Saved edits not reviewed | Review saved edits |
| A visit the patient attended, with nothing documenting it | No note yet | Start the note |
| A draft that was never signed | Note not signed | Continue note |
| A signed note the ledger has not confirmed | Not confirmed in the EMR | Record EMR handoff |
| A recording that captured nothing | Recording captured nothing | Open the encounter |
| Audio past its recovery window or purged | Recording no longer available | Open the encounter, or **Acknowledge** it once |

A rejected note does not close the visit it came from: the encounter returns as
undocumented, marked *Previous note rejected*.

Open referral letters and work or school notes are listed under **Unsaved letters**.
Drafts updated today are separate from drafts updated on earlier days. A draft
that was started from a note says so. The list does not include that note or
the letter. That list is not part of "Documentation caught up". Opening a draft
does not save it or send it. A failed read says the list could not be checked.
When more than fifty open drafts exist, the list says it may be incomplete.

Autosaved edits count only while the note can still be edited. A draft row left
behind by a note that has since been signed is stale, not unfinished, and is
ignored.

A note that was started and never saved is not listed here, because there is no
note yet. Its text is kept as it is typed (`new_note_drafts`, migration 0142), so
an idle sign-out, a crash or a closed laptop does not take it. The notes list
says so above the first note, and New Note offers it back. It is on no chart
until the clinician saves it, and the kept text is removed as soon as they do.

Cancelled and no-show appointments are not chased — there is nothing to
document. Neither are `scheduled` and `confirmed` ones: the patient may not
have arrived.

## Grouping is by explicit link only

A recording, an autosaved draft, a note and a handoff can all belong to one
encounter. They are joined **only through a foreign key one of them actually
carries** — `patient_notes.appointment_id`, `encounter_recordings.appointment_id`,
`note_drafts.note_id`, `emr_handoffs.note_id`.

The predecessor matched an unlinked note to an appointment by patient and
clinic day, greedily, in time order. That is a guess, and its failure is
silent: with two visits by one patient in a day — a morning appointment and an
afternoon call-back — the note attaches to the wrong one and **both** look
documented.

So an unlinked artefact whose patient also has an undocumented visit that day
is reported as **a link to resolve**, not merged into it. Two rows, both true,
and one action that fixes both.

A walk-in is different and is treated differently: an unlinked note for a
patient with no candidate visit that day is simply a walk-in, and is not
flagged.

**Nothing infers completion from content.** `WorklistView` once defined
"unsigned" as `treatment_plan IS NULL`, so a signed note with no plan was
listed as unsigned and an unsigned draft with a plan was invisible. Status is
the only thing consulted.

## Recording states are distinguished, not collapsed

Four states, because the right response differs and "unfinished recording"
would get all four dismissed together:

- **Possibly still running.** Written to within the last 3 minutes — the
  recorder flushes every 30 seconds, so this is more likely a second tab than
  an abandonment. Nothing is claimed, and recovery is not offered.
- **Interrupted, recoverable.** Audio was captured and the recording stopped
  without being attached. The row shows how much was captured and **when
  recovery stops being offered** (36 hours after the last write).
- **Captured nothing.** The microphone was opened and closed. There is nothing
  to recover, and saying so stops the clinician learning to dismiss the prompt.
- **No longer available.** Past the recovery window, or removed by the
  retention purge. Nothing in the scribe can recover or discard it (it only
  offers those for a live recording), so it used to be reported forever. It now
  leaves the list in one of two ways: it drops off by itself once the visit it
  belonged to has a note, and otherwise the clinician presses **Acknowledge**,
  once. The acknowledgement is stored on the recording
  (`encounter_recordings.expiry_acknowledged_at`, which the database only
  accepts on an expired recording) and the row is never asked for again.

A row with an unparseable or future timestamp is treated as *possibly still
running*, never as recoverable — claiming audio that may still be live is the
worse error.

**Retention is respected, not extended.** This screen reads
`encounter_recordings` and reports what it finds. Its one write is the
acknowledgement above, on a recording that has already expired. It does not
re-open a purged row, does not start recovery automatically, and does not touch
a live, claimed or discarded recording.

## "All caught up" is a claim, and it is only made when it is true

It is the sentence a clinician acts on by going home. It is shown only when
**every source was read and every source was read to the end**.

- A source that could not be read replaces the list with a named failure and
  *"Nothing here has been ruled out. Do not treat this as a clear day."*
- A source that hit its page limit shows *"Nothing outstanding in what was
  checked"* plus which lists were cut short, and a **Load more**. Because only
  unfinished work is read, a page is full only when that much work really is
  unfinished — a long history of finished visits no longer fills it.

It also says what it covers: documentation and EMR handoffs checked by this
screen — not referrals, results or messages, which live elsewhere.

**Filing is separate from copying.** Recording an export *attempt* is
downloading or copying. The row stays outstanding until the ledger carries
`export_confirmed`.

![Signed but not filed](screenshots/finish-day/3-awaiting-handoff.png)

## Opening a row opens a record, and does nothing else

No row signs a note, discards audio, completes an encounter or confirms an
export. Each is navigation, preserving patient and encounter identity (the
**Acknowledge** button beside an expired-recording row is separate from opening
the row, and is the only thing on the screen that writes):

- a note → the note;
- a visit with no note → the scribe, bound to that appointment and patient;
- a recording linked to neither → that patient's chart, where recovery is
  offered.

A patient who has been archived since is not opened on a guess — the clinician
is left where they were.

## Scope, queries and cost

**Status, not age.** The predecessor read notes from the last 30 days. An
unsigned note from three months ago is the one most likely to have been
forgotten, and it was the one guaranteed to be invisible. The first-page
queries filter on status with no lower date bound; what bounds them is a page
size, and running out of page is reported rather than absorbed.

**Only unfinished work is read.** The first version read every visit and every
note the clinician had ever written, a page of each, and joined them in the
browser. The pages did not line up, so after about a hundred of either the
"cut short" banner was permanent and a documented visit whose note fell outside
its page was reported as *No note yet* — which invites a duplicate. It now asks
for the unfinished directly:

| Question | Filter |
| --- | --- |
| Visits with nothing documenting them | visit happened, `documenting_note_id IS NULL` |
| Notes not signed | status `draft`, `transcript_pending`, `soap_pending` |
| Signed notes not confirmed in the EMR | ledger row with status other than `export_confirmed` |
| Recordings needing action | status `recording`, or `expired` and not acknowledged |

`appointments.documenting_note_id` is the newest non-rejected note filed against
a visit. It is kept by triggers on `patient_notes` (a note filed, re-filed,
signed, rejected or removed) and recomputed by a trigger on `appointments`, so a
client write to it is ignored; migration `0027` fills it for existing visits.

The signed-note question rests on one rule: every signed note has a row in the
EMR ledger. The sign trigger keeps it, and migration `0027` re-establishes it for
any signed note that lacks one, so a note cannot fall out of the list by having
no row to be unconfirmed.

What the classifier needs around those rows is then read **by id, in batches of
100**: the notes filed against those visits (a rejected one is why a visit is
undocumented), the same patients' notes that are filed against no visit on those
days (so a *link to resolve* can still be told from a walk-in), the visits the
notes and recordings point at (a documented visit arrives as context, marked
documented, and is never called *No note yet*), the autosaved edits of unsigned
notes only, the ledger status of signed notes, and — only when a recording's
patient is not already named — patient names. An empty list is never queried.

**A fixed number of queries, whatever the list length.** Four first-page
questions, then at most one query per kind of follow-up per hundred ids. The
obvious shape, asking per row whether it has a note, a draft, a recording and a
handoff, is four round trips per row on a screen opened by someone already
tired.

**Indexes**, each partial to the rows the screen can ask about:

| Index | Covers |
| --- | --- |
| `idx_appointments_undocumented_visits` | visits that happened with no documenting note |
| `idx_patient_notes_physician_unsigned` | notes not signed |
| `idx_emr_handoffs_physician_unconfirmed` | signed notes without a confirmed handoff |
| `idx_encounter_recordings_needing_action` | recordings live, or expired and unacknowledged |

They replace scans that also walked every finished row
(`20260906010000_finish-day-indexes.sql` indexed the whole open-and-finished
range; the recordings index it added is dropped in favour of the narrower one).

**Access is enforced on the server.** Every query runs under row-level security
as the ordinary application role; the `physician_id` filter is a narrowing, not
the control.

## Usability

Clinic-local dates throughout, via the existing timezone helpers. Filters for
**today**, **carried over**, and each unfinished stage, held by the parent so
they survive opening a note and coming back. Group titles are real headings.
Rows are a roving tabindex: arrow keys move, Home and End jump, Enter opens —
at the end of a day this list can be long, and tabbing through forty rows is
not navigation.

![Filters preserved](screenshots/finish-day/5-filter-preserved.png)

## Validation

Software tests, all synthetic data.

- `src/lib/finishDay.test.ts` — the classifier: grouping by explicit link,
  two visits for one patient in a day, walk-ins versus ambiguity, rejected
  notes, cancelled and no-show visits, all four recording states, unsigned
  notes far outside any date window, autosaved edits (and their being ignored
  once the note is signed), a visit documented by a note that is not among the
  rows, expired recordings (acknowledged, dropped once the visit has a note),
  handoff confirmation versus attempt, ordering and counting.
- `src/hooks/useFinishDay.test.tsx` — what the hook asks for: only unfinished
  work, ids in batches of 100 (never more), autosaved edits for unsigned notes
  only and never their text, the reads that keep a *link to resolve*
  possible, completeness, and the acknowledgement's filters.
- `src/components/medical/DayCloseoutView.test.tsx` — the screen, against an
  in-memory data API that honours the filters it is sent
  (`src/hooks/finishDayFakeDb.ts`): a clean day claimed only when earned —
  including with hundreds of finished visits behind it — each source's failure
  named, a truncated page never passed off as clear, late answers dropped, a
  changed account, filters, keyboard navigation, patient-name resolution, that
  finishing one item clears only that row, and the Acknowledge button.
- `server/src/authz/finish-day.test.ts` — against Postgres as the ordinary
  API role: a clinician sees only their own recordings, drafts, notes and
  visits; a direct read by key is refused; one clinician cannot claim another's
  recording.
- `server/src/authz/clinic-day-0027.test.ts` — against Postgres: the
  documenting-note column follows the notes on a visit (newest non-rejected,
  falling back when one is rejected, moving with a re-filed note, ignoring a
  client write), and an expired recording can be acknowledged once and only
  while expired.
- `e2e/finish-day.spec.ts` — the walkthrough below.

### End-to-end walkthrough

Two tests, because one leg needs object storage.

**Verified here:** two patients seen and undocumented → the screen finds both →
the row opens the scribe bound to that appointment → note generated and
attached → the row becomes *Note not signed* while the other stays *No note
yet* → signed → becomes *Not confirmed in the EMR* → an export attempt leaves
it outstanding → confirmation clears it → the other patient is still listed,
and the filter survives opening a note.

![One cleared](screenshots/finish-day/4-one-cleared.png)

**Not covered end to end:** the interrupted-recording chain. `VoiceNoteGenerator`
opens the `encounter_recordings` row on the **first flush** rather than when the
microphone opens — deliberately, so a tap of Record that captures nothing leaves
no row to prompt about later — and a flush writes to the clinical bucket. This
environment has no object store and none can be installed (no Docker daemon; the
MinIO download is blocked by the network policy), so no row is ever created and
there is nothing for the screen to find.

An end-to-end test for that chain was written and twice failed for reasons I had
predicted wrongly, so it was removed rather than pushed unverified. The recording
states are covered where they can be asserted instead: every transition in
`finishDay.test.ts`, and the rendering, expiry and routing of a recoverable row
in `DayCloseoutView.test.tsx`. Closing this gap needs a fixture that creates a
recording row with segment keys directly, which is a change to the seed rather
than to this screen.

## Known coverage limitations

- **The interrupted-recording chain has no end-to-end test**, as above. Its
  states are unit-covered; the browser chain is not.
- **Pagination is per source and reported, not exhaustive.** With more than a
  page of *outstanding* work the screen says which lists were cut short and
  offers to read further. It does not promise to have seen everything in one
  pass — it promises never to claim it has. Finished work no longer counts
  towards the page, so a long history cannot cause it.
- **Ambiguity is flagged, not resolved.** "Resolve encounter link" opens the
  record; the link itself is corrected by the clinician.
- **A recording carries no note reference**, so a recording and a note that
  belong to the same walk-in encounter, with neither carrying an appointment,
  stay separate rows. There is no explicit link to join them on, and guessing
  is the failure this screen was rebuilt to avoid.
- **`recording-active` is a 3-minute heuristic** on `updated_at`, not a
  liveness check. There is no session registry to ask.
