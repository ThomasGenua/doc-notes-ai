# Clinic continuity qualification

Scope: PDF draft navigation/conflict review, exact PDF archives, verified clinic
invitations, accepted coverage with deliberate handoffs, operational pilot counts.
See `connected-clinical-workflows.md` for behavior, boundaries and release gates.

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

## Pending final rerun — do not treat as release approval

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
