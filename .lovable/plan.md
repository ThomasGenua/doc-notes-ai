# Next steps for GPTDoc

## Blocked on someone else (no build work)
- **Live server update** — whoever hosts api.gptdoc.ai follows the redeploy checklist already delivered. Until then, health cards and smart phrases won't save on the live app.
- **Live sign-up test** — one Ontario doctor and one US doctor, once the server is updated.
- **Translation review** — send the review spreadsheet to native speakers.
- **Missing fee codes** — BC e-consult and Alberta/Quebec group visit codes stay blank until confirmed.

## Build next (ranked by time saved for doctors)
1. **Unsigned-notes reminder** — a dashboard card and a daily badge listing notes left unsigned for more than 24 hours, with one-click "Review & sign".
2. **Note templates by visit type** — starter notes for annual exam, follow-up, acute visit, mental health and prenatal. The doctor picks one when starting a note; templates can use smart phrases and `***` blanks.
3. **Dictation straight to a draft note** — record a visit, then get a draft SOAP note filled into the chosen template, ready for review and signing.
4. **Fee code manager** — a settings page where the practice saves its own provincial codes, so blank BC/AB/QC boxes fill in automatically after the first entry.
5. **Ontario billing file export** — export signed, billable visits (K738, K040 and others) as an OHIP-ready batch file with a validation report before download.
6. **Pre-visit intake forms** — patients fill in symptoms and medication changes in the portal before the visit; answers show on the note as a summary the doctor can insert.

## Technical details
- Each feature: a migration in `server/migrations/`, matching types in `src/lib/api/database.types.ts`, lazy-loaded views, every screen string in the six-language catalog, unit tests for rules (24h threshold, province code lookup, OHIP file format), and a Playwright check on the isolated test stack.
- Fee code manager overrides the defaults in `src/lib/provinces.ts` per practice; the defaults stay the source of truth for verified codes.
- Dictation reuses the existing transcription fallback and the SOAP regeneration function.
