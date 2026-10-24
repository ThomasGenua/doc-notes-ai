# Document inbox, speaker continuity and clinic handoffs

Apply `0040_speaker_continuity.sql` and `0041_task_handoffs.sql` using the
migration connection, before deploying the matching API and frontend. These
are additive migrations; they do not approve a clinical release, enable AI,
or configure an external EMR. Use the restricted API role with RLS enabled.

## Document review inbox

On **End of Day → Document review inbox**, select a review status, review a
document, or page through the physician's own documents. Initial loading reads
metadata only: it does not extract text, fetch originals, or approve anything.
“Approved copy” describes the stored review, not a newly checked original.

**Check originals on this page** checks at most twenty records, with at most
three concurrent, bounded storage requests. Source identity and chart binding
are checked again after those requests. Changed or unavailable originals are
reported explicitly. Opening the existing review dialog independently checks
the original before editing or approval. Archived charts are read-only.
An abandoned extraction is flagged after six minutes, not called complete.

Pagination is by upload timestamp and ID, not an exhaustive clinic results
inbox. An empty page is not a claim that every result has been followed up.

## Speaker continuity

Within a completed retained-audio listening index, open **Audio speaker review
→ Link reviewed voices across minutes**. Listen to the candidate passages,
select voices, and explicitly confirm that they represent the same participant.
Matching provider labels alone never link voices.

Selecting an existing linked voice includes its confirmed group. Choose a
single role to resolve conflicting roles, or explicitly clear the assignment.
Role changes then apply across that group. Unlink removes only the selected
members; a group with one remaining member is dissolved. **Undo last speaker
change** restores one prior state. Neither action edits the transcript or note.

Writes require the current index version, source object identity, active owned
chart and current consent. Identical retries of the latest mutation are replayed;
stale edits are refused. Refresh before retrying a superseded operation. The
legacy single-role endpoint remains available and increments the same version,
invalidating pending edits and undo from newer clients.

## Team handoffs

The dashboard exposes **Clinic team handoffs** to signed-in users, including
staff who cannot open the clinician's End of Day screen. It also appears on
End of Day. It is omitted from the fictional demo dashboard.

An active practice owner, administrator or provider can select an existing
open, physician-owned task and an existing active colleague. The shared title
and instructions start blank. Write and check only what that colleague needs;
confirm the sharing checkbox before assigning. This does **not** grant chart
access or automatically copy the patient name, source task or note.

Staff can acknowledge, request clinician attention, then report readiness for
confirmation. The task owner can accept, cancel or reassign. Staff submission
and clinician acceptance record the handoff state only: neither completes the
underlying clinical task, places an order, contacts a patient, or proves that
an action happened in an EMR.

Source edits or chart archival stop staff access; the clinician must inspect
and explicitly share the current source again. Membership removal and
reassignment remove the former colleague's access. Reparenting/deleting the
source task removes its prior handoff and events. Deleting the assigned account
under the existing account-purge workflow nulls the colleague reference and
cancels the handoff while preserving the clinician's record.

Version checks and the latest retry identity prevent silent overwrites. Event
history is append-only, scoped to the task owner and current authorized
assignee, and included in the owner's patient access bundle. Generic data and
RPC endpoints do not expose the handoff tables or helper functions. General
audit entries contain operation/version metadata, not shared instructions.

The colleague/task options list has explicit limits; the handoff list is
paginated. Neither is a complete clinic worklist. Practice membership is managed
separately; this feature does not invite staff or grant new global permissions.

### Practice membership

Handoffs, away coverage and the shared form library all trust practice
membership, so nobody can be made someone's colleague from inside the app.
Through the API an account can only enrol itself, as owner, in a practice it
created (which is what practice creation and onboarding do). A membership's
account and practice never change once written; an owner can still change a
colleague's role or deactivate them. An operator adds colleagues directly in
the database, after confirming with both people:

```sql
INSERT INTO public.practice_members (practice_id, user_id, role)
VALUES ('<practice id>', '<colleague account id>', 'provider');  -- or 'staff', 'admin'
```

Before migration 0047 any practice owner could add any account id, and the
public directory returned account ids. To review memberships written before
then, list every member who did not create the practice and confirm each one
with the clinic:

```sql
SELECT p.name, m.user_id, m.role, m.is_active, m.created_at
  FROM public.practice_members m JOIN public.practices p ON p.id = m.practice_id
 WHERE p.created_by IS DISTINCT FROM m.user_id
 ORDER BY m.created_at;
```

