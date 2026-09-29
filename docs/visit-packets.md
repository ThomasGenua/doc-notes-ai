# Downloadable visit packets

Letting a clinician take a visit out of the system as one file, with a record
of exactly what left and what was deliberately left out.

## The problem this is built against

The note screen could export one PDF of one note, in the browser. A visit is
more than that — a signed note, the corrections written after it, the patient
instructions that were actually reviewed, the documents attached to the chart
— and a clinician who wanted "the visit" was assembling it by hand from four
screens, with nothing recording what they had gathered or why something was
missing.

Two failure modes matter more than the rest:

- **A draft read as the signed record.** A packet built before a note is
  signed must never look like the note itself once printed or forwarded.
- **A silently incomplete packet.** An attachment that no longer resolves, or
  an instruction edited since it was last reviewed, must be named and excluded
  — never dropped without a trace, and never allowed to quietly fail the whole
  export.

## How it works

**Every packet is a row, from the moment it is asked for.** `POST
/visit-packets` (`server/src/clinical/visit-packet-routes.ts`) inserts into
`public.visit_packets` (`server/migrations/0015_visit_packets.sql`) before any
work happens, carrying the clinician's `selection` — which items were ticked —
so a packet's history exists even for the ones fast enough to skip storage.

**Inline or background, decided once, before anything is built.** The route
counts and sums the selected attachments' recorded sizes and compares against
`INLINE_ATTACHMENT_LIMIT` (3) and `INLINE_BYTES_LIMIT` (8 MB)
(`server/src/clinical/visit-packet.ts`). Under the limit, the packet is built
synchronously and returned as base64 in the response — nothing is written to
storage, so there is no download URL and nothing to expire. Over the limit,
the row is queued and an in-process job builds it, the same
inline/background split the request applies before doing any work, not after.

**Every id in a selection is re-validated at build time**, scoped to the same
patient as the note, under the caller's own RLS — never trusted from the
request as already belonging to this chart. An id that no longer resolves (an
addendum deleted between preview and build, a document that was never on this
chart) is excluded and named in the manifest, not silently dropped and not a
reason to fail the rest of the packet. The one case that *does* refuse the
whole build is nothing resolving at all: `PacketError(400, 'Nothing was
selected for this packet')`.

**An instruction is includable only while reviewed against its current
content, and only if it belongs to this note.** The same
`instruction_content_hash()` / `patient_instruction_reviews` pattern the
instructions screen itself uses (`server/src/instructions/service.ts`) decides
`reviewed`; an instruction edited since its last review is excluded with the
reason, and the client never offers a checkbox for it in the first place.
`patient_instructions.note_id` scopes the list: a chart holds instructions from
every visit, all titled "Patient instructions", and a packet for one visit that
offered another's handout would be one mis-tick from a wrong-encounter
disclosure. The list, and the build's re-validation, use this note's own
instructions; an id from another visit (or a chart-level one with no note) is
excluded as "not on this note". The panel labels each one with its language and
the date it was written, and the instruction's own page in the packet says the
same.

**The note in the packet is the note as the clinician left it.** The visit
date is the note's `created_at` — `updated_at` moves on signing and on the
audio purge, so a packet built a month later used to date the visit a month
late. The body is split at the note's own headings (`patient_notes.sections`
when the note has them, otherwise the built-in shapes' headings), and a heading
is only a heading at the START of a line followed by a colon or alone on its
line (`server/src/clinical/note-body.ts`, twin of `src/lib/noteBody.ts`).
Everything is kept: text before the first heading gets a section of its own and
a note with no recognisable heading prints whole. The `diagnosis` and
`treatment_plan` columns are not printed at all — they are the AI draft as it
was attached, never updated by an edit, and part of the signed content hash so
they cannot be corrected either.

