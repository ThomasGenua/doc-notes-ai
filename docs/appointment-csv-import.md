# Clinician-reviewed appointment-book import

Open **Import appointment CSV** from the daily schedule or appointment calendar.
This imports bookings only, not patients, encounters, notes, recurrence, status
changes, video links, screenshots or OCR. Existing booking permissions and
database overlap checks remain in force. There is no overlap override in import.

## CSV contract

Use UTF-8 (optional BOM), comma delimiters, and exactly this header and order:

```csv
external_id,patient_id,patient_name,scheduled_at,duration_minutes,appointment_type,notes
clinic-book:2026-11-04:001,,Synthetic Patient,2026-11-04T09:00:00-05:00,30,follow-up,"Review identity, then book"
```

Limits: 100 appointment records, 256 KiB per file, 200 characters for the patient
name, 2,000 for notes. Standard CSV quoting, escaped quotes (`""`), LF/CRLF and
quoted multiline notes are supported. Empty records, additional columns,
alternative delimiters, malformed quoting and guessed date formats are refused.
Record numbers include the header and count CSV records, not physical lines
inside quoted fields.

| Column | Meaning |
|---|---|
| external_id | Required stable source-book ID, 1-100 ASCII letters, digits, `.`, `_`, `:`, `-`. Unique within this clinician's book. Include a source namespace. Keep IDs unchanged on retries; do not generate a new ID each upload. |
| patient_id | Existing active patient UUID owned by the clinician, or empty. Unknown/inaccessible, archived or merged-away IDs are errors, never silently unlinked or redirected to another chart. |
| patient_name | Required. With an ID, must match that chart's first and last name exactly (outer spaces ignored). No name-based patient search, creation or automatic matching occurs. |
| scheduled_at | `YYYY-MM-DDTHH:mm:00-05:00` or another explicit numeric UTC offset **correct for the clinic zone at that instant**. No `Z`, implicit local timezone, seconds other than `00`, or locale dates. |
| duration_minutes | Exactly `15`, `30`, `45`, `60` or `90`. |
| appointment_type | `new-patient`, `follow-up`, `urgent`, `telehealth` or `annual-physical`. |
| notes | Optional literal text; not interpreted as spreadsheet formulas or instructions. |

`VITE_CLINIC_TIME_ZONE` and server `CLINIC_TIME_ZONE` must agree. The server is
authoritative; a mismatch refuses the import. Both default to `America/Toronto`.
Nonexistent spring-forward wall times are rejected. Repeated fall-back times
must carry the correct explicit offset, distinguishing the two real instants.
Review the displayed clinic timezone and offsets rather than the browser's zone.

## Review and confirmation

Selecting a file parses and validates it and asks the server for a read-only
preview. Staging stays in component memory; no upload, preview or review creates
an appointment or patient. Closing, changing file or changing accounts clears it.
There is no persisted raw CSV, filename, local-storage cache or OCR service.
Validated appointment fields are sent to the application's authenticated API for
ownership, duplicate and conflict checks.

Each row displays its source ID, name/chart ID, timestamp with offset, type,
duration, notes and result. Nothing is selected by default. Correct row errors
in the CSV and upload again, or leave them excluded. Select each reviewed ready
row, explicitly accepting unlinked bookings where no chart ID is supplied, then
check the clinician confirmation and press **Confirm import**. Unlinked bookings
stay unlinked and cannot start a chart encounter until identity is resolved in
the normal patient workflow.

Confirmation rechecks the selected rows under the physician scheduling lock.
Any invalid or newly conflicting selected row prevents **all** selected inserts.
Existing scheduled bookings with the same patient, time, duration, type and notes
are reported as duplicates; other overlaps are refused. Conflicts within the
file are also refused (the later row reports the earlier overlap).

Imported appointments have the ordinary `scheduled` status, no recurrence, no
overlap override, and normal appointment event/PHI audit triggers. A unique
physician/source-ID index and original normalized import payload make identical
retries no-ops, including concurrent submissions and a lost success response.
Reusing an imported ID with different data is an error, not an update. Manage
rescheduling/cancellation in the existing appointment workflow; re-uploading the
original import does not undo those changes.

After an uncertain network response, retry the same source IDs and unchanged
fields. Do not assign new IDs to bypass duplicate warnings. A duplicate against
a booking created outside this import does not claim or modify its source ID.
If that manually created booking has since moved, reconcile it in the schedule
before importing again.

## Deployment and verification

Apply database migrations and deploy the API RPC allowlist before deploying the
frontend. The function is `SECURITY INVOKER`, runs as the authenticated actor, and
uses the existing appointment and patient RLS policies; it grants no new role or
patient access. Preview is not an authorization token: confirmation always
revalidates. There is no permission bypass or background auto-import.

Review controls and validation messages use the existing interface-language
pipeline in English, French, Spanish, Brazilian Portuguese, Simplified Chinese,
Japanese and Italian. Imported patient names, notes, identifiers, timestamps and
CSV protocol enum values are never translated. Translations are implementation
drafts, not fluent-clinician sign-off.

Focused checks:

```powershell
npx vitest run src\lib\appointmentImport.test.ts src\components\medical\AppointmentImportDialog.test.tsx src\components\medical\AppointmentCalendarView.test.tsx
npm run typecheck
# With a migrated isolated database and the usual server test environment:
Set-Location server
npx tsx --test src\authz\appointment-import.test.ts
```
