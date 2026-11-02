# Durable working-audio uploads

## Rollout

Apply the new `server/0077_recording_upload_reservations.sql` with the normal
migration runner, then deploy the matching API and frontend together. Do not
rename historical migrations. Reload old open tabs before new recordings;
old clients cannot mutate pointers once a recording is ledger-managed.
No production migration or deployment is performed by adding this code.

Before testing, update the clinical bucket CORS allowed headers to include
`x-amz-checksum-sha256` and `If-None-Match`, alongside the existing content type
and SSE headers; see [deployment](./deployment.md). Keep the allowed origins
restricted to the app. The service needs GetObject/PutObject/DeleteObject and,
for a versioned bucket, GetObjectVersion/DeleteObjectVersion on its clinical
object scope. Do not grant public reads. Verify these permissions with synthetic
audio in the intended bucket; local MinIO is not AWS deployment qualification.

## Protocol

1. An authenticated, patient-bound recording reserves its next immutable slot.
   The transaction saves owner, recording, position, opaque key, expected byte
   length, SHA-256 and signed-URL deadline **before** issuing a PUT URL.
2. The browser PUT uses the bound length, checksum, AES256 and create-only
   condition. Retrying the same content reuses the same key. A competing tab
   supplying different bytes for that position receives a conflict.
3. The API HEAD-checks the S3 checksum, size and encryption before acknowledging
   completion. A 412 PUT response is not sufficient on its own.
4. Reload recovery checks the full recording/patient snapshot and every managed
   segment before transcription. A missing tail blocks recovery; it is never
   silently omitted. Already-completed transcript coverage is saved separately
   from upload acknowledgement, so reloading must not transcribe it twice.
   Attaching a reviewed note claims only recordings fully represented by that
   saved transcript count, atomically with the note. This can include audio whose
   PUT acknowledgement was lost: it does not mark that upload as verified.
5. Closing uses server-owned references, not deletion keys supplied by the client.
   Existing signed PUTs cannot be revoked, so opaque cleanup receipts remain.
   Claimed-audio cleanup refuses a recording the note transaction did not claim;
   a stale tab cannot delete a newer, untranscribed tail.

The ledger is private to the recording service, protected by RLS and absent
from the generic data API. Managed pointer, status, duration and keepalive
changes require the service transaction. Cleanup references deliberately do
not cascade with chart/account deletion, so a late PUT remains discoverable.

## Retention and limits

The `purge-recording-uploads` job runs every ten minutes when the in-process
scheduler is enabled. The existing `purge-encounter-audio` job and endpoint also
perform the same bounded ledger cleanup:
100 candidates per run, no storage deletion in dry-run, and failures retain
the reference. Closed/orphaned rows are eligible after the last signed URL
deadline plus a minute. Open work expires after 48 hours of inactivity.
Deletion checks the current S3 version, rather than only adding a delete marker.

A URL is checked when a PUT starts, not when a slow transfer finishes. Receipts
are therefore rechecked for seven days after the first confirmed deletion,
at most once per hour per receipt when the job runs. Deletion is **not immediate**,
and a backlog can take multiple runs. Confirm the scheduler is enabled and
inspect `purge-recording-uploads` in `/cron/status`, its candidate/delete counts,
and failures. If every run fills the 100-item batch, review capacity/backlog
before expanding the pilot. The daily audio purge also reports
`reservationCleanup` and an aggregate `failed` count. A failed delete or database acknowledgement is
retried; this is not a guarantee against an indefinitely stalled object store.
Opaque tombstones remain while their recording row exists to prevent stale
tabs from regaining pointer-write access; orphan tombstones expire after the
seven-day cleanup window. Include this limited metadata in retention review.

This protects segments that reached storage. It cannot recover microphone
samples that were only in a crashed tab, or discover unreferenced objects from
older upload protocols. A failed pre-upload reservation remains visible and
blocks recovery if its bytes never arrived. No automatic partial transcript,
live EMR filing, clinical approval or "zero data loss" claim is added.

Tests cover local S3 protocol behavior, real Postgres/RLS with a fake object
store, browser/MinIO round trips, lost acknowledgements and reload recovery.
Real AWS policy/CORS, physical devices and production deployment remain
operator qualification steps.

References: [S3 PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html),
[S3 HeadObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html).
