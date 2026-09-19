# Clinical workflow productivity

## Canadian EMRs: decision deferred

The first pilot clinic has not selected/named its EMR. Keep the existing manual
profiles for OSCAR Pro, TELUS PS Suite, Accuro, and TELUS Med Access. None is a
live connector, and a clinician-confirmed handoff is not an API receipt.

Before implementing write-back, obtain the clinic's exact vendor/product,
province, approved integration documentation and sandbox access. In particular,
do not assume a TELUS CHR API also supports PS Suite or Med Access. No production
credentials should be placed in an issue, chat, browser storage, or repository.

The live connector acceptance checklist remains: authenticated clinic identity,
explicit patient and encounter selection, clinician-reviewed signed content,
idempotency and ambiguous-outcome reconciliation, vendor receipt verification,
and amendment submission without rewriting the original signed note.

## Patient record bundle

`POST /patients/:id/access-export` requires the owning physician, even when RLS
is disabled. It runs under actor-bound repeatable read, pages by stable UUID,
and audits preparation before releasing a response. A failed section, failed
audit, or size limit rejects the entire request. No partial bundle is offered.

Schema 2.0 includes the original eleven clinical sections plus note revisions,
addenda, co-signatures, instructions, instruction versions/reviews, and unsent
instruction drafts. Its manifest names every included table and row count.
Draft mutation/replay keys are excluded. Archive status does not remove records
from the export. The cap is 50,000 rows or 32 MiB of compact JSON data; larger
records require a supervised export. Document metadata is included, but binary
attachments, audio files, external EMR records, and unlisted tables are not.

The Markdown is a summary (at most 200 rows per section), not the full record.
The JSON carries all rows from the declared scope. Browsers may restrict multiple
downloads, so the UI asks the clinician to check the files; it does not assert
that the browser saved them. Preparation is audited, not delivery to a patient.

## Visit presets

Five editable starters: chronic disease, mental health, pediatric, procedure,
and telephone/virtual visits. Optional sections are unchecked by default.
Templates are not persisted until the clinician customizes and saves them.
Examples are fictional previews only, never prompt content or chart text.
Instructions prohibit invented findings, consent, negatives, and actions. These
are documentation structures, not medical protocols or clinical validation.

## End-of-day commitments

The existing documentation queue now says “Documentation caught up,” not “All
caught up.” A separate physician-scoped panel lists open tasks, including
note-derived follow-ups, with overdue/today/undated filters. Reads use pages below
the data API's 1,000-row cap. Errors and unfinished pagination remain visible.
This is a read-only queue; opening a source note or chart does not complete a
task, place an order, send a referral, or contact a patient. It is not a live
results/referrals/message inbox. Concurrent task changes can affect paging;
refresh before relying on a queue reviewed earlier in the day.

## Review effort and explicit style suggestions

The `20260919120000_review-burden-metrics.sql` migration adds closed enum/numeric
fields to the existing append-only pilot events. Approval records edited SOAP
section bits (other/unrecognized headings use a separate bit), large length
changes, and strong bullets/prose conversions. Text stays in the browser.
Edits are not necessarily errors or clinical corrections.

An active-review timer measures only the final open browser visit. It begins on
interaction, stops at 30 seconds idle, pauses on blur/visibility change, and
resets on note/account change. It excludes the signing request's network wait.
Earlier visits and abandoned reviews are not counted. The pilot report labels
that limitation and separately reports elapsed attachment-to-sign time.

The style dialog reads only the latest 20 approval summaries. Three distinct
notes with the same change make a suggestion eligible. It never changes saved
preferences automatically: “Try” changes draft settings only; the existing
fictional preview and explicit Save remain. Undo restores the previous style
within that dialog's mounted session if the saved style still matches the last
change. Suggestions may reflect content changes rather than stylistic preference;
the clinician must decide. Missing metrics do not block clinical work.

## Optional recording-segment listening index

This is an explicit, consent-gated AI action: up to 20 requests, one per minute
of retained mono 16 kHz WAV recording. It is limited to 20-minute recordings and
the app's own WAV layout; unsupported audio falls back to the full player.
No model request runs automatically or during unit tests.

Each recognition result belongs to a physically measured recording segment.
An exact quote must occur only once in both the current encounter transcript
and the index to receive a shortcut. Quotes also attributed to another source,
ambiguous matches, short fragments, edited transcripts, and recording/account
changes receive no shortcut. A link plays the known one-minute segment, **not**
an inferred word/sentence timestamp. Recognition can still be wrong; listen to
verify. Segment boundaries can split speech.

The index is memory-only, does not modify or save clinical text, and is cleared
on note closure or transcript change. Cancel stops subsequent requests; a
request already in flight may finish. A failed build publishes no partial index.
Durable, vendor-timestamped sentence alignment remains a future enhancement.

## Release and verification

Apply migrations before serving the updated client. Generate schema types from
the migrated database, then run both typechecks, frontend tests, the patient
export data/HTTP suites with RLS enabled, lint, production build and bundle-scope
checks. Use synthetic records for verification. Test downloads in the deployment
browser and run the optional listening index against an approved sandbox before
claiming live speech accuracy. No production deployment or paid model evaluation
is part of this change. New UI copy uses the existing English fallback where a
locale translation is not yet present; complete translation review before a
fully localized release.

Local verification on 2026-09-19: 1,385 frontend tests across 123 files, 10 export
and metric database/unit tests, and 8 pilot browser tests passed. Production
build and bundle-scope checks passed (12 pilot screens; 119 excluded screens).
Lint reported zero errors and 358 pre-existing warnings. Schema-derived types
match the isolated database. The initial browser command mistakenly included a
`@full-surface` task-screen test in the pilot build; the corrected pilot-only
selection passed. No live ASR accuracy or vendor integration was exercised.
