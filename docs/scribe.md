# The ambient scribe

What the scribe does, what shapes its output, and what it deliberately does not
claim.

## The microphone, and the states a recording can be in

The clinician chooses which input to record from. The choice is remembered per
workstation, because it is a property of the room — the headset plugged into
this machine is the right microphone for whoever sits down at it — and it is
pinned with an `exact` constraint so a device that has been unplugged since it
was chosen fails loudly instead of being silently swapped for another one.

"Test microphone" is a level meter and nothing more. It runs entirely in the
browser: no audio is uploaded, no encounter recording is opened, no PHI
disclosure is written, because none is made. It proves that samples are
arriving and are not silence, and the screen says exactly that — it is not a
check of transcription accuracy, which depends on the room, the accent and the
vocabulary rather than on whether the cable works.

A recording is in one of seven states (`src/lib/recordingState.ts`), and only
one of them — `recording` — may put the word "Recording" on screen. Everything
else says what is actually happening. The rules that look like UI concerns are
really the transition table: a second Record click is not an event the machine
has in `starting`, and a `getUserMedia` promise that resolves after the
clinician has moved on cannot drag it back into `recording`.

**Pause genuinely stops capturing.** The stream is stopped and the context
closed, so the browser's recording indicator goes out — a "paused" recording
that still held the device would be the exact thing the button was pressed to
prevent. The tail is flushed on the way out, so a pause is also a save point.
The sample buffer stays append-only and the durable boundary keeps moving, so
resuming appends after what is already there: segments stay in order and none
is written twice.

**Capture stopping is detected and reported, never worked around.** A
disconnected device, revoked permission and a suspended audio context all
raise events; the case no event covers — capture stalling silently — is caught
by watching that audio buffers are still arriving. Buffers arrive every ~85 ms
even in a silent room, so "no buffers" and "no sound" stay different
observations: the first stops the recording and asks for a deliberate resume,
the second is a warning beside a recording that is still running. Nothing
resumes itself and nothing finishes itself; both would be guesses about a
consultation still happening in the room.

A failed *resume* returns the encounter to paused rather than to ready.
Dropping it to ready would put minutes of already-captured consultation beyond
both Finish and a second Resume, losing it to a device merely unplugged during
the pause.

**The live preview is off unless the clinician switches it on.** It is not a
local feature: `SpeechRecognition` in Chrome streams the microphone to Google's
speech service and Edge streams it to Microsoft's. The consent notice covers
this platform's AI processor, not the browser vendor, and that notice is owned
by the legal reviewers and is not changed for this. So `useVoiceDictation`
defaults `browserPreview` to false everywhere (the scribe, the note screen,
the dictation supplement dialog), and the scribe shows a per-visit switch —
"Show live words while recording" — that says plainly the browser's own speech
service receives the audio while it is on. The switch turns itself off again for
each new visit and after Clear, is never remembered, may be turned off at any
moment (recognition is aborted at once, not at the next pause) and may be turned
on only while nothing is being captured. The recording and its server
transcript do not depend on it.

When it is on, the preview cannot follow the device: `SpeechRecognition` takes
no device parameter and always opens the system default. On a deliberately
chosen non-default microphone it would be transcribing a different microphone
than the one being recorded, and words from the wrong room look like evidence
the recording is working — so it is suppressed there and the screen says why.

Hardware behaviour that simulation cannot settle is in
[the manual test matrix](scribe-recording-test-matrix.md), which also lists the
browser limitations above in checkable form.

## Unfinished visits, and what survives a lost connection

An unfinished visit is a server-side *workspace* (`scribe_workspaces`, one active
row per clinician, chart and appointment), never browser storage: PHI does not
rest on the workstation. It holds the transcript, the draft, the speaker turns,
the reviewed-section locks and the review checkpoint, saved a second after the
last change with an optimistic version, and it can be taken over on another
device only by an explicit, patient-confirmed action.

**Recording never depends on it.** If the workspace cannot be loaded — the
service is down, the migration is not applied, the appointment has no chart —
the scribe does not lock. It goes *local only*: the microphone, the transcript
box, the patient picker and Clear all keep working, a notice says plainly that
the visit is not being saved to the server and cannot be resumed elsewhere,
closing the tab warns while there is text, and Attach waits. **Retry saved
visits** loads again, and whatever was captured in the meantime becomes the
visit's first save (an existing unfinished visit for the chart is offered for
resume instead, and replaces the local text only when the clinician confirms).

