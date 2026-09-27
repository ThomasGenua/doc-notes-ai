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

## Closing a commitment

A list that only grows is a list people stop reading, so the note's follow-up
panel can complete, reopen, reschedule and withdraw what the visit committed the
clinic to. The task screen is not in the pilot surface, so this is the only
place a pilot clinician can do any of it.

### What completing one means

This application does not place orders, send referrals, book appointments or
contact patients, and it cannot observe whether anybody did. So closing a
reminder is a statement about the reminder, and it is recorded that way:
completion requires an outcome from a fixed vocabulary, and the vocabulary has
no "done" in it.

| Action | Outcome | What it says |
| --- | --- | --- |
| Complete | `actioned-elsewhere` | A clinician asserts the work was carried out in the system that does it. This app did not do it and cannot check. |
| Complete | `no-action-needed` | Reviewed, and nothing was required. |
| Withdraw | `no-longer-indicated` | Circumstances changed. |
| Withdraw | `patient-declined` | Recorded against the reminder. It does not update the chart or the consent record. |
| Withdraw | `duplicate` | Another commitment covers it. |
| Withdraw | `created-in-error` | Should not have been created; stays visible, marked withdrawn. |

`tasks.completed_at` is the moment the REMINDER was closed. There is no column
for when a referral was sent or to whom, deliberately: a record that cannot be
told apart from an attestation is worse than no record, because the person
reading it six months later has no way to know which it was.

Withdrawing is not completing. It never sets `completed_at`, and the row reads
"Withdrawn — …" rather than "Closed — …".

### What is preserved

`source_note_id`, `source_note_version`, `source_quote`,
`source_appointment_id`, `origin` and `proposal_fingerprint` are carried through
every action untouched. In particular, closing a task does NOT move
`source_note_version`: deciding the work is done and deciding the task still
reflects a revised note are two judgements, and only `reconcile_task_source`
makes the second one. A commitment whose note was rewritten stays flagged after
it is completed.

Nothing here writes to `patient_notes`, so signed-note immutability is
untouched; a commitment from a signed note can still be closed.

### The history

`public.task_events` is append-only: SELECT and INSERT policies, no UPDATE or
DELETE policy, and the grants match on both `authenticated` and `service_role`
(`gptdoc_api` is a member of both, so a privilege left on either is a privilege
the API connection holds). It records the action, the statuses either side of
it, the dates either side of it, the outcome, the clinician's note, and a
SNAPSHOT of the source note id and version — a snapshot because
`tasks.source_note_id` is `ON DELETE SET NULL`, and history that reached through
the task would go blank at the moment it matters most.

The first entry shown is derived from the task row's own `created_at` and
`origin` rather than stored, because tasks created before this existed have no
creation event and writing one for them would be inventing a history.

### Concurrent changes

Every action carries `p_expected_updated_at`, the `updated_at` the row had when
the list was drawn. `tasks` has a BEFORE UPDATE trigger that moves `updated_at`
on every write through every path, so the token catches the task screen and a
second browser tab as well as this one. A mismatch raises `40001` and the screen
says so and reloads, rather than reversing somebody else's decision.

A retry after a timeout is the opposite case and must not be refused: the first
attempt may well have landed and moved the token. `p_idempotency_key` is minted
when the form opens and kept across retries of that one decision, so a replay
returns the original result instead of applying the action twice.

## Migration requirements

- `server/migrations/0012_follow_up_commitment_lifecycle.sql` adds
  `tasks.closure_outcome` and `tasks.closure_note`, the
  `tasks_closure_outcome_check` constraint, `public.task_events`, and the
  `act_on_follow_up_task` / `follow_up_task_history` functions. It re-declares
  `note_follow_up_tasks` to return the concurrency token and the closure
  fields. No data is backfilled and no existing row changes.
- `server/migrations/0013_revoke_truncate_from_api_roles.sql` revokes TRUNCATE
  on every public table from `anon`, `authenticated` and `service_role`. Row
  security does not apply to TRUNCATE, `gptdoc_api` is a member of both
  grantees, and `service_role` held it on 54 tables — including
  `patient_ai_consent_events`, `note_revisions` and `audit_logs`. Verified
  before the fix: `TRUNCATE public.patient_ai_consent_events` succeeded as
  `gptdoc_api`. Nothing in the application truncates anything; every bulk
  delete runs on the admin connection, whose role owns the tables. check-schema
  invariant 8 fails the build if a future `GRANT ALL … TO service_role` brings
  it back.
