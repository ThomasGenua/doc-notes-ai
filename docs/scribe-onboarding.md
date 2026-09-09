# Scribe onboarding and isolated practice

## What ships

`/app` checks the signed-in clinician's `onboarding_progress.completed.scribe_v1`
before mounting the clinical workspace. Setup offers identity, optional practice
creation, built-in note structure and house style, an optional local microphone
level test, and an explicit review/handoff acknowledgement. Custom template
selection remains in the scribe; existing template and section-order settings
are not overwritten. Only US accounts see the optional practice NPI.

The clinic timezone is **deployment-wide**, from `VITE_CLINIC_TIME_ZONE`; setup
shows it for confirmation, not as a pretend per-user timezone preference. An
administrator must correct the deployment setting before using an incorrect zone.

Save and skip are different server states. Skip does not save the form's draft
values or create a practice. Unsaved form edits are not persisted on navigation;
the page explains this. Dashboard and Profile Settings expose `/setup` and
`/practice` so a clinician can return later. A failed initial progress read is
not interpreted as a first-time account. A background read error cannot unmount
an already-open workspace that has a known saved setup state.

## Persistence and retry contract

Apply `20260909120000_scribe-onboarding.sql` before releasing the frontend.
`complete_scribe_setup` is an allowlisted SECURITY INVOKER RPC, with the actor
derived from `auth.uid()`. It locks the clinician's unique progress row. Profile,
optional practice, owner membership and completion commit in one transaction.
Concurrent calls and retries after a lost response return the already-completed
state without creating another practice. Existing active membership is reused.
Replaying completed setup does not overwrite profile changes made later.

The existing `completed` JSON is extended, not replaced; legacy step flags,
`dismissed`, and `seeded_patient_id` are preserved. No migration deletes, renames
or reclassifies legacy sample patients. Any legacy record cleanup needs a
separate reviewed clinical-retention workflow. The old browser completion key
and patient-count heuristic are no longer consulted.

Setup completion is a UX preference, **not authorization** for any clinical API.
Consent, signing, roles and record-integrity gates remain unchanged.

## Rehearsal boundary

`/practice` is a separate document entry selected before loading `App`. It does
not mount AuthProvider, CountryProvider, QueryClientProvider, Index, telemetry,
or clinical subscriptions. Links in and out use full document navigation; a
back/forward-cache restore reloads rather than resurrecting suspended patient
state. Existing authentication cookies are untouched. Returning to `/app`
restores authentication normally, or redirects to sign-in if it has expired.
This does not modify the separate, existing whole-app demo mode.

The tutorial imports fixed demo identity/transcript fixtures and pure presentation
or formatting modules. It reuses TranscriptTurns, SoapDiffDialog, the generic EMR
formatter and the real finish-day classifier. It deliberately does **not** mount
the live recorder, AI source-review service, note editor mutation hooks, signer
or export ledger. No account identity or real patient context is passed in.

Only bounded tutorial flags are kept in the tab's `sessionStorage` under
`gptdoc.practice-encounter.v1`. They contain no free text, chart identifiers,
audio, credentials or real clinician progress. They survive reload and pause,
can be reset with Restart/Replay, and disappear when the tab session ends.
Blocked storage produces an explicit warning and keeps the exercise usable in
memory. No existing browser patient stores are read or deleted by the rehearsal.

The encounter has a deliberate duration discrepancy (months versus weeks).
Accepting the displayed diff unlocks signing review; undo resets that review.
Signing, export and EMR filing are separately simulated. Export alone leaves
the finish-day status outstanding. The persistent banner, dialog and every
simulated action explicitly identify the exercise as fictional.

## Validation and pilot observation

Automated coverage:

- `src/lib/practiceEncounter.test.ts`: transition guards, undo, storage parsing,
  finish-day rules and separation from setup progress.
- `src/pages/PracticeEncounter.test.tsx`: complete rehearsal without network or
  sockets, no reading existing patient storage, reload/replay and blocked storage.
- `src/components/medical/OnboardingWizard.test.tsx`: checked saves, retained
  entries on failure, safe retry, read-error recovery, skip and existing membership.
- `server/src/authz/scribe-onboarding.test.ts`: non-bypass RLS role, invalid input,
  injected profile failure rollback, concurrent/lost-response retries, legacy
  preservation, no clinical seeds and cross-account isolation.
- `e2e/onboarding.spec.ts`: first login, signed-in and anonymous rehearsal,
  source correction/undo, reload, zero API/socket calls during rehearsal,
  lost-success-response retry, and no clinical or pilot-metric rows.

Run the new E2E spec against the shipped build and the full-surface **test** build
using the existing Playwright setup. Run `server/scripts/seed-e2e.ts` first; it
provides a dedicated fictional onboarding account without clinical records.
Do not use production accounts, mail delivery, AI gateways or patient data.

During a pilot observation, ask a clinician to:

1. Explain which settings were actually saved and where to change them later.
2. Explain the duration discrepancy and point to the supporting source sentence.
3. Accept the diff, undo it, then explain why signing review is required again.
4. Say whether the note is in an EMR immediately after simulated export.
5. Pause/reload and finish the exercise, then locate their real workspace again.

Record time and friction in the observer's notes, not production encounter
metrics. Tutorial completion is neither training certification nor evidence
that real AI drafts are accurate. Screenshots under `docs/screenshots/` show
fictional data only. Nothing in this PR deploys or merges the change.