**A lost attach acknowledgement does not become a second note.** Attaching
inserts the note, closes the workspace and claims the recordings behind it in
one transaction. If the response is lost and the page reloaded, `load` returns
the closed workspace with its note (for a visit tied to an appointment, for as
long as the note exists; for a walk-in, for 36 hours), and the scribe shows
"Already attached" with a button to open it rather than an empty editor. The
recordings were claimed in the same transaction, so the recovery prompt does not
offer their audio again; a sweep on the next scribe screen removes any segments
a lost acknowledgement left in storage.

**Only audio that was transcribed is ever settled or deleted.** A recording can
grow across several captures in one session, and another device can take the
visit over between them. The workspace records how many leading segments of each
recording are in the transcript (`includedSegments`; absent on older workspaces,
which meant all of them). Attach, on the server and on the client, closes a
recording only when every one of its segments is counted. Anything later stays
open and is offered for recovery — transcribing just the part that was not yet
read — and a silent part of a recovered recording is skipped and named instead of
failing the rest.

**Deleting.** `scribe_workspaces.note_id` is `ON DELETE SET NULL`, so an unsigned
note attached from the scribe can be deleted like any other; the workspace stays
as a closed tombstone without a note. Signed notes are still refused by the
record-integrity trigger, and nothing here changes that.

