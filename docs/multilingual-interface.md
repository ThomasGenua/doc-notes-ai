# Multilingual interface roadmap

The requested end state is the **whole interface** in English, Spanish, French,
Portuguese, Chinese, Japanese and Italian. PR #127 supplied the foundation.
The follow-up adds authentication form text, scribe settings and bilingual
handouts, **not completion of full-app localization**. See
[multilingual clinical workflows](multilingual-clinical-workflows.md) for the
implementation, tests and limitations of mixed mode and handouts.

## Implemented

- A keyboard-accessible selector with native language names: en, es, fr, pt-BR,
  zh-Hans, ja and it. Brazilian Portuguese and Simplified Chinese are explicit
  initial variants; broader regional/script support remains a product decision.
- The existing `gptdoc-lang` preference survives navigation and reload. Older
  English/French values still work. Supported browser language preferences are
  used only when no valid saved choice exists. Disabled storage does not prevent
  in-memory switching. No account, country or timezone write is made.
- Root-level presentation-only provider covers both the clinical app and the
  isolated practice document without mounting auth, API, or telemetry in practice.
- Setup instructions, fields, validation feedback, microphone panel copy,
  practice instructions, common sidebar labels and shared source/diff labels.
- Selectors on the public site, clinical sidebar, setup, practice and auth screens.
- Sign-in, signup and password-reset form labels and navigation; scribe language
  settings; interpreter-role labels; bilingual handout actions and review text.
  Auth server errors, strength rules, verification/2FA/magic-link subcomponents
  and legal text still require migration/review.
- All catalog entries have all six non-English translations and matching
  interpolation placeholders. Translation is static and local: no translation
  service, runtime DOM rewriting or extra AI calls.
- Explicit coverage notice, source-English fallback and language metadata.
  Existing English/French legal pages keep their actual content-language tags.

## Clinical content is separate

Interface selection never changes encounter language, note output language,
patient language, note content, consent records, sign-off state or date semantics.
Those existing scribe controls remain independent. The practice transcript and
note deliberately stay in English and are labeled as such so source comparison
does not silently become a machine translation. Patient text is never sent to the
interface catalog. This feature makes no claim of clinical translation accuracy
or replacing a qualified interpreter.

Translations here are implementation drafts, not native-speaker clinical or
legal sign-off. Review critical consent, signing, privacy and handoff wording
with qualified reviewers before relying on a localized real-patient workflow.

## Required work to finish the user's full-app request

1. Finish authentication/recovery subcomponents and errors; migrate navigation remnants, dashboard, schedule,
   patient screens, scribe recording/generation/review, note detail, handoff,
   finish-day, vitals, profile and settings. Include toasts, empty/error states,
   accessibility labels, dialogs, capture failure explanations, and exports.
2. Replace the legacy landing dictionary and English/French inline branches with
   fully covered seven-language catalogs. Have legal owners supply reviewed
   translations of Terms/Privacy; do not silently translate legal obligations.
3. Migrate the gated/non-pilot surfaces and patient portal separately. Do not
   enable gated features just to expose translated screens.
4. Add locale-aware display formatting without changing database date-only
   values, clinic timezone semantics, parsing or medication units. Distinguish
   pt-BR/pt-PT and Simplified/Traditional Chinese if the target clinics need them.
5. Provide separately reviewed multilingual fictional encounters, preserving
   each source/draft pair and deliberate discrepancy, rather than translating a
   real chart or mutating the existing exercise when the selector changes.
6. Obtain native-speaker reviews and expand browser coverage to the full clinical
   workflow in each language. Fall back visibly until each screen is complete.

## Foundation verification (PR #127; historical)

- 1,305 frontend tests pass in 105 files (`--pool=threads --maxWorkers=4`),
  including full fictional practice completion in all seven languages and
  changing setup language without losing form input or issuing another save.
- 14 production-browser tests pass: every locale at 390px and 1280px, correction
  review, persisted language switch, source retention, no horizontal overflow,
  no clinical API requests or sockets, no page exceptions.
- Production build and pilot bundle scope pass (12 present / 119 excluded).
- Frontend typecheck is still blocked by the five pre-existing
  `react-resizable-panels` v4 wrapper errors in `src/components/ui/resizable.tsx`.
  No new type errors remain. The repository's Actions budget was exhausted in
  the preceding PR; do not assume hosted CI ran until it is actually green.

Run the standalone browser suite without a database or API:

```sh
npm run build
npx playwright test --config playwright.languages.config.ts
```

On this Windows host, `E2E_CHROMIUM_PATH` points to installed Chrome. The preview
server uses port 4181 and refuses to reuse an existing server.

## Highest-value next product work

These are extensions of existing capabilities, not claims that the repository
has no note review, recovery, follow-up extraction or translated instructions.

1. **Validate mixed-language and interpreter-aware encounters.** The follow-up
   adds explicit mixed auto-detect mode and a correctable interpreter role.
   It does not declare a set of expected spoken languages or establish actual
   code-switching accuracy. Next: language-pair evaluation and clinician review.
2. **Validate bilingual handouts.** The follow-up implements paired source and
   translation, version-scoped review, printable layout, a teach-back reminder
   and explicit portal release. Numeric comparison only flags differences; it
   cannot check clinical equivalence. Next: qualified language review, native
   print QA and durable server-side review attestations.
3. **Opt-in personal terminology and correction preferences.** The server already
   uses chart vocabulary as transcription context. Add a clinician-managed glossary
   with preview, scope, audit and undo; never learn silently from patient records
   or use one patient's data to bias another patient's note.
4. **One real EMR integration for the first pilot clinic.** Existing export
   profiles format text and provide manual filing instructions; they are not live
   vendor integrations. Start with an approved vendor sandbox, matching the
   patient/encounter, an idempotent handoff and a verifiable receipt. Vendor access
   and a destination clinic are prerequisites, not permission to automate an EMR.
5. **A per-language quality dashboard and release gate.** Build on current pilot
   metrics and review/follow-up evals. Measure editing burden and omissions for
   names, negation, medication/dose, timing and speaker attribution by language,
   using synthetic or appropriately consented evaluation data. Do not present an
   invented confidence score as clinical assurance.

Market cross-check: [Heidi documents independent input/output languages and mixed
language support](https://support.heidihealth.com/en/articles/8885059-what-is-heidi);
[Abridge documents note-to-source review](https://support.abridge.com/hc/en-us/articles/30235128433811-Verify-a-Note-With-Linked-Evidence).
The priority order above is our product judgment based on this repository's
existing features, not evidence of validated demand from this app's doctors.
