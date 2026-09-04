# One encounter, one patient

The pilot's central promise is that what was said in a room becomes a signed
note on the right chart. Every step between those two — consent, recording,
transcription, diarization, coding, generation, storage, the appointment link —
carries a patient identity, and the product is only trustworthy if they are all
the same one.

## The invariant

For any encounter:

    encounter patient
      = the patient consent was given for
      = the patient the audio was captured for
      = the patient the note is filed to
      = the patient the appointment belongs to, when there is one

"When there is one" matters. A walk-in has no appointment, and a note with no
appointment is ordinary. **Absent is not disagreement**; only disagreement is a
violation. Refusing absence would block documenting anyone who was not on the
schedule.

## Where it is enforced

| Layer | What it stops |
|---|---|
| `src/lib/encounterIdentity.ts` | States the rule once, so the screen and the tests agree on what it is |
| `VoiceNoteGenerator` | No consent without a patient; no microphone without consent; the patient is fixed once anything is captured; consent is withdrawn when the patient changes |
| `enforce_encounter_patient_identity()` | Refuses any `patient_notes` or `encounter_recordings` row whose appointment belongs to a different patient — on INSERT **and** UPDATE |

The database trigger is the one that matters most, because the application is
not the only writer: the API, migrations, fix-up scripts and future features
all reach these tables, and each would otherwise have to remember.

## Threat cases

Each of these is a test.

**Consent follows the patient.** Choose Ada, tick consent — it is recorded
against Ada's chart — then move the picker to Ben before recording. A boolean
stays true. Ben is then recorded under a consent he never gave, while Ada's
chart holds the record of giving it.
*Closed by:* consent stores the patient it was given for, so coverage is
derived rather than reset by an event. An event handler must be wired to every
path that can change the patient, and the one that gets forgotten fails
silently, in the direction of proceeding.

**A transcript is reassigned mid-encounter.** The picker moves after words have
been captured, and the transcript follows to the new chart.
*Closed by:* the patient is fixed once `isListening`, a transcript, or retained
audio exists.

**A failed recording is retried under a different patient.** Transcription
fails, the encounter is pointed elsewhere, and the retained samples are sent
again with the new patient's id.
*Closed by:* the same lock — retained audio counts as started — and by
releasing an encounter discarding the audio rather than carrying it.

**A note is filed against another patient's visit.** `appointment_id` and
`patient_id` are two independent foreign keys; nothing said they had to name
the same person. The visit that gets marked complete, the EMR export, and what
a reviewer reads are all then wrong.
*Closed by:* the trigger, on insert and on update.

**An encounter is deliberately moved between charts.** Legitimate — the
clinician opened the wrong visit — but it must not be silent.
*Closed by:* release is offered only before anything is captured, discards any
open recording and its segments, withdraws consent by construction, and writes
an audit row.

## What a violation looks like

A blocking message that stays on screen, naming which two things disagree —
not a toast, and not "could not save". A retry cannot fix a wrong patient, and
"could not save" invites pressing the button again.

The trigger raises `encounter_identity: …`, which the client recognises
specifically so it can say what happened rather than reporting a generic
failure.

## What this deliberately does not do

It does not merge charts, reassign an existing note between patients, or offer
a correction workflow for a note already filed. Those are chart-level
operations with their own audit and consent questions; `patient_merge_events`
exists for the merge case. This is about one encounter being about one person
from consent through to signature.
