# Clinical workflow hardening

Implementation branch: `codex/clinical-workflow-hardening`. Software tests use
fictional records and a stub gateway. They do not establish clinical accuracy,
translation quality, regulatory compliance, or production deployment readiness.

## Reviewed handouts and recoverable translation

The `/instructions` API owns new handout writes. Generic data-route inserts,
updates and deletes are forbidden for `patient_instructions`. Reads remain
physician-scoped; the patient-portal data gate has **not** been enabled.

- Enqueue atomically creates a handout and durable job. A repeated physician +
  idempotency key returns the same handout; different content with that key is
  rejected. The UI reuses its key after an ambiguous response while mounted.
  Reloading recovers the job list, not the unsent form. Deliberately resubmitting
  identical text with a new request key can create another handout.
- Jobs have queued/running/failed/completed states, leased claims, bounded attempts
  and an explicit retry action. Restart-expired leases fail visibly instead of
  silently sending patient information to the model twice. Upstream execution
  is not exactly-once: a manually retried ambiguous request may have already
  reached the provider.
- Consent, current patient ownership, and gateway boundary are checked before
  transmission. Disclosure logging must succeed first. Logs and stored failure
  codes do not contain the upstream response or clinical prompt.
- Completion checks both the current lease and exact original content hash.
  Changed/archived charts cannot receive a stale result.
- Review is recorded against the hash of the source, translation, language,
  patient/note references and content version. Print/release recheck that hash.
  Content changes invalidate review and remove release atomically.
- Reviews are deduplicated for one exact content version. Release/unrelease and
  print authorizations remain separate append-only events. Deleting an unreleased
  inactive draft preserves its audit hashes, but account/patient deletion can
  cascade according to the database's existing retention policies.
- `printed` is a **print authorization**, not proof a printer produced a page.
  `released` is an **internal flag**, not a portal, email, or delivery receipt.
  The interface explicitly explains these limitations. Withdrawing the flag
  cannot recall already printed or copied material.

Migrations `20260912100000`, `20260912101000`, and `20260912102000` must be applied
before deploying the new API. Deploy the matching frontend/API together: an old
frontend attempting generic writes will now be rejected. Existing historical
release flags are preserved, not retrospectively represented as reviewed.

## Explicit personal terminology

The scribe's Personal dictionary dialog supports explicit add/edit, language
scope, enable/disable, a browser-only fictional-text preview, and exact-version
undo. Saving is separate from preview. Nothing is learned from notes or charts.

Preferences are physician-only and versioned, with a history row for each change.
Undoing creation disables the preference instead of erasing audit history.
Limits: 200 entries per physician, 80 characters per term/spelling; model hints
use at most 50 enabled entries and 800 characters. Mixed/unspecified spoken
language uses globally scoped entries only. They are spelling hints, not
automatic edits or proof that a word was spoken. Never enter patient details.

## Presentation languages

`clinicalMessages.ts` extends the existing static catalog with French, Spanish,
Brazilian Portuguese, Simplified Chinese, Japanese and Italian. It covers the
scribe, note list/detail/signing controls, patient list/detail, schedule,
booking/check-in, dictionary and handout workflow. Dynamic messages interpolate
names/counts without modifying those values. Persisted clinical text, API enums,
language hints, clinic timezone, and existing document content are unchanged.

The in-app partial-coverage notice remains: this is not a claim that all nested
legacy tools or generated export documents are localized. Native-language
clinical review and broader export/font qualification are still required.
Clinical content must never be run through the interface dictionary.

`node scripts/audit-ui-copy.mjs <component paths>` inventories missing literal
copy and missing literal `ui(...)` keys. It is a migration aid, **not** complete
coverage proof: computed strings, imported helpers and descendant components
require separate inspection. `localize-clinical-copy.mjs` is a bounded mechanical
migration for the explicitly listed components, not runtime translation.

## Language-quality evidence gate

From `server`:

```sh
npm run eval:languages -- --fixtures
npm run eval:languages -- --evidence /secure/path/language-evidence.json
```

The runner is offline: it neither reads charts nor makes paid model requests.
Thirteen synthetic text cases cover seven languages plus interpreted/mixed
encounters. They screen documented negation, doses, follow-up and attribution.
The fixtures themselves are drafts requiring qualified native clinical review.
Acoustic robustness (accents, noise, microphones, overlapping speakers) is not
measured by these text cases.

