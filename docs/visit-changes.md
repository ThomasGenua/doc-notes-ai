# What changed since the last visit?

The pre-chart brief, rebuilt as a source-linked comparison. Opened from the
chart (**Pre-chart brief**), the dashboard's upcoming list, or the appointments
list (**Brief**). What it does, what it refuses to do, and where the records it
reads run out.

## What the clinician sees

![No changes yet](screenshots/visit-changes/1-brief-no-changes.png)

1. **The comparison period, stated.** "Comparing against the visit of
   2026-09-04 · up to 2026-09-06". The default prior encounter is the most
   recent *completed* appointment before this one. The picker beside it offers
   the other completed visits; choosing one regenerates against it. A patient
   with no completed encounter is told so ("First visit"), not compared against
   nothing.
2. **The brief.** Written by the model from the change list only. With an
   empty list the model is instructed to write exactly "No changes found in
   the available records." — which is not "nothing changed".
3. **The previous visit's assessment and plan**, with a button that opens the
   note itself.
4. **Changes, grouped**: sources that disagree first, then problems,
   medications, new results, outstanding actions. Every change expands to the
   record(s) it came from: an excerpt, the record type, its version where the
   table has one, the **clinical date** and the **recorded date** named
   separately, and a short reference. Clinical notes open in place; other
   records are shown as references.
5. **What was looked at** — every category read, whether a read was cut short
   by a limit, and what this deployment cannot read at all.
6. **Age**: "Generated just now" / "Cached 3 h ago", and a Regenerate button.

![Out of date](screenshots/visit-changes/5-brief-out-of-date.png)

When the chart has moved since the brief was written, the cached brief comes
back labelled **out of date** with the count of new, changed and removed
records, and the button becomes **Regenerate now**. The old text stays on
screen under that label so the clinician about to walk in has something,
but it is never presented as current.

![Regenerated](screenshots/visit-changes/6-brief-regenerated.png)

## How it is built

**The comparison is computed, not inferred.** `server/src/clinical/chart-changes.ts`
reads the problem list, prescriptions, results and tasks and compares them
against the comparison window in code. The model is handed the resulting
list and asked to write it up; it is not shown the chart.

Rules the comparison enforces:

- A medication absent from a newer record is **not** reported as stopped.
  Only a prescription whose status is discontinued, stopped or cancelled is
  reported — and because the prescriptions table has no stop date, it is
  reported as "recorded as discontinued (the record does not say when)".
- A prescription is reported as *prescribed*, never as *taking*.
- Two live prescriptions for the same drug at different doses are a conflict
  ("Sources disagree"), for the clinician to resolve. The brief does not pick
  one.
- A task is *overdue* only when it carries a due date that has passed. A task
  with no due date is *outstanding*.
- Results are placed by `test_date` (clinical) and cited with `created_at`
  (recorded). A result uploaded this week for a test done last month appears
  in the window it was done, and both dates are shown.
- Problems use `resolution_date` for a status change; a missing one is
  reported as "recorded as resolved (date not recorded)".
- No diagnoses, recommendations or orders are generated. The route sends the
  model a system prompt that forbids them, and the client renders only the
  change kinds it knows.

**Deterministic selection.** Every query the brief reads is ordered with `id`
as the tie-breaker and reads one row past its limit, so a truncated read is
reported ("read, but cut short by a limit — older entries were not compared")
rather than silently dropping rows.

**Freshness.** `server/src/clinical/brief-freshness.ts`. A brief is stored
with a fingerprint of every row it read — id, type, version, recorded time.
On the next open, the fingerprint is recomputed and compared as a set
difference, so a *removed* row is noticed as well as an added or edited one.
A brief stored before fingerprints existed has an empty fingerprint and is
always stale.

**Authorization is rechecked before the cache is read.** The route loads the
appointment first, under the caller's row-level policy, and discards a cached
brief unless it carries the appointment's *current* patient id. An
appointment reassigned to another patient cannot serve the previous
patient's brief (`brief-cache.test.ts` proves this against Postgres).
`appointment_briefs.patient_id` is `NOT NULL`.

**The screen resets with the appointment.** `PreChartBriefDialog` keys every
request on a token (appointment id + counter). Changing the appointment
clears the brief, the error, the chosen comparison and the picker, and bumps
the token; a response is applied only if its token is still the latest, so
a slow answer for the previous patient is dropped rather than shown under
the current patient's name.

