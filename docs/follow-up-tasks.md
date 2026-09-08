# Follow-up tasks from a documented plan

Turning what a note records into work the clinic can track, without turning
what it merely mentions into work nobody agreed to.

## The problem this is built against

A plan is not a task list. It is a record of a conversation, and most of what
is in it is not work for the clinic:

```
PLAN:
- I will refer him to cardiology to rule out an ischaemic cause.   ← clinic work
- Patient will book his own physiotherapy.                          ← his errand
- Consider an exercise stress test if cardiology is inconclusive.   ← a thought
- If the pain persists beyond two weeks, we will arrange an X-ray.  ← conditional
- ECG performed in clinic today.                                    ← already done
- Offered the influenza vaccine; patient declined.                  ← refused
- Return immediately if the pain becomes crushing.                  ← advice
- Review in two weeks.                                              ← clinic work
```

Eight documented lines, two of which are outstanding clinic work. A feature
that turns the section into tasks wholesale produces a list where the real
commitments are outnumbered six to two — and a task list a clinician stops
trusting is worse than none, because the referral that was genuinely promised
is now buried in it.

The worst single error available here is turning "consider referral" into an
instruction to send one. A task saying *Refer to cardiology* in a queue looks
identical whether the note promised a referral or only weighed it, and by the
time anyone checks, the referral has gone.

## How it works

**The model classifies; it does not decide.** `extract-follow-up-actions`
returns each documented action with a disposition and a verbatim quote.
`src/lib/followUpActions.ts` holds what each disposition may become, and that
table — not the model — decides what a clinician is offered:

| Disposition | Can become a task | Pre-selected |
|---|---|---|
| Clinic will do | yes | **yes** |
| Conditional | yes | no |
| Patient will do | yes | no |
| Considered only | yes | no |
| Return precaution | no | no |
| Already done | no | no |
| Declined or cancelled | no | no |

Only an explicit clinic commitment arrives ticked. The four that are shown but
not offered are shown *because* they were found: a clinician who sees two
proposals cannot otherwise tell whether the plan held two items or whether
eight were silently dropped.

**Quotes are verified, not trusted.** Every quote is looked up in the note
through `src/lib/sourceLocator.ts` — the same locator the grounding review
uses — and one that is not there is marked rather than displayed. The model is
the thing being checked, so it cannot also be the witness. A quote that fails
verification does not suppress the proposal; the action may still be real. It
simply does not arrive selected, and the unverified words are not printed
where a clinician reads for evidence.

**Dates resolve against the encounter, not against today.** "Review in two
weeks" means two weeks from the visit. A note cleared three weeks late would
otherwise put the review five weeks out, silently. Everything stays a
`'YYYY-MM-DD'` string and arithmetic happens on calendar fields
(`src/lib/followUpDates.ts`), because both `new Date('2026-09-10')` and
`d.toISOString().slice(0,10)` move the day in every Canadian timezone.

A calculated date must be confirmed before it can be saved. The arithmetic is
easy; whether the clinician meant two weeks from the visit is not something
code can settle. A date they set themselves needs no confirmation — they just
chose it.

Vague timing resolves to nothing. "Soon", "as needed", "at the next visit" and
any range are left unset, with the wording shown. No urgency is inferred from a
diagnosis and no deadline is invented.

## What it looks like

| | |
|---|---|
| ![Proposals](screenshots/follow-up-tasks/1-proposals.png) | ![Date confirmation](screenshots/follow-up-tasks/2-date-confirmation.png) |
| Each proposal beside the passage it came from, looked up in the note | The documented wording beside the date it produced, and the confirmation that gates it |
| ![Tasks on the note](screenshots/follow-up-tasks/3-tasks-on-the-note.png) | ![Source changed](screenshots/follow-up-tasks/4-source-changed.png) |
| What the note produced, on the note | The note was revised; the task is flagged and otherwise untouched |

Captured by `e2e/follow-up-tasks.spec.ts` with `E2E_SCREENSHOT_DIR` set.

## What is stored

`tasks` gained structural provenance. The dialog previously recorded its source
like this:

```
description: `${text}\n\nRef: Note ID ${noteId}`
```

which is not a relationship: nothing can join on it, a clinician editing the
description destroys it, and it records the note but not **which version** — so
a task justified by a plan that was later rewritten still points at the note
with no way to know its justification has gone.

Now: `source_note_id`, `source_note_version`, `source_quote`,
`source_appointment_id`, `origin`, `proposal_fingerprint`.

## Creation

One function, `create_note_follow_up_tasks`, in one transaction.

