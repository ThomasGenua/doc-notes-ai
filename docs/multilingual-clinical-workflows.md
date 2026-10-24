# Multilingual clinical workflows

Follow-up to merged PR #127. This is an implementation for the standalone API,
not a deployment, clinical validation or completion of whole-app translation.

## Implemented

### Independent spoken, note and interface language

- The spoken-language picker adds `Mixed languages (auto-detect)`. Its persisted
  sentinel is `mul`; it is not a model language code and cannot be chosen as a
  note/handout output language.
- Transcription deliberately omits the upstream single-language hint in this
  mode. The existing automatic-detection and explicit single-language paths stay
  available. Recovery uses the existing persisted encounter-language field.
- Mixed mode requires an explicit note language before manual or live drafting.
  Language settings remain locked during recording, including a paused encounter.
- UI locale remains independent from spoken, note and handout language and from
  country, units and timezone. No patient text is run through the UI catalog.

### Interpreter attribution

- `interpreter` is a distinct transcript role. It survives normalization,
  prompting and storage rather than being collapsed into `other`.
- Before drafting, a clinician can correct a turn's role without editing its
  words. Once drafting/capture is active, or a draft exists, this control is
  read-only. Changing source text continues to invalidate existing attribution.
- Prompts tell the model not to infer an interpreter simply from a language
  switch, not to treat repeated interpretation as independent corroboration,
  and to surface conflicts instead of guessing. These are instructions, not
  evidence of model reliability. Attribution is still inferred from text, not
  speaker-separated audio; the warning remains visible.

### Reviewable bilingual handouts

The previous button called the retired edge-function name `translate-instructions`,
which was not registered in the standalone API. The replacement
`translate-patient-instructions` uses the existing configured gateway and requires
authentication, a named accessible patient, stored processing-boundary consent,
explicit request consent and a disclosure audit written before transmission.
The UI also explains the translation purpose and asks the clinician to obtain
consent for it. Consent wording and scope still need deployment-specific review.

1. Save the clinician's original text as an unreleased pending row.
2. Send it for draft translation into an explicitly chosen language. The source
   need not be English. The prompt says not to convert units, add recommendations
   or resolve ambiguity by inventing information.
3. Display original and translation side by side. Failed translations leave the
   original available for retry. Nothing automatically sends or releases it.
4. Require review of the displayed version before printing or portal release.
   The checklist includes names, dose, units, negation and follow-up timing, and
   requires the clinician to verify the language or obtain qualified review.
5. Release explicitly, or remove an existing release. Unreleased drafts can be
   deleted. All mutations check the returned result, patient and version.

The local review token covers source, translation, language, status and
`updated_at`. It resets on reload, patient/note switch and refetch. Concurrently
changed rows cause the operation to fail rather than silently report success.
The standalone API returns database JSON for reads of `patient_instructions`
so PostgreSQL microseconds survive; ordinary pg Date parsing previously truncated
the version and made valid exact-match writes fail. Other tables are unchanged.

Printing constructs DOM text nodes in a temporary same-origin frame. Clinical
text is not interpreted as HTML or put into a URL/localStorage. Both versions
and a teach-back reminder are included. Demo mode cannot translate, print,
delete or release clinical instructions.

## Boundaries and remaining work

- Review is a UI-scoped attestation, not a signed server-side review record.
  Authenticated API clients retain existing table permissions. Durable review
  provenance and server-enforced release attestations remain future work.
- Printing uses the exact locally reviewed snapshot; it does not reread the
  server immediately before printing. Native printer/page-break QA is still
  required. Portal persistence was tested, not email/SMS delivery or patient
  comprehension. No notifications are sent by this feature.
- Numeric-expression comparison is only a warning. Equal numbers do not prove
  dose, units, negation, terminology or translation correctness; locale-specific
  formatting can also trigger false alarms.
- Mixed auto-detection does not guarantee code-switching recognition. There is
  no per-language acoustic evaluation, qualified-interpreter replacement, or
  validated confidence score. Test fixtures are not evidence of clinical quality.
- New UI copy has all six requested non-English translations, but these are
  implementation drafts. Critical medical/legal copy needs qualified review.
  Many existing screens still fall back to English. Auth form text is migrated;
  verification, 2FA, magic-link, password rules, backend errors and legal pages
  are not fully localized. The coverage notice remains visible.
- A lost network response can leave a pending handout requiring reload/retry;
  this is not an idempotent background translation job.

## Verification

- Full frontend suite: **1,331 tests in 110 files** pass. After the final handout
  disclosure/printing edits, all **13 focused handout/catalog tests** pass again.
- Standalone production-browser language suite: **21 tests** pass (seven auth
  form flows plus seven practice flows at each of 390px and 1280px). Tests check
  source retention, form-state preservation, persisted locale and no overflow.
- Real browser/API/Postgres: **two workflow tests plus two authentication setup
  tests** pass. Mixed mode requires a separate output language; a bilingual row
  is translated, reviewed, released, reloaded, unreleased and deleted. The initial
  failure exposed the timestamp-precision issue above; the corrected run passes.
- Backend language, select and consent/disclosure tests: **22 tests** pass.
  Backend TypeScript check passes. No external AI calls or real patient records
  were used; a local fake gateway and disposable synthetic database were used.
- Production build and bundle boundary check pass: 12 pilot screens present,
  119 non-pilot screens excluded. No view gates were enabled.
- Frontend TypeScript remains blocked by existing five resizable-panel v4
  wrapper errors and four care-search test mock cast errors. The merged
  seven-locale/en-fr symptom-service mismatch is corrected without expanding
  that service's supported languages.

Deploy frontend and standalone API together after review. There are no schema
migrations, dependency additions, automatic patient deliveries or EMR writes in
this change. Hosted CI must be checked separately; the preceding PR's runs were
blocked by the repository's Actions budget.