**Read-only.** Opening or generating a brief writes the brief row and the
disclosure record the AI route requires. It does not complete a task,
acknowledge a result, or touch a prescription or note.

**No PHI in browser storage or logs.** The brief lives in component state
and in `appointment_briefs`; nothing is written to `localStorage`, and the
route logs no chart content.

## Data-coverage limitations

Named in the dialog under *What was looked at*, and here:

- **Imported documents and reports are not read.** This deployment holds
  imported files as objects with a description, not as text the comparison
  can compare. The brief says so and points at the document.
- **Dose and frequency history begins with migration `0086`.** Under
  **Patient chart → Current Medications → Record a charted regimen change**
  (also available in the full Prescriptions list), verify the previous regimen and
  enter the new one. This adds a dated chart entry; the issued prescription,
  pharmacy, refills and external EMR are unchanged. The brief shows the old
  and new values, recorder (or explicitly unknown), and recording time. An
  authorized edit to the original prescription is separately labelled and is
  captured even when its status did not change. Concurrent entries require
  re-reading; a no-op does not become a change. For old records with no
  earlier version: **prior dose unknown**. These dates do not establish when
  a patient started, stopped or took a medication; discontinuations without
  a documented clinical date remain undated.
- **Recorded refills begin with migration `0156`.** **Prescriptions, Record
  refill** (the prescription list) records that a refill was given from an
  issued prescription. It decrements the effective remaining count, stamps the
  last refill date and appends a private history row; the issued prescription
  (medication, dose, frequency, refills written, status), pharmacy, claims and
  external EMR are unchanged. Refills cannot be recorded at zero remaining:
  write a renewal instead. This is a record of what the clinician reports, not
  a dispense or a bill.
- **Problems** carry `updated_at`, so an edit is noticed by the freshness
  check. A status change is *reported* only when `resolution_date` is set and
  falls in the window: it is the only evidence the record holds that a
  problem ended, and an ordinary edit to the row is not read as something
  happening to the patient. A problem marked resolved with no date is not
  reported as a change.
- **Results** without a `test_date` are placed in the window by the time
  they were recorded, and their source line says "clinical date not
  recorded" rather than presenting the upload time as the test date.
- **Vitals, immunizations, referrals and messages are not compared.** They
  are not in the change list and not claimed to be.
- **Limits.** Up to 50 problems, 50 prescriptions, 50 results and 50 tasks
  are read per brief. Beyond that the coverage line says the read was cut
  short.
- **Briefs written before this change** are always shown as out of date until
  regenerated.
- **The prior-encounter picker** lists the clinician's completed appointments
  before the comparison end; the route re-validates the chosen id against
  the same patient and clinician.

## What the tests cover

Software tests, all synthetic:

- `server/src/clinical/chart-changes.test.ts` — the comparison rules above.
- `server/src/clinical/brief-freshness.test.ts` — fingerprint comparison,
  staleness wording, patient matching.
- `server/src/clinical/brief-cache.test.ts` — against Postgres as the
  ordinary API role: reassignment cannot reuse another patient's brief.
- `src/lib/visitBrief.test.ts` — defensive parsing (a source without an id is
  dropped, a change without a source is dropped), grouping, age wording, the
  request-token guard.
- `src/components/medical/PreChartBriefDialog.test.tsx` — reset on
  appointment change, late responses dropped, stale banner and regenerate,
  failed refresh keeps the previous brief labelled, coverage lines, clinical
  vs recorded dates, open-note buttons.
- `e2e/visit-changes.spec.ts` — the walkthrough in the screenshots above,
  against the real API and database with the stub model gateway: sign a prior
  visit, book the next, generate, open the prior note from the brief, add a
  prescription as the clinician, see it on the chart timeline, reopen the
  brief and find it out of date, regenerate and find the prescription cited
  with its recorded date and no clinical date.

The stub gateway (`e2e/stub-gateway.mjs`) answers the brief prompt by handing
the route's own change list back, so every sentence the walkthrough asserts
was computed from rows, not written by a model.

**Model evaluation is not part of the software tests.** The brief's prose
quality — whether the model writes up the change list faithfully and refuses
to add to it — needs a live gateway (`DEEPSEEK_API_KEY`) and is reported
separately.