**A corrected note does not ship without saying so.** The panel starts with the
note and every correction ticked. Any correction of a note that IS in the
packet but was unticked is named in the manifest and on the cover ("Addendum of
September 21, 2026 (Transcription error) — not selected, so the note in this
packet does not include this correction").

**The draft flag comes from one place.** `note-pdf.ts`'s `planNotePacket()`
computes `isDraft` as exactly `!signedAt` — nothing else — and the composer
draws a "DRAFT — NOT SIGNED" watermark on every page when it is true. The
packet's manifest carries the same flag as `draftIncluded`, and the client
shows the warning from that field, not from its own guess about the note's
status.

**Attachments travel as raw bytes, never parsed.** The cover page and the
note (with its addenda folded in after the signed text, never merged into it)
are composed server-side with `pdf-lib` and merged into one PDF
(`composeCoverPdf`, `composeNotePdf`, `mergePdfs`). An uploaded attachment is
never opened by the same library — it goes into the zip verbatim
(`server/src/clinical/zip.ts`, a small store-only writer with no external
dependency) — specifically so a document the server did not author, and
cannot vouch for, is never parsed by the library that produces one it does.

**A background build's failure is retried, not silently abandoned.** `POST
/visit-packets/:id/retry` re-reads the row's own stored `selection` — never a
caller-supplied copy — and re-runs the same build path a first attempt takes,
up to 5 attempts. A packet stuck at the limit must be discarded and rebuilt.

## What is stored

`public.visit_packets`: the physician, the note, the patient, the `selection`
(what was ticked), the `manifest` (what was actually included, what was
excluded and why, whether a draft was included — no clinical text), `status`
(`queued`/`building`/`ready`/`failed`/`expired`), `delivery`
(`inline`/`stored`), `attempts`, `failure`, and for a stored packet:
`object_key`, `bytes`, `content_type`, `expires_at`, `ready_at`,
`download_count`, `last_downloaded_at`. The packet's bytes are never in the
row — a stored packet is an object at `object_key` until `expires_at`; an
inline one was returned to the caller and kept nowhere.

Every download — an inline response or a minted URL — is written to
`audit_logs` (`action = 'export'`, `table_name = 'visit_packets'`), the same
convention patient record export uses
(`server/src/clinical/patient-export-data.ts`): counts and item names only,
never clinical text. This is not `log_phi_disclosure` — that function is
reserved for AI-gateway transfers, and a clinician exporting their own chart
data is not a third-party disclosure.

## Expiry and retention

A stored packet's object is deleted by
`server/src/cron/purge-expired-visit-packets.ts` once `expires_at` passes (24
hours after the build, currently fixed — not yet a per-physician setting).
The row survives as `status = 'expired'` with `object_key` cleared, so a
clinician's export history — what was built, when, and what it contained —
outlives the bytes. `GET /visit-packets/:id/download` refuses with 410 past
`expires_at` rather than minting a URL to nothing. Reachable at `POST
/cron/purge-expired-visit-packets` behind `CRON_SECRET`, and registered in
`server/src/cron/jobs.ts` for `GET /cron/status`.

## What it looks like

`src/components/medical/VisitPacketPanel.tsx`, on the note screen for any
saved note (draft or signed — a draft is offered deliberately, watermarked,
for a clinician who genuinely needs to hand one to a referral before signing).
Collapsed by default; expanding it fetches what could go in
(`GET /visit-packets/sources`), states the visit's date, offers checkboxes (the
note and its corrections ticked to start; an unreviewed instruction's is
disabled, with the reason inline; each instruction shows its language and
date), and a **Build packet** button disabled until something is selected. A
small build downloads immediately; a larger one shows a polled progress line,
then the same ready state — the manifest's included/excluded lists, a draft
warning if it applies, **Download packet**, and **Discard**. A failed
background build shows the failure and offers **Retry** only while the server
says it still can be.

Every failure has somewhere to be read. A source list that would not load
offers **Retry**. A status check that fails three times in a row stops the
spinner, says so, and offers **Check again** (one dropped request is tolerated).
A download that fails, or an inline packet that cannot be saved, says so beside
the button. When the note is signed or corrected while the panel is open, the
note screen changes the panel's `refreshKey`: the sources are read again and a
packet built before the change is set aside, with a line saying why.

## Migration requirements

- `server/migrations/0015_visit_packets.sql` creates
  `public.visit_packets` (RLS: `authenticated` sees, inserts, updates and
  deletes only its own rows; both `authenticated` and `service_role` are
  explicitly revoked TRUNCATE, per check-schema invariant 8). No existing
  table changes and nothing is backfilled.
- `pdf-lib` and `@pdf-lib/fontkit` are new server dependencies
  (`server/package.json`), for server-side PDF composition. No client-side
  dependency changes — the browser's own `jsPDF`-based export
  (`src/utils/pdfGenerator.ts`) is unrelated and unchanged.
- `server/assets/fonts/` (new) — server-owned copies of the three font files
  already shipped in `public/fonts/`, because the server's Docker image never
  copies the frontend's `public/` directory; `server/Dockerfile` now copies
  `server/assets` into both build stages. Without this, a deployed API image
  would 500 on any packet build that needs a non-Latin font — not caught by
  any test that runs from a full source checkout, only by reading the
  Dockerfile's own `COPY` list.
- Run `cd server && npm run generate:types` after migrating: `visit_packets`
  is a new table.

## Known limitations

- **A stored packet's expiry window is fixed at 24 hours**, not a
  per-physician or per-packet setting. A clinician who needs longer must
  rebuild.
- **One process runs a background build.** The `inflight` guard in
  `visit-packet-routes.ts` is this process's own memory; a build started on
  one instance is invisible to another beyond the row itself, the same
  documented limitation the audio listening index accepted
  (`server/src/ai/audio-index.ts`). A `DELETE` while a build is `building` is
  refused rather than left to race the job's own final `UPDATE`.
- **No cancellation of an in-flight background build.** Unlike the listening
  index, there is no abort signal wired to a running packet build; discarding
  is only possible before or after, not during.
- **The manifest is not itself signed or hashed.** It travels inside the same
  zip it describes, which is enough to catch an honest bug but not to prove to
  a third party that the zip was not altered after it left the server.
- **Only the treating physician's own packets.** No delegation, no
  cross-clinician access, matching the follow-up task lifecycle's convention.
- **Retry re-runs the exact stored selection.** A clinician who wants to
  change what a failed build included must discard it and start a new one;
  retry cannot edit a selection in place.
- **The physician's display name comes from `public.profiles.full_name`**,
  falling back to their email when absent. It is not editable from this
  screen.
- **No inline attachment preview.** The dialog lists a file's name, type and
  size from `patient_documents`; it never opens the file itself, so a
  clinician cannot preview an attachment's contents before including it.

## Release and verification

Server: `cd server && npm run check:schema && npm run check:queries && npm
run check:types && npm test` — real Postgres, migrated through 0015; every
guard in `visit-packet.ts` and the route layer was falsified (deliberately
broken, confirmed to fail its test, restored) before being trusted, matching
this codebase's standing convention. Frontend: `npm run typecheck && npx
vitest run`. Browser: `npx playwright test e2e/visit-packet.spec.ts`
(no AI gateway involved — the spec writes an unsigned note and builds it
inline, which needs no stub or consent step).

No deploy, and no paid AI call, was made in building this feature.