**Identity comes from the note, not the request.** The patient, the encounter
and the owner are read from the note row under the caller's own RLS. Another
clinician's note is invisible rather than forbidden — telling a caller that a
note exists but is not theirs is itself a disclosure. The old dialog inserted
`patient_id` straight from the browser, so the only thing keeping a follow-up
on the right chart was the client sending the right value.

**The reviewed version is a gate.** The client sends the version it reviewed
against; if the note has moved, the whole call is refused rather than partly
applied. Partial application is the worst outcome available: some tasks created
from text that no longer exists, and no record of which.

**Repeats are refused by a constraint, not by a check.** A unique index on
`(physician_id, source_note_id, proposal_fingerprint)` makes a double-click, a
retried request and a second extraction all safe. Duplicates are reported back
rather than silently dropped — a clinician who selected six and got four needs
to know which two were already there.

The fingerprint is built from the quote **and** the title. Both halves are
needed: the quote alone would merge two actions documented in one sentence, and
the title alone would merge two identically-named actions from different
passages. Two similar-sounding actions are never merged, because losing one is
clinical.

## When the note changes

**During a review**: the proposals are invalidated — every one was read from
text that no longer exists — but the clinician's selections and edits stay on
screen. Losing that work would be a second penalty for an edit they may have
made deliberately. Nothing can be created until the plan is read again.

**After the tasks exist**: the task is flagged and **nothing else happens**. It
is not cancelled, not completed, not rewritten. A note being edited says nothing
about whether the referral it promised should still be sent, and a system that
decided that for itself would be changing clinical work on the strength of a
typo fix. "I have checked this" records that the clinician looked, per task, by
moving the recorded version forward — so a later edit raises the flag again.

Signing a note creates nothing.

## What a created task does not mean

It means somebody at this clinic still has to do something.

It does **not** mean an order was placed, a referral was sent, an appointment
was booked, or the patient was contacted. Those live in their own workflows and
nothing here touches them. The sentence is in the dialog and on the note,
because that is where somebody decides that pressing Create means the referral
has gone.

## Where the tasks appear

On the note (`NoteFollowUpTasks`) and on the task list. The task screen is
`unreviewed` in `viewReadiness.ts` and is not in the pilot build, so the note is
the only pilot-visible surface — and it is the right one regardless: "what did
this visit commit us to" is a question asked while reading the visit.

## Verification

Two kinds, reported separately, because they answer different questions.

**Software tests** — `npm test` (frontend) and `npm test` in `server/`. They
prove the rules: what may become a task, what arrives selected, what the
database refuses, what happens when the note moves. They say nothing about
whether the model classifies well, because the extraction is stubbed.

**AI evaluation** — `npm run eval:follow-up` in `server/`. Ten synthetic notes
against a real gateway, measuring whether each documented action gets the right
disposition, whether quotes are verbatim, and — the disqualifying one — whether
anything is invented that the note does not contain. Requires
`AI_GATEWAY_API_KEY`; there is no stub mode, because a number produced against a
fake gateway looks like a score and means nothing.

A bad eval score does not mean bad tasks get created. The screen verifies every
quote itself, pre-selects nothing but explicit commitments, and creates nothing
the clinician did not tick — so it degrades the proposals they are shown, not
the record.

**End to end** — `e2e/follow-up-tasks.spec.ts`. Write a note, review the
actions, check a proposal against its passage, confirm a date, select, create,
reload, and open the original source. Only the model is stubbed.

## Known limitations

- **The same commitment described differently is offered twice.** The
  fingerprint is exact: a second extraction that quotes a longer span, or
  retitles "Refer to cardiology" as "Cardiology referral", produces a different
  identity and is offered again. That is the deliberate side to fail on — the
  screen lists what has already been created, so a repeat is visible, whereas
  silently merging two genuinely different referrals is not.
- **Only the treating clinician's own tasks.** Assignment to another member of
  the clinic is not in this version; `physician_id` is always the caller.
- **The review reads the saved note.** Unsaved edits in the editor are not
  included, and the dialog says so — a task cannot cite text that is not in the
  record yet.
- **Consent is required and is recorded elsewhere.** Reading a plan sends the
  note to the gateway, so it is gated on the same consent the scribe records. A
  patient with none cannot have their plan read; the manual path still works.
- **Timing parsing is English-only.** `resolveTiming` reads English intervals.
  A French note's "dans deux semaines" is carried through as wording and shown,
  but resolves to no date, so the clinician sets it. That is the safe failure,
  not a silent one.
