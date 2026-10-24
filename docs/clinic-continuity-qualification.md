# Clinic continuity qualification

Scope: PDF draft navigation/conflict review, exact PDF archives, verified clinic
invitations, accepted coverage with deliberate handoffs, operational pilot counts,
shared navigation guards for core editors, and source-inclusive coverage review.
See `connected-clinical-workflows.md` for behavior, boundaries and release gates.

## Follow-up qualification (2026-10-15, synthetic records only)

This supersedes the pending rerun below. No production records or vendor services
were used. Docker was unavailable; a fresh isolated PostgreSQL 17.11 cluster on
loopback port 55463 was used instead, with a non-superuser, non-BYPASSRLS API role
and a separate administrator connection for synthetic fixtures. The isolated
server was stopped after qualification; its synthetic data files were retained.

- Fresh replay: **169 migrations applied**, two existing Supabase-only files
  explicitly skipped (171 total). No migration was changed by this increment.
- Restricted database/API regression batch: **46 passed / 5 suites**, including
  exact template version read/write round-tripping and stale-write rejection.
- Schema invariants, generated types (111 tables), and query checks passed. The
  query checker reported 63 references it cannot inspect statically; this is not
  proof that every runtime query is covered. Aggregate pilot reporting ran.
- Frontend and server type checks passed. Changed frontend lint had zero errors;
  existing dependency/refresh/`any` warnings remain, plus an intentional monotonic
  generation-ref cleanup warning in the letter-draft hook.
- Focused frontend runs passed: **144 tests / 11 files**, **32 / 6**, and the
  final auth/note/inbox regression batch **84 / 6**. These runs overlap; their
  counts must not be added as a unique-test total.
- Production build and bundle scope passed: 14 pilot screens included, 118
  non-pilot screens excluded. Existing large-chunk/import warnings remain.
- Chromium: **7 passed**, comprising two auth setups and five journeys:
  invitation review/acceptance → coverage acceptance → explicit scoped handoff;
  PDF draft recovery, conflicting sessions and exact archived bytes; new-note
  Stay/failed Save-and-leave/retry; note reload persistence; clinician isolation.
  Browser tests used the real local API and restricted database.

The browser run found and fixed an initial-auth null-snapshot redirect that lost
invitation fragments, plus an extra unsaved-work prompt after a committed note
save. Same-document invitation hash changes also reopen review without accepting
anything. Template reads preserve microsecond precision so their optimistic
version comparison does not reject every legitimate edit.

The guards cover unsigned note text/chart/visit/speaker edits, patient-bound
scribe workspaces, referral/work-note draft fields and text, handout drafts and
edits, note templates and uploaded blank-PDF mappings. They do not certify every
legacy screen, forced-close recovery, offline persistence, or clinical correctness.
Save-and-leave never substitutes for blank-form or translation-alignment review,
and does not sign, release, send or complete clinical work. Security exit cancels
queued navigation; an already-committed request cannot be undone.

## Local checks (2026-10-13, synthetic records only)

- Frontend/server type checks passed during development; frontend changed-code
  lint passed. Production build and pilot bundle scope passed (14 pilot screens,
  118 non-pilot screens excluded). Build retains existing large-chunk warnings.
- Focused frontend suite: **59 passed** across nine files, single worker. An
  earlier concurrent run exceeded the existing five-second timeout in one handoff
  test; no test timeout or assertion was weakened for the successful serial run.
- Restricted PostgreSQL regression run: **44 passed** across five suites, including
  clinic continuity, existing connected workflows, enrolment, patient export and
  account-deletion coverage. Both superuser and BYPASSRLS flags were false for the
  application role. A separate admin connection seeded/purged synthetic fixtures.
- A fresh database replay applied **169 migrations**, with the two pre-existing
  Supabase-only migrations skipped. Schema invariants, generated types and query
  checks passed. Aggregate pilot reporting ran without selecting clinical text.
- Chromium: both authentication fixtures and the PDF journey passed. The PDF test
  checked rendered export, identical archived download bytes, failed-save guarding
  across patient tabs/sidebar, retry, Stay, and Discard.

## Historical pending rerun (resolved by the follow-up above)

The invitation browser journey exposed an ambiguous SQL `email` identifier in
the invitation-options function. The two new, unreleased definitions now use
`account_email`, and the database suite explicitly reads recipient/outsider
invitation options. The final two-session browser conflict flow and additional
coverage-bound assignment assertions also need a fresh run.

Docker Desktop subsequently stopped: its startup log reported an invalid
character at the beginning of `settings-store.json`. A later read found valid
JSON (the file changed outside this task), but the engine was still unavailable.
No Docker settings were changed or reset by this task. Finish the clean migration replay, database
suite and both browser journeys after the local engine is available again.

Suggested checks:

```sh
# repo root
npm run typecheck
npx vitest run src/components/UnsavedWorkGuard.test.tsx src/lib/unsavedWork.test.ts src/hooks/usePdfDraft.test.tsx src/hooks/useAuth.test.tsx src/components/medical/ConnectedWorkflows.test.tsx src/components/medical/ClinicActionInbox.test.tsx src/components/medical/TeamHandoffPanel.test.tsx src/lib/uiMessageCoverage.test.ts src/lib/pilotMetrics.test.ts --maxWorkers=1
npm run build
npm run check:bundle-scope
npx playwright test e2e/clinic-continuity.spec.ts e2e/connected-pdf-drafts.spec.ts
npx playwright test e2e/notes.spec.ts e2e/note-navigation-guard.spec.ts
npx vitest run src/hooks/useLetterDraft.test.tsx src/hooks/useScribeWorkspace.test.tsx src/hooks/useInstructionDraft.test.tsx src/components/medical/ContinuityGuards.test.tsx src/components/medical/CoverageRequests.test.tsx src/components/medical/NoteDetailView.test.tsx src/hooks/useAuth.test.tsx src/pages/Index.test.tsx --maxWorkers=1

# server; use only an isolated synthetic database and a non-bypass API role
npm run migrate
npm run typecheck
npm run check:schema
npm run check:types
npm run check:queries
npx tsx --test src/clinical/connected/continuity.database.test.ts src/clinical/connected/database.test.ts src/authz/practice-enrolment.test.ts src/clinical/patient-export-data.test.ts src/account/delete-coverage.test.ts
npm run pilot:report
```

The local browser run used a production build at `127.0.0.1:4187` and an isolated
API at `127.0.0.1:18087`; keep frontend API origin, CORS and cookie host consistent.
No paid model calls, vendor calls, production migrations/deployment or CI changes
were made. No live Canadian EMR is enabled: exact vendor/province/approved sandbox
access is still required. Fluent clinical language review and clinician acceptance
are external gates, not established by synthetic automated tests.
