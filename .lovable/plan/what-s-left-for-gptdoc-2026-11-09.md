# What's left for GPTDoc

## Waiting on others (I can't do these)
- Live server update at api.gptdoc.ai (checklist is in Files)
- Live sign-up test for Canada and US accounts (after the update)
- Native-speaker review of the translation spreadsheet
- BC e-consult and AB/QC group-visit fee codes

## Next to build, in order
1. **Dictation to draft note** — check the existing voice note screen; fill gaps so a recording lands as an unsigned draft with `***` blanks wherever something wasn't said, never auto-signed.
2. **Pre-visit intake into the note** — patient intake answers drop into the Subjective section of the draft, clearly labelled "patient-reported".
3. **Fee code manager** — check the existing fee schedule screen; let clinic admins add their own codes (covers the missing BC/AB/QC codes).
4. **Ontario billing export** — check the existing OHIP claims screen; confirm signed notes flow into a claim file without retyping.
5. **Privacy workflow** — patient consent record and breach log for PHIPA/PIPEDA/Law 25.

Each step: look at what exists first, fill only the gaps, add tests for any rule.

## Technical notes
- Draft creation reuses `visitTemplates.ts` blank rules so unsigned-signing protection still applies.
- Fee code overrides stored per clinic via a new `server/migrations` file and `database.types.ts`.
