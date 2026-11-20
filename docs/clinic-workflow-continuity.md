# Clinic workflow continuity

Requires migration `0062_clinic_workflow_continuity.sql`. These changes extend
the existing daily-clinic workflows; live EMR filing is still disabled pending
a named Canadian vendor and approved sandbox/API access. CI and infrastructure
configuration are unchanged.

## Daily worklist

Finish my day now starts with a server-paged list of open conversations,
expected results, unapproved document text, unresolved filing corrections,
unsigned notes, result reviews, referrals, tasks and explicitly shared handoffs.
Opening a row only opens its existing workspace. Shared handoffs still confer
no chart access. The documentation/recovery completeness checks remain separate.

In the all-types view, a task explicitly linked to a result/referral is shown
under that source, never merged by patient name or similar text. Task filtering
still exposes it directly. The grouped row preserves the earliest open due date,
source-change warnings and linked handoff attention/coverage. Pagination is
keyset-based, 20 items per page; failure is not an empty or complete worklist.
This is a live app snapshot, not a complete EMR inbox or an atomic day-clear
certificate. Refresh after changing work. Intake sorting and the full recovery
diagnostics remain in their existing panels.

## Conversations and report history

Conversations support literal case-insensitive search over patient names,
subjects and thread text, latest-activity ordering, follow-up dates, due-only
and seven-day-waiting filters. Waiting means no newer thread activity for seven
days; it is a configurable-workflow candidate, not clinical urgency triage.
Draft follow-up dates do not take effect until an explicit status change or
reviewed send. Resolving clears the active due date. New replies reopen action.

Report pickers search names across the full paged lab/approved-document history,
with type and inclusive date filters. Lab dates mean test dates; document dates
mean clinic-local upload dates, not specimen dates. Undated reports remain
reachable without date filters. Opening a document still verifies its original;
appearing in metadata search is not a fresh approval or clinical review.

## Match → review → response and task

A matched expected result can prepare its current source for review, open its
existing tracked result, or explicitly create one in `received` state. A changed,
withdrawn or rematched source fails closed. Repeated starts reuse the same
source workflow instead of duplicating it. Matching itself never marks review,
communication or follow-up complete.

Result workspaces offer versioned server-side **unsent** patient-response drafts
and an independently confirmed linked task. The draft is authored by the
clinician; no model call or invented recommendation is made. It has no send
button, does not imply patient notification, and is not automatically copied
into the communication record. Use the approved clinic communication process
separately. Source changes require review before saving. Unsaved drafts are
guarded on navigation. Task creation does not share instructions with staff.

## Correction resolution

Owner-only reconciliation shows the immutable withdrawal reason/known impact,
per-item actual outcomes, an overall note, due date and paged history. Tasks,
messages, cached briefs and reopened expectations each need reconciliation;
external copies, disclosure review and correct filing are explicit checklist
items even when no internal dependency was found. `Resolved` requires every
item answered, reasons for done/not-required, an overall outcome and patient
confirmation. Reopening is explicit. Reads are audited; writes use optimistic
versions and idempotency identities.

The checklist is attestation, not automation: it does not finish tasks, retract
emails, restore withdrawn content, alter messages, contact patients, or prove
all external copies were recalled. Return to the appropriate workflow to do the
work. Do not put another patient's identifiers into the reconciliation note.
Correction details stay out of routine patient export; result-response drafts
are included only when not linked to a withdrawn source. No PHI browser storage
is introduced.

## Measured pilot: prepared, not performed

Start with the [paired time-to-filing worksheet](./scribe-review-pilot.md#first-paired-clinic-session-not-run):
two clinicians, three matched synthetic cases, confirmed destination checks and a
local summary that counts failed attempts. This is a first batch, not an alternative
to the broader pilot and device checks below.

The existing `server/npm run pilot:report` now also emits aggregate daily backlog
categories and weekly recorded-event counts. It outputs no names, IDs, message
text, note text or response text. Categories overlap and events include draft
saves; neither measures unique workload, time saved, quality or successful
delivery. Run only with the authorized operator's admin connection. The scoped
synthetic release-gate export remains unchanged.

Before any real clinic rollout, retain the gates in `pilot-acceptance.md` and
`scribe-review-pilot.md`, and execute the following with named reviewers and
consenting synthetic actors first. Every item below is **NOT RUN** until actual
operator evidence is recorded; automated tests do not satisfy it.

1. Record build SHA, migrations, clinic timezone, language, browser, microphone,
   hardware, reviewer, date and synthetic fixture IDs. Keep evidence in an
   approved restricted location, outside product analytics and public issues.
2. Observe a baseline session and an app session using equivalent synthetic
   cases. Measure active documentation minutes, time to find an older report,
   time to find/respond to a conversation, and time to reconcile a filing error.
   Record raw timings, interruptions and errors; report sample sizes, medians
   and p90, never a savings claim from event counts alone.
3. Exercise at least twenty varied cases across the intended clinicians: long
   consultation, noisy audio, interpreter/caregiver, medication/negation edits,
   old reports beyond page three, same-name patients, overdue follow-up,
   concurrent reply, stale match, wrong-chart withdrawal and external export.
4. Verify each requested UI language with a fluent reviewer; separately qualify
   clinical transcription, translation and note accuracy for the intended
   languages/devices. UI translation coverage is not clinical qualification.
5. Compare the expected set of open work with every worklist page. Verify the
   linked task is reachable once in all-types and under the task filter; simulate
   a failed page and confirm nobody interprets it as a clear day.
6. Test two tabs, lost save/send responses, offline interruption, browser reload,
   expired sessions and source replacement. Repeated actions must not duplicate
   communications/tasks; unsaved wording must be recoverable or explicitly
   discarded, never silently applied to a different patient.
7. Independently verify patient identity, units, dates, negations, medication
   details, review/communication evidence and remaining work. Record every
   clinically material correction separately from mere style edits.
8. Stop expansion for wrong-patient exposure, fabricated clinical content,
   missing consent, unrecoverable recording loss, duplicate delivery or a false
   completion claim. Log the observed failure, repair it and rerun the affected
   scenarios before clinician sign-off. Existing numerical release gates still
   apply; absence of evidence is not a pass.

Remaining external gates: actual clinician observations, device/network/audio
qualification, native OCR language checks on the deployed image, privacy and
operational approval, and the vendor-specific EMR sandbox integration. None is
represented as completed by this increment.

## Engineering verification — 2026-10-18

- 2,548 frontend tests across 243 files passed; focused navigation and translation
  checks also passed after the final control changes.
- 161 scoped backend tests passed against the synthetic PostgreSQL database with
  a non-superuser, non-BYPASSRLS API role; added access/metric assertions were
  rerun in the 29-test connected-workflow subset.
- Five Chromium checks passed (two sign-ins and three workflow scenarios),
  including report search → match → review workspace → unsent response draft →
  explicitly linked task → daily worklist. Storage transport was a local stub;
  API, SQL and browser controls were real. No paid model request was made.
- Frontend/backend type checks, migration, schema/type/query checks, production
  build, pilot report and pilot bundle-scope check passed. Query checking retains
  63 non-statically-checkable references. Lint has zero errors and 397 existing
  warnings; build warnings about chunk size and tooling remain.

This evidence does not establish clinical accuracy, production readiness,
successful patient communication, external EMR receipt or real clinician/device
qualification. Existing retained-workflow identity restrictions, including
chart-merge/reparenting limitations, are not relaxed here.
