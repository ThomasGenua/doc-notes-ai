# What to do next

## 1. Finish what's blocking real use (highest priority)
- **Live server update:** the live app (api.gptdoc.ai) still runs the Sept 29 version, so health cards and smart phrases won't save there. I'll write a short step-by-step redeploy checklist for whoever hosts it, plus a quick "is it updated?" check they can run afterwards.
- **Live sign-up test:** once redeployed, create one Canadian (Ontario) and one US test doctor on the live app and confirm the right licence fields, billing codes and health card checks show up.
- **Translation review:** list every machine-drafted phrase per language in one file so a native speaker can review it quickly.

## 2. Make doctors faster (supports "notes signed per week")
- **Note templates by visit type** (annual exam, follow-up, mental health) that pre-fill the note with smart phrases.
- **Unsigned-notes reminder:** a daily inbox item and end-of-day nudge listing notes waiting for signature.
- **Dictation to full draft note:** one button turns a recording into a draft SOAP note ready for review and sign.

## 3. Canada-specific polish
- **Canadian privacy tools:** patient record-access requests and consent tracking under PHIPA/PIPEDA, with export.
- **Fee code manager:** let a clinic admin enter and confirm its own provincial codes (fills the BC/AB/QC gaps without guessing).
- **Ontario OHIP billing file export** for the claims screen.

## 4. Growth
- Patient intake forms sent before the visit, answers dropped into the note.
- Telehealth visit link from the appointment, with the visit auto-logged.

## Suggested order
Section 1 first (no new features until the live app works), then the unsigned-notes reminder and visit-type templates.

## Technical notes
- Redeploy uses the existing Docker Compose `migrate` service (applies 0078/0079 automatically).
- New features follow existing patterns: migrations in `server/migrations`, rules in `src/lib/provinces.ts`, all text in the six-language catalog, lazy-loaded screens, tests alongside.
