# Multilingual interface roadmap

The requested end state is the **whole interface** in English, Spanish, French,
Portuguese, Chinese, Japanese and Italian. PR #127 supplied the foundation.
The follow-up adds authentication form text, scribe settings and bilingual
handouts, **not completion of full-app localization**. See
[multilingual clinical workflows](multilingual-clinical-workflows.md) for the
implementation, tests and limitations of mixed mode and handouts.

## Implemented

Medication reconciliation, appointment editing and the month calendar also have
six-language static controls and error states, with clinic-zone date/time display.
See [clinical workflow safety](clinical-workflow-safety.md) for scope, tests and
remaining clinical/native-speaker review requirements.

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

## Pilot surface completed (this PR)

Every screen the pilot ships — dashboard, schedule, voice notes, patient list
and chart, notes list and detail, day close-out, vitals and the vitals form,
profile and security settings — plus the phone tab bar and the sidebar now ask
for every visible string through `ui()`, and every string asked for anywhere in
`src/` has all six translations. Two structural tests hold that line:

- `src/lib/uiMessageCoverage.test.ts` reads every `ui('…')` and
  `uiMessage(lang, '…')` call site as syntax and fails if a source string has no
  catalog entry. `uiMessage` falls back to English when a key is missing, which
  is the right runtime behaviour and exactly why nothing noticed the gap before.
  Dynamic arguments (`ui(item.label)`) cannot be read from syntax; they are
  counted and the count may only go down.
- `src/lib/pilotScreenText.test.ts` reads the pilot screens listed in
  `viewReadiness.ts`, the shell (sidebar, phone tab bar) and the widgets on the
  dashboard's first paint (onboarding checklist, clinical alerts, follow-up
  reminders, renewals, abnormal labs, pinned patients, the 2FA banner), and
  fails on any JSX text, shown attribute (`placeholder`, `title`, `alt`,
  `aria-label`), `toast` message, or string `label`/`title`/`description`
  property that has no catalog entry — the dashboard's stat tiles and quick
  actions were built as arrays and rendered `{stat.title}` raw, which the text
  rules alone could not see. A label on a navigation item for a screen the
  pilot does not ship is judged by the view it points at and skipped. Promoting
  a screen to the pilot holds it to this on the same commit.
- The same file measures everything a pilot screen can reach by import — the
  dialogs and widgets opened on demand — and holds the count of untranslated
  strings there at **zero**. It was pinned at 320 across 27 components when
  first measured (FollowUpReviewDialog, PatientImportDialog, NoteToTaskDialog,
  PatientInsuranceView, PreChartBriefDialog, TwoFactorSetup, …); those are
  now catalogued, so a new string in any of them without an entry fails.
- Shared helpers that produce interface copy take the translator as a
  parameter, defaulting to English (`inEnglish` in `uiMessages.ts`):
  `dispositionLabel`/`dispositionReason`, `blockingIssue`, `resolveTiming`'s
  reasons, `describeAge`, `groupChanges`, `sourceProvenance` and
  `verificationWording`. Their English lives in one place, and the catalog
  check sees each `ui('…')` literal where it is written, rather than a
  component matching the helper's English after the fact.
- Map-fed copy the syntax check cannot see through — the day close-out's
  stage labels, actions and hints, its source names, the follow-up panel's
  closure vocabulary, the commitments queue's priorities — is checked against
  the catalog by name in the unit tests beside each map.

Stored values never reach the catalog. Statuses, priorities and closure
outcomes go through explicit vocabulary maps (`statusLabel`, `PRIORITY_LABELS`,
`closureChoice`) and an unanticipated value is shown as itself; API error text
is printed, not looked up. Four sites that passed a server message through
`ui()` were removed. The note body carries `lang={note.noteLanguage}` so the
browser is told the record's language independently of the interface's.

Sentences the first pass had split into fragments around a value are single
templates with placeholders (`'Welcome back, Dr. {name}'`, `'{date} at
{time}'`, `'Checked {sources}. …'`) so word order can differ per language. The
one literal a clinician must type — `DELETE` — is deliberately never
translated, and the brand name and an example URL are exempt in the gate.

`e2e/mobile-languages.spec.ts` drives a signed-in session at Pixel-5 width
through the selector in the sidebar drawer for each language, checks the tab
bar, notes, patients and settings screens, no horizontal overflow, that the
scribe's own language preferences and the clinical API are untouched by the
switch, and that a note's text stays in its own language under a Japanese
interface. It restores English before ending.

Translations remain implementation drafts, not native-speaker sign-off.

## Visit workflow coverage (P11)

The clinical visit path now asks for every visible string through the catalog:
the scribe gate, new-consultation dialog, appointment list, appointment
reminders, patient check-in dialog and kiosk, document intake and the note
review/signing panels. `pilotScreenText.test.ts` holds those files at zero
untranslated strings, and `frenchCoverage.test.ts` audits both translation
layers:

- the legacy `en`/`fr` marketing dictionary must have the same keys in both
  directions;
- every catalog row must have a French value, and the English source may only
  appear in French for a unit, product name, code or a word genuinely spelled
  the same in French;
- the visit-workflow vocabulary is asserted directly (`Arrivée du patient`,
  `Rendez-vous`, `Signer cette note`, `Téléverser des documents`, …).

What stays English is deliberate. Note text, starter-note bodies, worksheets and
patient handouts are clinical content, not interface copy. French starter bodies
exist in `VISIT_TEMPLATES_FR` with the same blank-only rule, but
`TEMPLATES_FR_APPROVED` is false: they are not offered until a named clinician
review is recorded in [clinical French review](clinical-french-review.md). Other
non-pilot screens still render English and are reported as such on the Features
page.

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

1. ~~Dashboard, schedule, patient screens, note detail, finish-day, vitals,
   profile and settings~~ — done above, gated by test. Still open:
   authentication/recovery subcomponents and server errors, and the legal
   text. The dialogs and widgets reached from the pilot screens are done and
   checked by `pilotScreenText.test.ts`; some date displays still use English
   month names or the browser locale rather than the selected language (item 4).
2. Replace the legacy landing dictionary and English/French inline branches with
   fully covered seven-language catalogs. Have legal owners supply reviewed
   translations of Terms/Privacy; do not silently translate legal obligations.
3. Migrate the gated/non-pilot surfaces and patient portal separately. Do not
   enable gated features just to expose translated screens.
4. Continue locale-aware display formatting without changing database date-only
   values, clinic timezone semantics, parsing or medication units. Dashboard and
   note-workflow due dates and dates of birth now use the selected interface
   locale while preserving the stored calendar day; other date displays remain
   to be reviewed. Invalid dates fail explicitly rather than silently rendering
   blank or rolling into another day. Exported document formatting is unchanged.
   Distinguish pt-BR/pt-PT and Simplified/Traditional Chinese if the target
   clinics need them.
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