Evidence has this shape; use real captured synthetic-evaluation outputs and
review metadata, not this illustrative placeholder:

```json
{
  "model": "exact deployed model identifier",
  "revision": "prompt/build revision",
  "fixtureHash": "hash printed by --fixtures",
  "outputs": { "en-documented-facts": "captured model output" },
  "reviews": [{
    "caseId": "en-documented-facts",
    "reviewer": "accountable qualified reviewer identifier",
    "reviewedAt": "ISO-8601 review timestamp",
    "outputHash": "SHA-256 of that exact UTF-8 output",
    "approved": true,
    "fixtureReviewed": true
  }]
}
```

Missing output → `not_evaluated`; failed text rules → `failed_screening`; rule
pass without matching review → `needs_qualified_review`; both → `reviewed_pass`.
The process exits 2 unless every case qualifies. Output or fixture changes
invalidate the corresponding evidence. Rules deliberately err on the side of
flagging and may flag correctly negated alternatives; revise/adjudicate the
evaluation with qualified reviewers, never invent a confidence percentage.

This validates the supplied evidence shape/content bindings, not reviewer
credentials or evidence authenticity. Keep approvals in a controlled process.
It is an explicit release-check command, not an automatically enforced hosted
deployment gate. No model/language is clinically approved by this change.

## Prior authorization and baseline fixes

The dedicated prior-auth draft endpoint is non-streaming, validates its fields,
requires a named owned chart and recorded consent, and logs disclosure. The UI
requires chart selection and resets consent/clinical fields on patient change.
It does not submit anything to an insurer. The prior-auth view remains gated.
This overlaps the function fix in open PR #129; do not merge both blindly.

The baseline also fixes react-resizable-panels v4 wrapper names, typed fetch
mocks, Windows ESM paths in configuration tests, and a failed-setup teardown
that previously hung the middleware suite. Local Playwright may use
`E2E_PREVIEW_PORT` to avoid another project's server. Set
`SCHEDULER_DISABLED=true` for isolated browser tests; the translation worker is
independent and still runs.

## External release dependencies

- GitHub Actions on main reported on September 12: “The job was not started
  because an Actions budget is preventing further use.” No budget or spending
  settings were changed. Re-run hosted CI after the account owner restores it.
- GitHub returned no deployment records. A live production version has not been
  independently verified; this branch has not been deployed.
- The first real EMR integration needs the vendor, clinic country, approved
  sandbox account/API documentation and an authorized credential path. No vendor
  endpoint was guessed, and no EMR patient data was read or written.
- Existing EMR-specific copy/download formatting and manual handoff receipts
  are not a vendor API connection. The first adapter must match an explicit
  sandbox patient ID, bind every submission to the signed note plus addenda,
  handle ambiguous writes without blind retries, and require a vendor receipt
  before marking interface delivery confirmed. Test wrong-chart rejection,
  stale content, auth expiry, retries and amendment delivery with fictional data.

## Continuation: editable handouts, recovery and document fonts

Migration `20260912110000_instruction-edits-and-drafts.sql` adds physician-scoped
server drafts and append-only content snapshots. Saving a revision requires the
displayed content hash, a reason, and explicit alignment confirmation when a
translation is retained. It invalidates prior review. Released copies must be
withdrawn before editing; downloaded or printed copies cannot be recalled.
History starts with the version present at migration, not reconstructed earlier
versions. The UI shows the latest 50 snapshots. Chart/account deletion still
cascades through these records; this is not immutable external archival storage.

Drafts autosave after 700 ms and can be explicitly saved, recovered or discarded.
Only server-acknowledged text is recoverable. A version conflict preserves local
edits until the clinician chooses to reload; no last-writer-wins overwrite.
Ambiguous saves replay the same mutation key, and submission uses a stable
request key. Discard/submission clears source text and leaves a version tombstone
to prevent delayed saves resurrecting it. There is no automatic draft expiry;
retention follows explicit discard/submission and chart/account deletion. No
browser-persistent draft cache was added. Existing unrelated local storage is
not covered by that claim.

