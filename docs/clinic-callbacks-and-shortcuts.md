# Clinic follow-up and in-visit tools

These tools run on the standalone API. Apply server migrations through 0101 before serving the matching API and frontend. No new vendor key, scheduler or EMR permission is needed. Existing transcription configuration and clinic consent rules still apply to microphone use.

## From a callback to a confirmed appointment

In **Front desk → Follow-up booking requests**, open **Callback history** on the specific request. Staff use the clinic’s usual phone and then record the actual call time and outcome. No answer, voicemail and callback requested require a next attempt date and a covered staff owner. A declined booking has neither. The API supplies the signed-in caller’s identity. There is no call recorder, free-text clinical field, outbound call or patient message here.

The clinician can see the latest attempt and earlier history on the signed note and in **Daily Schedule → My follow-up bookings**. Recording a call, including a decline, does **not** complete or withdraw the request. Only a linked appointment confirms booking. After cancellation, an older retry plan is history, not a new booking or current assignment. If a retry reports a conflict, refresh before reconciling entries.

## Safe typed shortcuts

The built-in **typed note** shortcuts (including `.normalpe`, `.ros` and
`.htn`) are prompts, not observations or orders. Every field starts as
`***`. Fill in what was actually assessed or remove inapplicable fields.
Drafts can be saved with blanks; the editor and database refuse a new
signature while a standalone blank remains. Existing signed records and
clinicians’ personally authored phrases are not rewritten.

## Attendance and clinical follow-up

After scheduling, open **Front desk follow-up** on the signed note or
**Daily Schedule → My follow-up bookings** (include booked appointments).
The linked appointment status comes directly from the schedule. A no-show
or cancellation still needs rebooking; a visit marked completed does not
show that its clinical issue was addressed. An unknown status is not attendance.

For a completed linked visit, only the owning clinician can record a separate
confirmation on the signed note. Review what happened, tick the attestation
and choose **Record clinical confirmation**. A mistaken confirmation can be
explicitly withdrawn. These events retain their author, time and linked
booking revision and are included in the patient record export. They do not
change a signed note, complete a task, contact a patient or appear at the
front desk. Apply standalone migrations **0100–0101** before releasing the
matching server and frontend.

## Spoken commands in an editable generated note

On an editable generated note, open **Reusable phrases**. Save a dot shortcut, an optional spoken name and your own wording. Use double braces for required blanks, for example `.referral_question`, spoken name `referral question`, text `Question for the consultant: {{question}}`. Never put a patient identifier or a default clinical finding in a reusable phrase.

Place the cursor in the note. Open **Spoken shortcuts**, confirm consent, focus the command button and hold Space (or press and hold the button), say “insert referral question”, then release. The command uses a separate, short microphone capture and the configured transcription service; it is not appended to the visit transcript. The typed alternative needs no microphone. A complete, unique phrase name opens a preview. Fill every blank, check the final wording and confirm to insert. If the note, position or saved phrase changed, preview again. Ambiguous or unrecognized wording never inserts text.

## General Ontario guidance during a visit

Open **Consultation tools → Ask this visit: Ontario guidance**. Choose the clinic if necessary. The displayed topics are the clinic’s top three ranked requests, not three fabricated recommendations. A clinic without topic votes still has the general collection. No chart, transcript or question is sent for ranking or lookup. Links to original publishers open only if selected.

An editorial packet offers candidate questions, source links, population and exclusions. Selecting one is not clinical approval. An answer is shown only for an exact supported question with a current, independently reviewed release. Check its passage, publisher/date, scope and differences. An unsupported question, missing release, expired approval or failed check produces no clinical answer. Do not use patient details, assume this is a comprehensive live search, or infer an individual treatment plan.

## A reusable Friday sweep

In **Daily Schedule → Saved follow-up routines**, select the clinic and create “Friday follow-up sweep”. Use **Next calendar week** (Monday–Sunday in the clinic time zone) and **Missing next contact**. Alternatively select the next seven days, overdue requests, due callbacks, all outstanding requests, or a deliberately separate clinician-review list of declined bookings. The booking deadline is the end of the requested window; the callback date is a different field.

Active clinicians in the clinic can reuse the settings. Only the creator edits or archives the definition; the name must not contain patient details. Running is manual. Results are restricted to the clinician’s own eligible requests and grouped by current responsible staff; a removed or uncovered assignee does not count as an available next contact. First run establishes a baseline; later runs show new or changed matches and count requests that no longer match. A disappearance can also mean changed consent, a withdrawn request or a changed assignment; it is not proof that the patient was seen. Changing the settings starts a new baseline. Two comparison snapshots per clinician and routine are retained, using request keys and fingerprints, not past names or chart text. A run never changes an appointment, a note, or a callback.

## Pilot checks — synthetic records only

1. A staff member leaves a voicemail and assigns a colleague a date. Have the clinician independently identify the caller, date of the attempt, next owner and date; then book, cancel and rebook. A different clinic must see none of it.
2. On the clinic’s actual microphone, try a saved command, an ambiguous command, an interrupted press, and the typed alternative. Confirm no text appears before approval and the encounter transcript is untouched. Check accented or non-English names in the clinic’s chosen transcription setup.
3. Try a ranked question and an unsupported paraphrase. A source link or vote alone must not release an answer. The clinic supplies the reviewers; no approval is included in this release.
4. Run a saved sweep twice; the unchanged request drops out of the changes view. Record a callback, rerun and review the affected request. Repeat with a second clinician: the definition is shared, the patient list and comparison history are not.
