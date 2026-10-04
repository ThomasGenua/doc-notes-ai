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
results/message inbox. A separate referral follow-up panel reads this
physician's referral records for overdue referrals and reports awaiting review.
It shows the referral stage, opens the patient chart, reports read failures
instead of treating them as an empty list, and pages through large lists with an
explicit incomplete state. It is not a live specialist/results feed: a report
must still be recorded as received by a clinician, and reviewing it remains a
separate clinician action. Concurrent task or referral changes can affect
paging; refresh before relying on a queue reviewed earlier in the day.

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

The index is built and kept by the server (`server/src/ai/audio-index.ts`,
`server/migrations/0014_note_audio_indexes.sql`). Building one is an explicit,
consent-gated AI action: the server reads the retained recording, cuts it into
one-minute WAVs at measured PCM offsets (the app's own 16 kHz mono layout;
anything else is refused, never guessed at), and sends each to the transcription
gateway under the same disclosure the dictation route writes — one
`ai:audio-index-segment` disclosure per request. Up to 90 minutes after migration
`0038_long_audio_review.sql`. A HEAD request and conditional 44-byte header read
measure the actual duration. Each subsequent storage read contains at most one
minute of PCM data; the server does not buffer the full long recording or all
encoded chunks. Storage must support byte ranges and ETags. A same-size replaced
object is a different index, and an ETag change during a build stops it.

**Before anything is sent** the screen shows the estimate from the note's
measured duration: how many requests, how many remaining minutes, and the cost at
the operator-configured `AI_AUDIO_REVIEW_USD_PER_MINUTE` (or the transcription rate
only when the same model is used). When no rate is configured
it says the cost is not shown and that it is not free.

**Resumable.** Each completed segment is appended to the index row before the
next request is made. A cancelled, failed or interrupted build (a process that
died mid-build is detected by a stale `updated_at`) resumes from the segment
after the last one saved, and the screen says where it resumed from.

**Reusable, and bound exactly.** One row per (note, recording object key, byte
length and ETag, SHA-256 of the transcript as displayed, model). A finished row is
handed back with no requests; any of those inputs changing is a different
index. The old version's row is kept for the old version, not overwritten.

**Cancellable.** Cancel sets the row's status, which every instance reads
between segments, and aborts the upstream request in flight on the instance
running the build. A cancel that reaches a different instance takes effect at
the next segment boundary; the request in flight there completes. Multi-
instance deployments should route a note's traffic consistently or accept that
one-segment cost.

**Retention and consent.** The retention purge deletes the index rows in the
same transaction that nulls the note's `audio_path`. A consent withdrawal for
the patient discards their indexes by trigger on `patient_ai_consent_events`
(so it holds for every path that records one), and a build in progress stops
at its next segment because its row is gone. Consent is re-checked between
segments as well.

**What a link may claim.** `timing` is the index's statement, not the screen's
guess. `segment` means every boundary is a measured minute and a link plays
that minute. `provider-segment` means the provider returned its own timestamps
and they were kept, shifted onto the recording's clock; the screen then narrows
a verified, uniquely matched quote to the provider's span within its minute —
only when exactly one valid span contains it. Invalid legacy spans fall back
to the measured minute. Documented capabilities are in
`ai/transcribe-capabilities.ts`: `whisper-1` supplies timing, and the optional
`gpt-4o-transcribe-diarize` adapter supplies timing plus request-local voice IDs.
The default `gpt-4o-mini-transcribe` supplies none, verbose
output is not even requested from it, and whatever a gateway volunteers for it
is not kept. A model that should supply timing and did not is recorded as
`segment` — the claim follows what arrived.

The quote-linking rules are unchanged: at least twelve characters, exactly one
occurrence in the transcript, exactly one across the index. Recognition can
still be wrong; listen to verify.

Tests: `server/src/ai/audio-index.test.ts` (real Postgres and routes; a tiny
HTTP object store and a counting, delaying, abort-noticing gateway stub cover
estimate, build, disclosures, reuse, version binding, cancel between segments
and in flight, resume after cancel and after a dead process, provider timing
kept only from a known model, refusals, ownership, consent withdrawal before
and during a build, retention purge, discard), `src/lib/audioReviewIndex.test.ts`
(link rules, provider spans, invalid timing fallback, hashing, resume cost) and
`src/components/medical/ListeningIndexPanel.test.tsx` (estimate before build,
reuse, poll, cancel, resume, consent, transcript change, stale chart responses
and stopping polls when the note closes). See [audio speaker review](audio-speaker-review.md)
for role assignment and provider configuration limits.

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
