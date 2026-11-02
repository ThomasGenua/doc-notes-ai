# PDF export, consent and feature-gate recovery

## Observed failures

Main CI run `41359836282` on merge commit `76652904` failed PDF export and
care-draft feature-gate browser cases. The PDF trace shows `/pdf/export` returned
HTTP **429**, with a 30-request/60-second allowance and `Retry-After: 7`.
Preview and autosave returned 200. This was not evidence of corrupt PDF rendering.
The browser test waited for a download even though export had been refused.

The earlier PR run `41357563552` also exposed an API-restart/consent race. The
restart scenario checked the consent box then stopped the API without waiting
for the asynchronous consent write. That case passed on the later main run;
the intermittent failure must not be described as a proven universal outage.

## Changes

- Consent visibly distinguishes notice loading, saving, confirmed and failed
  states. Failure remains fail-closed. Notice reload is read-only; it does not
  grant consent. Saving again requires an explicit confirmation/retry action.
  A notice conflict requires reload and renewed confirmation. Old patient or
  unmounted responses cannot enable a different chart. No automatic replay or
  raw provider-error logging is introduced.
- The real restart test now waits for the consent response and saved state
  before stopping its own API. A separate browser scenario deliberately fails
  notice lookup and interrupts consent transport, checks that the transcript
  remains, and explicitly recovers without generating a note.
- PDF export shows progress and an unconfirmed-export state. A rate-limit
  countdown honors the server response, including while loading saved versions.
  Countdown completion does **not** submit a request. Explicit retry reuses the
  same copy ID and reviewed content, so an unconfirmed write cannot create a
  second archived copy. Editing answers clears approval, preview and copy ID.
- After an acknowledged archive response, downloading again uses the exact
  returned bytes without another archive request. The interface does not claim
  that the browser finished saving a file; it asks the clinician to check.
- Read-only PDF draft listings/history reads use the existing read allowance.
  Inspection, rendering, preview, export, reexport and template writes retain
  the stricter workflow allowance. Global and production rate-limit values are
  unchanged; no CI-only higher workflow allowance hides the recovery behavior.
- The PDF browser scenario injects one rate-limit response, then exercises real
  rendering/archive/download. It permits only bounded, explicit recovery from
  further 429 responses. Other errors fail immediately. The resulting PDF field
  contents and exact bytes on repeat/history download are still checked.
- Shipped browser tests assert care drafting is disabled and manual decision
  documentation still works. The existing enabled scenario runs separately,
  tagged `@care-drafts-enabled`, against the localhost model stub with the flag
  enabled for that one test API. Production defaults are unchanged.

## Verification and release boundary

Follow-up to run `41525458006`: all non-browser jobs passed, as did PDF
recovery, the explicit consent-outage case and the isolated storage groups.
The recording browser case hit the real notice-read allowance (429,
Retry-After 11/10 seconds); its helper now performs one explicit UI retry after
that deadline, waits for acknowledged consent and fails on any other error.
Only that observed cooldown extends the test budget, not a whole-test retry.
The separately enabled care-draft API also needs
`AI_DATA_BOUNDARY_ACKNOWLEDGED=true` for its **localhost stub**. That flag is
scoped to the one CI invocation and asserted before the UI action. Neither
change alters a production default or qualifies a deployment's data boundary.

Run frontend typecheck/build, consent/PDF/API-client/scribe/autosave regressions,
server rate-policy tests and the complete Linux CI workflow. All browser groups
must pass: shipped, three isolated storage groups, care-drafts-enabled, and
full-surface. A passing unit mock or discovered browser test is not a completed
end-to-end run. Consult the final PR commit's check results for actual status.

All new browser cases use synthetic fixtures. No real patient data, paid model
calls, live EMR changes, migration renames, production flags or deployment
changes are part of this work. Production alerts/realtime/session qualification
and the clinician-reviewed note-quality capture remain separate outstanding work.