**Sizes and errors.** The serialised workspace may be up to 1,350,000 bytes
(bytes, because the table's own CHECK counts octets): a long visit holds its
transcript up to three times — the text, the speaker turns, and the review
checkpoint's source key. Refusals are 4xx with the field that failed and never
its contents; database conflicts (another device opened the visit, the chart or
note is gone, the payload is too large) map to 409/400/403 with a reason, and
only an unconfirmed operation is a 500 that keeps the request for retry.

**The visit a note documents.** A session started from the schedule is scoped
to that appointment. A session started any other way (the sidebar's New
Consultation) looks up the chosen patient's seen visits for today that no other
note documents; if exactly one is under way it is used, said on screen, and can
be declined before recording starts. The microphone waits for the lookup so the
visit cannot change under a recording. On the note screen an unsigned note can be
linked to one of those visits, and a new note is linked automatically under the
same rule. A signed note's link cannot change; the database enforces it.

**Video and phone visits.** A visit can be booked as a video or a phone visit.
A video visit can keep the meeting link pasted from the clinic's own video
platform; only an https link is kept (the database enforces it too), and a
portal self-booking cannot set one. Today's list and the daily schedule open it
with Join call; the call itself happens on that platform. Starting a video visit
sets the recording source to microphone and call audio where the browser can
capture a call (a phone's cannot). A phone visit starts on the microphone, and
the scribe says to put a desk phone on speaker, or to choose call audio for a
call on the computer. The source can be changed until recording starts, and
call audio still needs every participant's consent. An unsigned note linked to
a video or phone visit offers a Virtual visit card: the clinician enters where
the patient is, confirms consent and identity, and can add who else was present
and the call times. The paragraph goes at the top of the note in the note's
language, and adding it again replaces it. None of it is taken from the
transcript.

## Templates shape the note

`note_templates` rows can carry a `sections` array:

```json
[
  { "heading": "History",         "instruction": "What they told you", "role": "subjective" },
  { "heading": "Observation" },
  { "heading": "Impression",      "instruction": "Include a differential", "role": "assessment" },
  { "heading": "Management Plan", "role": "plan" }
]
```

A template with sections drives generation. A template without them is a
fill-in template: the `subjective`/`objective`/`assessment`/`plan` columns are
boilerplate the note editor pastes into the textarea, which is all a template
could do before. Every template written before this column existed reads as
`null` and keeps behaving that way.

`role` is optional and matters more than it looks. The rest of the app reads
structured fields off a note — billing reads the assessment, the after-visit
summary reads the plan. A section tagged with a role feeds those. An untagged
section is kept in full but claims nothing, because guessing that "Impression"
means assessment is how the wrong text ends up on a claim.

**The prompt is rendered on the server** (`server/src/ai/sections.ts`) and the
answer is **parsed on the client** (`src/lib/noteTemplate.ts`). They meet only
at the heading strings. `src/lib/noteTemplate.test.ts` asserts the two agree on
the SOAP default, so renaming a heading on one side fails rather than quietly
producing a note whose every section is empty.

A malformed template is rejected with a 400 rather than falling back to SOAP.
A silent fallback would return a plausible note to a clinician who selected
something else, with nothing in the result saying so.

### When the model ignores the structure

It happens. `splitByHeadings` reports every heading missing and the caller shows
the text as written, with a banner that stays on screen for as long as the note
does. The alternative — rendering the requested headings with nothing under
them — reads as a note where a clinician looked and found nothing.

Nothing is stored in `patient_notes.sections` in that case. The full text is in
`notes` either way.

## Language

Two separate choices, both optional:

| | Default | What it does |
|---|---|---|
| Spoken language | detect | Sent to the transcription model as a hint |
| Note language | follow the transcript | Fixes the language the note is written in |

They are separate because they are different questions. A clinician in Montreal
may take a history in Arabic and still need the chart in French, because the
chart is a legal record read by colleagues and a regulator. Tying the note to
the language of the audio would make the feature useless in the practices that
need it most.

99 languages, which is the transcription model's own list — not a rounded-up
number. Codes live in `server/src/ai/language.ts`; the labels the picker shows
live in `src/lib/languages.ts`, and a test asserts the two sets are equal so a
language a clinician can select is never one the server refuses.

Declaring the spoken language is a hint, not a constraint: a wrong hint is worse
than none, because the model then transcribes confidently into the wrong
language instead of working it out from the audio. That is why the default stays
detect.

Both languages are stored on the note. A reader who cannot tell which language
an encounter was held in cannot judge the note against its transcript.

## House style

Templates decide what sections a note has. They do not decide how the writing
inside them reads, and that is most of what makes a note feel like someone
else's. Two physicians documenting the same encounter under the same headings
produce a page of bullets and three paragraphs of prose, and both are correct.

Four preferences, on `profiles` (`20260905120000_note-style-preferences.sql`):

| Column | Values | What it does |
| --- | --- | --- |
| `note_style_length` | `brief`, `standard`, `detailed` | How much prose |
| `note_style_format` | `mixed`, `bullets`, `prose` | Bullets or sentences |
| `note_style_organization` | `soap`, `problem-oriented` | Which built-in shape, when no template is selected |
| `note_section_order` | headings | The order the clinician wants them in |

On the profile rather than in the browser, unlike `useScribePreferences` — that
hook's reasoning (the template and the languages follow the room, not the
person) genuinely holds for a shared workstation in a French-language clinic. It
does not hold for how someone writes. This follows `usePdfTemplatePreferences`,
which made the same move for the same reason.

`standard` and `mixed` are neutral in the strong sense: they render to **no
prompt text at all**, so a clinician who never opens the panel gets a request
byte-identical to the one this app sent before the feature existed. That is what
lets the style evals attribute a change in recall to the style rather than to a
prompt that moved underneath them.

### Style is presentation, never content

A model told "be brief" will drop a dose to comply if nothing stops it. So every
style instruction is emitted with a preservation clause attached, in the same
block, never separately (`server/src/ai/style.ts`). The clause names the
categories that go missing first — measurements, medication details, allergies,
pertinent negatives, hedges — because "keep the clinical content" is not an
instruction a model can act on and "keep every dose, route and frequency" is.

And it resolves the conflict in one direction, explicitly:

> If a fact will not fit the requested length or format, keep the fact and
> exceed the preference.

A note that is the wrong length is a preference not met. A note missing a dose
is a record that is wrong.

`server/src/ai/style.test.ts` asserts the clause travels with every style the
module can render. **That is not evidence the model complies** — see below.

### Section order, when the shape changes

The stored order goes stale the moment a template is edited. `applySectionOrder`
reconciles it: headings the clinician ordered keep that order; headings the
shape has that the order does not — a section added since, or a different
template entirely — follow in the order the shape defines; headings the shape no
longer has are dropped. Appending rather than guessing an insertion point is the
honest choice, because a new section's position is information nobody recorded.
The panel renders the result live, so a clinician sees where a new heading
landed rather than discovering it in a note.

### Previewing before saving

"Brief" and "bullets" describe a difference nobody can picture. The alternative
to seeing it in the panel is finding out on a real patient, with a signed note
in the chart by then.

The preview generates the *same invented encounter*
(`src/lib/noteStyleFixture.ts`) at the saved style and at the pending one, and
diffs them — the same encounter every time, so the difference on screen is the
setting rather than the consultation. It is sent with **no patient id and no
patient context**; nothing is written, attached, or attributable. The PHI
disclosure is still recorded, against a null patient, because something did go
to the gateway.

The fixture carries, on purpose, one of each thing a style change puts at risk:
a dose with a frequency, a pertinent negative, a hedge, a measurement, and a
second problem a "brief" note is tempted to drop.

### AI evaluation is reported separately from tests

The unit tests assert that the preservation clause is in the prompt, that an
unknown value is refused, that the neutral style renders nothing. All true, and
none of it evidence that a note generated at `brief` still carries the dose. The
prompt is a request to a model; compliance is a property of the model.

```
cd server && npm run eval:style      # needs AI_GATEWAY_API_KEY
```

Runs the twelve synthetic cases at the neutral style and at each style a
clinician can choose, and reports recall, fabrications and mean note length per
style, plus a per-case comparison against the neutral baseline. It exits
non-zero when a style **drops a fact the neutral style kept, or fabricates one
it did not** — which is exactly the failure the preservation clause exists to
prevent.

Its limits are the ones `eval-notes.ts` already carries: the cases are
invented, and the scorer is substring matching that under-credits paraphrase. A
dozen short encounters is a smoke test, not a measurement of real consultations.

**Passing unit tests do not establish clinical accuracy.** Neither does a green
style eval; it establishes that style did not make accuracy worse on twelve
invented cases.

## Earlier visits as background

A follow-up is full of references to the visit before it: "the same dose", "better than last time". For a patient with signed notes, the scribe offers the last two as background for the new note, with a switch above the recording controls that names their dates.

| Rule | Why | Kept by |
|---|---|---|
| **Only signed notes, and only their assessment and plan** as the clinician left them, each bounded in length. Not the transcript, not the history, never a draft. | The reviewed conclusion is what a follow-up refers to. Everything else is more of the chart leaving than the note needs. | `previousVisits.test.ts`, `VoiceNoteGenerator.test.tsx` |
| **Sent as background, with the rule each time**: use them to understand what is said today, never record them as said, found or decided today. | The risk is an old finding copied into today's note as if it had been examined today. | `server/src/ai/previousVisits.test.ts` |
| **The grounding check is given the same text**, so a line that came from an earlier visit is shown as coming from the chart, not as something said today and not as unsupported. | A panel that flags correct content teaches the clinician to dismiss it. | `VoiceNoteGenerator.tsx` |
| **None are offered while a consent directive is in force for the patient**, or when that could not be checked, and the screen says so. | A directive's scope is free text, so nothing here can tell which visit it covers. | `VoiceNoteGenerator.test.tsx` |
| **The clinician can turn it off**, and the choice is kept for the next visit. It cannot be changed once recording has started. | Live drafts and the final note must be written from the same material. | `VoiceNoteGenerator.test.tsx` |
| **Malformed background is dropped, not refused.** The server keeps at most three visits, each a date with a bounded assessment and plan. | Background is optional; a note can always be written without it. | `server/src/ai/previousVisits.test.ts` |

The earlier visits are part of what is disclosed to the model for that note, and are counted in the disclosure record's size like the rest of the request.

## Revising a note

`refine-note` takes the note, the transcript it was written from, and a
free-text instruction, and returns the whole revised note.

The transcript goes with the request so the model revises against the source
rather than against its own previous answer — without it, each round drifts
further from what was said. If the instruction asks for something the source
does not support, the model is told to add a `NOT APPLIED:` line instead of
inventing it; `splitRefusal` lifts that out of the note text before it is shown,
so it cannot be mistaken for, or filed as, clinical content.

Nothing is applied until a clinician has read a diff and accepted it. That is
why the whole note comes back rather than a patch — a patch is not reviewable.

`Regenerate` and `Revise` are different operations and are labelled as such:
regenerate throws the note away and writes a new one from the transcript;
revise keeps it and changes what you asked for.

### Revising one section

A revision can be scoped to a single heading. "Tighten the plan" used to send
the whole note and get a whole note back, with the history reworded too because
the model saw no reason not to — so a clinician who had already reviewed the
rest had to review it again.

The whole note still goes to the model. A section sent alone loses the context
that keeps the revision honest, and the model would have no way to avoid
contradicting a section it cannot see. What changes is the instruction: revise
this one, return the rest character for character.

That instruction is **not trusted**. `straySections` re-splits both versions and
names any section outside the scope that came back different, above the diff,
before anything is applied. Naming what moved is the difference between
reviewing two lines and re-reading a note you had already approved.

Checked rather than enforced: splicing the target section back into the original
and discarding the rest would be guaranteed correct and would silently throw
away a change the model may have made for a reason — a contradiction it noticed,
a heading it had to fix. A clinician approving a diff is the control this app
relies on everywhere else.

### Undo

An applied revision can be taken back. The diff catches the revision you can see
is wrong; it does not catch the one you accept and then, reading the note whole,
decide you preferred before.

A bounded stack (`src/lib/noteUndo.ts`, ten deep), in component state only —
this is unsaved text a clinician is still editing, and persisting it would put
note text somewhere new for the sake of a button. Cleared on Clear and on a
fresh generation, so a note from the previous encounter can never be undone into
this one.

Undoing marks the note detached, the same as applying: the text on screen has
diverged from any row it was attached to, so it has to be attached again
deliberately.

## Installing to a phone

`public/manifest.webmanifest` plus `public/sw.js` make the app installable to a
home screen. This is a progressive web app, **not** a native iOS or Android
app — there is no App Store build, no push notification support, and no
background audio capture.

The service worker's cache is an **allowlist**: the empty app shell, and nothing
else. (It held the content-hashed build files too until serving them from
CacheStorage turned out to make Chrome abort a lazily loaded chunk now and then;
the browser's HTTP cache keeps them instead.) The obvious way to write it —
cache everything except the API — is one deployment change away from caching
patient data, because a reverse proxy putting the API on the app's own origin is
an ordinary thing to do and nothing in the worker would notice. CacheStorage
survives sign-out, is readable from the developer console, and is not covered by
the localStorage purge in `src/lib/phiStorage.ts`.

`src/lib/serviceWorker.test.ts` evaluates the real `sw.js` and checks the
allowlist against the paths that would exist under a same-origin API. Sign-out
also posts `clear-caches` to the worker — redundant by construction, which is
the point.

## What this still does not do

- **Acoustic diarization.** Speaker labels are inferred from the transcript
  text by a second model pass, not from the audio. A single microphone with no
  channel separation cannot do better, and the UI presents the labels as
  approximate. See the comment on `diarize-transcript` in
  `server/src/ai/registry.ts`.
- **A native mobile app.** See above.
- **Licensed guideline content.** `EvidenceView` returns model-generated
  answers with citations. It is not a licensed feed from BMJ, NICE or
  HealthPathways, and does not claim to be.
- **Restyling a signed note.** House style applies to drafts. A signed note
  keeps the text that was signed — the signature covers that text and nothing
  else could be true. Changing the setting does not re-render anything already
  in the chart.
- **Automatic discovery of problem sections.** **Per-problem visit sections**
  now lets the clinician enter up to five agenda topics before generation.
  Each has four real headings: History (including stated findings), Assessment,
  Plan and Follow-up. Labels are not diagnoses or source evidence. The section
  list drives the prompt, parser, individual editors, locks and refinement
  scopes. The agenda, shape and locks persist in the saved workspace; stored
  roles preserve every problem's reviewed assessment and plan for downstream
  readers and exports. Missing or duplicate headings disable section editing
  and locking rather than guessing. Topic changes are disabled once a note
  exists or recording starts; no model-generated topic list is auto-accepted.
  The older four-heading problem-oriented style remains available unchanged.
- **A guarantee that style preserves content.** The preservation clause is a
  prompt. `npm run eval:style` measures whether it holds on twelve invented
  encounters. Neither is a guarantee.