Clinical-note PDF export now loads self-hosted modified Noto Latin, Simplified
Chinese or Japanese fonts and waits for download completion. The document
language changes presentation labels, never clinical text. Unsupported glyphs
fail explicitly instead of silently disappearing. Supplementary-plane characters
are currently refused by the jsPDF path. The font licenses, pinned upstream
revisions and build hashes are in `public/fonts`; rebuild with the pinned
fontTools version in `scripts/build-document-fonts.py`. Large CJK fonts load only
when needed. Seven fictional, multi-page QA documents are generated with
`node scripts/qa-document-pdfs.mjs`; visual rendering is a required check, not a
substitute for native clinical-language review. Legacy HTML print paths remain
separate from this PDF implementation.

## Capturing and qualifying actual model outputs

Do not run a capture without the owner's explicit gateway and spending approval.
Use a dedicated gateway credential and provider-side budget restriction: the
13-call / 1,024-output-token-per-call bounds are not a currency cap. The capture
uses only the repository's synthetic fixtures and the production default
`voice-to-note` prompt builder. It does not qualify audio recognition, custom
templates, chart context, personal terminology or every possible clinical case.

From a clean committed tree, with `LANGUAGE_EVAL_GATEWAY_URL` and
`LANGUAGE_EVAL_GATEWAY_KEY` supplied through an approved credential mechanism:

```sh
cd server
npm run eval:languages:capture -- --allow-paid --max-calls 13 --out NEW_DIRECTORY
```

The directory must not already exist. Append-only numbered JSON/HTML snapshots
retain completed responses if a later call fails; failed/ambiguous calls are not
retried. No credential is written into evidence. Capture never populates review
approvals. Qualified reviewers must examine fixtures and outputs, record findings
and provenance in the controlled review process, then add the matching reviews
to the final JSON. Conservative substring flags must be resolved through fixture
revision and a new capture, not silently overridden.

```sh
npm run check:language-release -- --revision EXACT_CAPTURE_COMMIT --evidence APPROVED_JSON
```

This fails closed for missing cases, review, changed output, stale prompt/model
contract, different source revision or future review dates. The Unicode scorer
preserves accented and CJK characters. Metadata cannot prove reviewer identity
or gateway authenticity: evidence needs access-controlled independent review.

Commit approved synthetic evidence separately at
`release-evidence/languages.json`, preserving its original capture source SHA.
Run the **Language release evidence** manual workflow with that source commit
and the separate evidence commit. It executes no paid calls and performs no
deployment. The release checklist requires this check, but external hosting and
branch-protection settings are not modified or made mandatory by this workflow.

Continuation verification on September 12, 2026: 1,354 frontend tests across
115 files, 20 offline language capture/scorer tests, frontend/API typechecks,
zero ESLint errors with the existing 240 explicit-any and 118 other-warning
ceilings, production build, and bundle-scope check (12 pilot screens present,
119 non-pilot screens absent). Seven three-page synthetic PDFs were rendered
and visually inspected in every supported interface language, including CJK
glyphs, page breaks, translated headings, footers and attestation placement.
The new database migration was applied earlier to the isolated synthetic
database and all 10 instruction workflow tests passed. A later full API/browser
rerun could not connect after that isolated Docker database stopped responding;
no shared Docker engine restart was attempted. Hosted Actions also remain
blocked by the account budget. These two reruns and qualified clinical-language
review remain release dependencies, not implied passes.

## Earlier local verification — September 12, 2026 (before continuation)

- Frontend: 1,340 tests passed across 113 files.
- API: 583 passed, 3 skipped, 0 failed across 586 tests with application-role RLS
  and a separate administrative connection against a fresh synthetic database.
- Selected Chrome workflows: bilingual handouts, six interface languages, and
  dictionary persistence/undo/actor isolation; 11 checks including two auth setups.
- Frontend/API typechecks pass. ESLint has zero errors; the existing warning
  ledger remains at 240 explicit-any and 118 other warnings.
- Schema invariants, generated types and query checks pass. Query analysis still
  reports 64 dynamically constructed calls that it cannot statically validate.
- Production frontend build passes; 12 pilot screens present and 119 unreleased
  screens absent from the bundle. Hosted containers, CodeQL and the complete
  browser suite have not been re-established by these local checks.
- Without evidence, the language runner returns `releaseReady: false` and exits
  2. No real model output or native clinical approval was fabricated.

For Windows test execution, use Git Bash ahead of WSL in PATH for shell-script
tests, a valid test-only 32-byte TOTP encryption key, `--test-concurrency=4` for
the API suite, and the isolated Playwright port described above. Never use a
production database or real patient records for these tests.