- Run `cd server && npm run generate:types` after migrating: `tasks` gains two
  columns. `task_events` is not in the generated types because nothing reaches
  it through `supabase.from()`.

## Follow-up safeguards and in-app nudges (0024)

Migration `0024_follow_up_safeguards.sql` surveys existing task statuses before
adding a CHECK constraint. It fails without rewriting rows if it finds an
unsupported value. Supported values remain pending, in-progress, completed and
cancelled. Before deployment, the operator should review this PHI-free summary:

```sql
SELECT status, count(*) FROM public.tasks GROUP BY status ORDER BY status;
```

Lifecycle history is now written by a database trigger, including writes made
outside the lifecycle function. The lifecycle RPC no longer inserts a second
event. The generic HTTP data endpoint refuses status, due-date, closure and
reminder-preference updates, upserts and deletion of tasks. The old task screen
uses the same reason/confirmation form as the note; quick/bulk completion and
destructive deletion are removed. Withdraw preserves the record. General task
details can still be edited separately; this does not promote that screen into
the pilot surface.

Rescheduling into the past is refused in PostgreSQL using server-owned
`CLINIC_TIME_ZONE` (default America/Toronto). Compose supplies the same
setting to the API and frontend build. An unchanged overdue due date is preserved
when completing or reopening a task. Historical dates on creation remain
accepted for imported/backfilled work; the ordinary review UI still requires a
current/future date. Date-only values and full-precision concurrency tokens are
returned unchanged by the data API.

The dashboard and End of Day now show a private **Follow-up reminders** queue:

- Open commitments due today or overdue, scoped to the owning clinician.
- **Acknowledge for today** hides only today's nudge. It is not task completion.
- **Snooze until tomorrow** hides only the nudge until the next clinic day. The
  API accepts an explicit future date up to 30 days away.
- Both actions persist server-side, have concurrency tokens, idempotent retry
  receipts and append-only task history. Rescheduling or changing lifecycle
  state clears old acknowledgement/snooze preferences.
- Opening the app, returning to a visible tab and a 60-second visible-tab poll
  refresh the queue. Pagination explicitly reports incomplete queues.
- No notification/email/push payload, automated escalation, patient contact,
  order, referral or booking is generated. Nothing runs while the app is closed.
- Acknowledged/snoozed tasks remain visible in the all-open commitments list.

## Timing and duplicate review

Explicit interval phrases now support English, French, Spanish, Portuguese,
Chinese and Japanese numerals, and Italian. Examples: “dans deux semaines”,
“en dos semanas”, “daqui a duas semanas”, “两周后”, “二週間後”, “tra due settimane”.
The parser uses the wording in the note, independently of the interface
language. It is a small deterministic grammar, not a claim to understand all
clinical prose. Negations, conditions, alternative dates, ranges and unsupported
phrases remain unset. The encounter is still the date anchor, and calculated
dates still require the existing clinician confirmation before task creation.

Possible duplicate warnings compare proposed titles to tasks already created
from that note and earlier proposals in the same review. Word order and a small
referral/refer normalization can flag “Refer to cardiology” / “Cardiology
referral”. The heuristic is advisory: it never merges, deselects or closes
anything. The exact fingerprint constraint remains the authoritative protection
against submitting the identical proposal twice.

## Remaining limitations

- Only the treating clinician's own work; no delegation or cross-clinic queue.
- The review reads the saved note, not unsaved edits.
- AI processing still requires the recorded consent; manual tasks remain possible.
- Similarity is not semantic identity. Warnings can miss duplicates or flag
  distinct work, including two different actions with similar titles.
- Timing support is intentionally restricted, including limited number words.
  Native-speaking clinical review is still required for release qualification.
- Closing with actioned-elsewhere remains a clinician assertion, not a delivery
  receipt or evidence an EMR accepted anything.
- In-app reminders are not a background monitoring or emergency alert service.
- Apply the migration before deploying clients which call the new reminder RPCs.