## Offline recording and physical-device evidence

The existing language capture runner evaluates text-to-note outputs. This new
offline tool complements it with actual recording-byte identities, transcripts,
notes, human review attestations and device observations. It makes **no network
requests** and does not enable or invoke a paid provider.

From `server`, run:

```sh
npm run qualify:recordings -- --build <full-candidate-SHA> --template
npm run qualify:recordings -- --build <full-candidate-SHA> --manifest /path/to/synthetic-manifest.json --hashes
npm run qualify:recordings -- --build <full-candidate-SHA> --manifest /path/to/synthetic-manifest.json
```

The template is an empty, valid manifest, not completed evidence. Supply actual
operator-captured synthetic recordings and outputs; never use live patient
information. Keep recordings beneath the manifest's directory with relative
paths. The tool rejects path escapes/links, limits manifest and recording sizes,
streams byte hashing, and reports no captured transcript/note text.

The typed, strict schema is in
`server/src/ai/evals/recording-qualification.ts`. A recording entry contains:

- unique `id`, `language` (`en/fr/es/pt/zh/ja/it`) and `scenario`;
- `audioPath`, SHA-256 `audioHash`, actual `provider` and `model`,
  `capturedBy`, ISO `capturedAt`, captured `transcript` and `note`;
- authored-before-capture `checks`: `field` (`transcript`/`note`), `kind`
  (`dose`/`negation`/`speaker`), exact `text`, and Boolean `present`;
- measured `processingSeconds` and `correctionSeconds`;
- exactly one review per role (`clinician`, `fluent-reviewer`), with `reviewer`,
  matching `language`, `evidenceHash`, ISO `reviewedAt`,
  `listenedToOriginal: true`, `criticalErrors` and Boolean `approved`.

Provide both `dose-negation` and `speaker-switch` scenarios for each of seven
languages: fourteen cases. Dose/negation cases require both kinds of check in
both captured fields; speaker-switch cases require attribution checks in both.
The exact-phrase screens catch regressions, not clinical meaning or all errors.
Use a genuinely fluent, clinically qualified review process for each language.
The same qualified person may attest both roles; the tool does not verify their
credentials or truthfulness. Review against the original recording, not just
the listed checks. The human review must report zero unresolved critical errors.

Run `--hashes` after capture to obtain each evidence hash. Bind human approvals
to those hashes. Changing the audio identity, output, expected facts, provider,
model, build or measured timings invalidates prior approvals. Review timestamps
must be after capture and not in the future. Missing, duplicate or stale
evidence cannot pass. Store the manifest/capture logs in a controlled evidence
location; do not commit recordings or captured content to this repository.

Device entries require `profile`, `scenario`, matching `build`, `operator`,
`observer`, actual `device`, `browserVersion`, `microphone`, `audioOutput`, ISO
`performedAt`, `physicalClinicDevice: true`, `outcome`, an `evidenceReference`
and `deviations`. Every combination below is required by this initial matrix:

- profiles: `desktop-chrome`, `desktop-edge`, `ios-safari`, `android-chrome`;
- scenarios: `capture-playback-export`, `audio-focus-interruption`,
  `network-retry`, `reload-recovery`, `two-tab-conflict`, `keyboard-zoom`.

Record screen-lock/call or Bluetooth interruptions as applicable to the device.
Use the detailed expectations in [scribe-review-pilot.md](./scribe-review-pilot.md).
An absent, failed, duplicate, future-dated, other-build or unresolved-deviation
exercise remains NOT_RUN/FAILED. Automated Chromium tests with fake microphones
are **not** physical-device evidence. This is an explicit initial matrix, not
a claim of support for every operating system/browser combination.

Exit 0 means this synthetic evidence set and human attestations validate for a
supervised pilot; 1 means required evidence is missing/failed; 2 means malformed
input. This validates evidence bindings, not its authenticity, and does not
replace production, privacy, legal, clinical or language-release sign-off.

## External gates still NOT RUN

- Actual clinic-device exercises and real-provider recording reviews.
- Fluent clinical review of translations and language behavior.
- First Canadian clinic's exact EMR product/version/province, approved vendor
  documentation, sandbox access, authorization and successful filing receipt.
  The qualification report deliberately leaves `emr: NOT_RUN`; manual exports
  are not a live connector. No vendor is guessed or activated.
- Canadian production-host, backup/restore, operational and legal sign-off.

Existing CI repair is outside this change. No tests, thresholds or workflow
checks are disabled to accommodate it.
