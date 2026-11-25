# Scribe workspace and clinician editing

See [spoken phrase shortcuts](./clinic-callbacks-and-shortcuts.md#a-spoken-phrase-without-ambient-triggers) for microphone consent, exact phrase names and preview-before-insertion.

This increment builds on recording-upload recovery (PR #159). It does not enable a live EMR connection or change the pilot's clinical scope.

## Functionality

- **Resume an unfinished visit:** the server saves transcript, original AI draft, edited note, speaker labels, template snapshot, languages, section locks, source-review checkpoint and included recording IDs. A clinician must confirm the patient and explicitly take over a saved visit. The previous editor becomes read-only; local unsaved text remains visible until the clinician chooses to replace it.
- **Reusable phrases:** physician-private shortcuts with required `{{field}}` values, preview and explicit insertion at the editing cursor. No seeded normal findings or inferred patient facts. Phrases must not contain patient-specific information.
- **Protected sections and selective revisions:** locked sections retain their exact original text, including whitespace. Missing, duplicate or reordered headings fail closed. Section-scoped revisions also protect every other section. Clinicians can reject individual contiguous changes before applying a revision. Locks are editing controls, not clinical approval or signing.
- **Voice editing instructions:** separate, consented microphone capture fills the revision instruction box. It does not automatically request or apply a revision, approve a note, or file it. An overlong command must be edited before submission; it is not silently truncated.
- **Participant attribution:** distinguish clinician, patient, interpreter and other speakers; add clinician-entered names such as a caregiver's name. For an unattached, saved-service-enabled visit, **Speakers → Correct participant attribution** opens a separate review. The original edited note and locks remain unchanged while the clinician adjusts labels and text. An optional, consented AI comparison is read-only. Compare both versions and confirm the exact wording. Applying retains the original as read-only history, clears old locks and source-review marks and does not attach or sign a note. Cancel leaves the original intact.
- **Canadian EMR preparation:** typed adapter contracts and a readiness panel explicitly distinguish manual export from live filing. No vendor adapter, credential input or live writeback is enabled.

## Persistence and safety boundaries

Pending speaker changes and a revised text, if edited, autosave in the same owned workspace as the original (not browser storage). Taking over restores the pending correction. An unresolved correction blocks the server's attach transaction, even if an older client calls it. Up to five prior edited versions are retained in that workspace; reaching the cap refuses another correction rather than dropping the oldest one. The workspace byte limit still applies. Closing/discarding the workspace follows its existing retention policy. Attached and signed notes use their existing correction/addendum flow.

Applying waits for the exact pending text and speaker changes to be acknowledged by the server. After a reload the clinician must compare and confirm again. A client that does not understand correction history cannot overwrite a pending correction or remove an archived version.

Migration `0025_scribe_workspaces.sql` must be applied before deploying the API and UI. Both new tables enforce physician-scoped row-level security. Workspace actions also verify ownership of an active patient and the appointment-to-patient binding. Workspaces are not exposed through the generic data API.

Only one workspace is active per physician/patient/appointment scope. Transaction locks, versions and owner-session checks reject stale writes. The last mutation's exact contents can be replayed after a lost response. Attaching the clinical note and closing the workspace happen in one transaction; retrying cannot insert another note. The saved clinical note remains pending review. The original AI draft remains distinct from clinician edits.

No workspace PHI is persisted in browser local/session storage. Autosave is debounced: wait for **Visit saved on server** before switching devices. An unsaved change may still be lost if the browser or device terminates. A server acknowledgment is not a backup guarantee. Microphone capture, unsent audio and the editor's in-memory undo stack do not transfer. Stop recording, finish recovery saves and renew consent on the receiving device. Existing recording retention/recovery rules remain separate.

Source-review marks restore only for exactly matching source content, patient and encounter; marks for changed statements are removed. Restored checks do not substitute for clinical review. Ambiguous attachment responses freeze editing until reconciled. Retained recording cleanup happens only after a confirmed note save; a cleanup failure must not prompt a second attachment.

Active workspace payloads are bounded to 350,000 serialized characters, with separate field/count limits. Rejected saves show an error and permit corrected contents to be saved. Attachment/discard clears the workspace payload, retaining a small closure record for retry reconciliation. Patient access exports include unfinished visits but omit owner-session, mutation and hash fields. Account deletion removes the new tables in dependency order.

There is no new automatic expiry for active workspaces. Include them and phrases in the operator's approved retention, backup, restore and deletion procedures before a pilot. Do not treat discarding an unfinished workspace as purging a clinical record or its backups.

## Qualification and release gates

Automated coverage includes exact section preservation, individual revision acceptance, stale proposals, phrase expansion, named participants, review restoration, immutable retries, cross-chart delayed responses, ownership conflicts and atomic note attachment. Database tests use a disposable PostgreSQL instance with the non-bypass application role. Browser checks use synthetic records, a fake microphone and a local model/transcription stub: they do not establish clinical model accuracy.

Before clinical rollout:

1. Run the full CI gates and deploy the migration through the normal backed-up release process.
2. Qualify real device/browser handoff and audio recovery, including interruptions and slow/offline networks. The local browser suite is not mobile microphone qualification.
3. Review French, Spanish, Portuguese, Chinese, Japanese and Italian interface wording with native-speaking clinicians, and separately qualify each real transcription/model language workflow.
4. Verify retention, access export, deletion and backup restore with the deployment's actual storage and privacy configuration.
5. For live EMR work, obtain the clinic's vendor and province, approved API/sandbox documentation and access. Then qualify exact patient matching, authorization, reviewed-document hashes, duplicate prevention and filing receipts with that vendor. Manual OSCAR Pro, PS Suite, Accuro and Med Access export profiles are not live integrations.

Local qualification results are recorded in the pull request. No production deployment, real-model evaluation or live EMR test is implied by passing local tests.
