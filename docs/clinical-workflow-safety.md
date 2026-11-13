# Medication review and clinic-time scheduling

## Medication reconciliation

The enabled screen compares the chart medication list with active prescriptions
recorded in GPTDoc. It no longer infers a match from overlapping names or saves
prescription names while discarding dosage, frequency and instructions. Clinicians
edit the full list, explicitly copy details when appropriate, and attest that they
reviewed it for the named patient. Any edit clears the attestation. Saving an empty
list has an explicit warning.

`POST /clinical/medication-reconciliation/read` returns the owning clinician's
active chart, recorded prescriptions and a version digest. `save` requires that
version, explicit review, a UUID request identifier and bounded medication text.
The patient update, review snapshot and audit entry commit in one transaction.
A stale list or prescription version is rejected with 409. Retrying the same
request returns the earlier receipt without writing again; reusing an identifier
with different contents is rejected. A successful replay reloads the current
chart rather than restoring an older list.

Read and save require authentication, explicit ownership and an unarchived
patient. Database RLS remains enabled. Generic API mutations of reconciliation
history are refused; administrative retention/deletion remains unchanged. There
is no schema migration, new permission grant, external AI call or external
medication-data transfer. History is an audit of what was reviewed at that time,
not a guarantee that the chart or prescriptions never subsequently change.

This workflow **does not prescribe, discontinue prescriptions, reconcile with an
external EMR, check drug interactions, or establish clinical appropriateness**.
Native-speaker clinical review of translated instructions remains a pilot task.

## Appointment times

The older appointment editor and month calendar now use the configured clinic
timezone, matching the day schedule. The calendar groups appointments by clinic
day and fetches half-open clinic-day boundaries. Recurrence end dates remain
calendar dates rather than being converted to UTC. These changes do not implement
a recurring-series engine.

The editor shows schedule-check progress, permits retry after a failed check,
ignores superseded responses, resets overlap acknowledgement when time changes,
and sends the acknowledgement to the server. The server remains authoritative
about conflicts and appointment state. Editing does not write back an old status.

Both booking editors reject nonexistent spring-forward times and ambiguous
fall-back times with a visible message, rather than silently moving the visit or
choosing an offset. An existing visit at an ambiguous time must be moved to an
unambiguous time to save through these editors; explicit offset selection is not
implemented. Existing imported appointments with explicit offsets remain valid.

For deployment, keep frontend `VITE_CLINIC_TIME_ZONE` and server
`CLINIC_TIME_ZONE` aligned (both default to `America/Toronto`). No deployment or
GitHub Actions change is part of this PR.
Ship the frontend and API together: the new review screen needs the new endpoints,
and the API rejects legacy direct writes to review history. Refresh already-open
tabs after the coordinated release.

## Language scope

Medication review, appointment editing and the month calendar now translate their
static controls, validation, error states, status labels and date display into
French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese and Italian.
Patient names, medication instructions, notes and other clinical values are never
translated by this interface layer. This is not a claim that every legacy screen
or every third-party widget in the repository is fully localized.

## Local verification

- `npm run typecheck`; `npm --prefix server run build`; `npm run build`.
- `npx vitest run --pool=threads --maxWorkers=2` for frontend regression tests.
- `npm run test:diagnostics` includes appointment screen tests in separate Toronto,
  UTC and Tokyo processes, plus 23/25-hour DST boundary and invalid-time tests.
- API unit suite: `npm --prefix server test` (database suites skip without a URL).
- Against migrated disposable Postgres using a non-superuser/non-BYPASSRLS API
  role and `ENFORCE_DATABASE_RLS=true`: run
  `node --import tsx --test src/clinical/medication-reconciliation.test.ts` from
  `server/`. It checks rollback when history insertion fails, authorization,
  archived charts, concurrent identical requests, changed retries, stale chart or
  prescription data, authenticated HTTP reads/saves and generic mutation refusal.
- After the existing synthetic E2E seed and production build:
  `npx playwright test e2e/medication-review.spec.ts`. This uses a real API and
  restricted Postgres to test persistence and stale-tab refusal, not mocked saves.

Use synthetic data only. Automated results are technical verification, not
clinical sign-off, a compliance certification, or evidence of live deployment.
