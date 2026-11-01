# Release verification follow-up

Baseline: main commit `d83af9798aac04f703b5d2e9887ae11db550eb3f`, GitHub Actions
run `41354402264` (2026-11-01). Frontend, API, containers and edge checks passed;
database and browser checks failed. A merged PR is not evidence of a qualified
release.

## Corrections in this follow-up

- Note cards and calendar day buttons keep their visible text in their accessible
  names. Calendar dates add screen-reader month/year context without overriding
  appointment times. Existing one-click and unsaved-work tests remain.
- Contact and consultation tests assert the current shipped page and headings.
- Research review pagination waits for the queue response and committed loading
  state, then checks whether another page exists. It still requires the saved
  appraisal to be found.
- Three `@own-storage` specifications run separately with their actual fixture
  endpoints: clinic workflow actions `19009`, document delivery `19010`, and
  decision/consult review `19011`. The main run uses MinIO `9000`. These are
  local synthetic test transports, not external integration qualification.
- Each invocation retains separate failure reports. Fixtures are restored
  between storage runs. Failures aggregate rather than silently skipping a spec.
- The 186-test serial suite has a 25-minute shipped-run budget, instead of the
  15-minute ceiling that stopped the baseline before completion. Per-test
  timeouts, zero retries, and real database/storage assertions remain unchanged.
- The OAuth/magic-link second-factor suite freezes its process's Date clock so
  a previous-step enrolment code cannot become two steps old in flight. It now
  asserts enrolment success. Production TOTP windows and replay rules do not
  change.

## Acceptance evidence

Run the final branch's frontend build/typecheck/unit tests, API build/unit tests,
database integration tests, container qualification, and all browser variants.
Use the actual final commit's CI results, not the baseline or an intermediate
green run. Test discovery alone proves neither execution nor success.

The note-quality harness has deterministic unit coverage and an offline
preflight. Its 15 synthetic cases have **not** been captured from a paid model or
reviewed by a clinician in this change. See
[`../note-quality-evaluation.md`](../note-quality-evaluation.md) for the explicit
capture and review procedure; keep that evidence private and candidate-bound.

## Production remains a separate gate

No production deployment, migration, proxy, environment setting or EMR flag was
changed. The prior read-only public WebSocket probe returned HTTP 404, not the
expected unauthenticated 401, and Render did not expose an accessible service.
This follow-up cannot certify production alerts, refresh behavior, or realtime
without the deployed commit/configuration and an authorized synthetic account.
Follow [`../audit-deployment.md`](../audit-deployment.md) and
[`release-pdf-verification.md`](release-pdf-verification.md). Do not infer that
merging these tests deploys or fixes the running service.
