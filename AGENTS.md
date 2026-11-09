# Agent rules

- Schema changes for the app go in `server/migrations/NNNN_*.sql` and the hand-maintained `src/lib/api/database.types.ts`; the frontend talks to the standalone API, not the cloud database directly.
- Province-specific rules (licence labels, fee codes, health card formats) live in `src/lib/provinces.ts` and `src/lib/healthCard.ts` with unit tests, so every screen agrees.
- Visit-type starter notes live in `src/lib/visitTemplates.ts` with unit tests: every field is a `***` blank and nothing pre-fills a finding, so an untouched starter can never be signed.
- Privacy breach and consent directive rules (retention, who to notify, by province) live in `src/lib/privacyRules.ts` with unit tests, so the breach log and the chart warning agree.
- OHIP claim pre-fill from a signed note lives in `src/lib/ohipFromNote.ts` and fills only chart facts (patient, card, visit date), never fee or diagnostic codes.
