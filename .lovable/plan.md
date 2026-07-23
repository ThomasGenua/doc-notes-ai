
## Scope

You said "all" — but the three options aren't equal:

- **Port features** into this app: doable and high value.
- **Point this app at EpiScribe's Express/MySQL backend**: Lovable can't host that server, and it duplicates auth/DB we already have on Lovable Cloud. **Skipping** unless you tell me you're running it elsewhere and want a REST client wired up.
- **Stash the zip as reference**: trivial, do alongside.

So the plan below covers #1 in full and #3. If you want #2, say where the backend is hosted and I'll add a thin client layer.

## What gets built

### 1. Transcript → Approve → Regenerate SOAP flow (highest value)
The EpiScribe fix you flagged: a rejected/legacy note can be sent back to the transcript stage, edited, and re-run through AI to produce a fresh SOAP note.

- New `note_status` on `patient_notes` (`draft | transcript_pending | soap_pending | approved | rejected`) plus `transcript` and `rejection_reason` columns.
- Notes list gets a status badge and filter.
- Note detail view gains two panes: **Transcript** (editable) and **SOAP** (editable). Rejected notes show a banner explaining both paths (edit SOAP + approve, or edit transcript + regenerate).
- Buttons: *Edit transcript*, *Approve transcript & regenerate SOAP*, *Approve note*, *Reject with reason*.
- Regenerate calls a new `regenerate-soap-from-transcript` edge function (Lovable AI, Gemini).

### 2. Record-while-processing scribe hook
Port `useScribeAudio` behavior into our existing `useVoiceDictation`: uploads/transcription run in the background so the mic can start a new recording immediately. Adds a small "processing queue" indicator.

### 3. Verification / consult-cap gate (adapted)
EpiScribe gates unverified users at 5 recordings. We already have roles + audit. I'll add a lightweight `identity_verified` flag on `profiles` and a soft cap on voice-note creations for unverified providers, surfaced as a banner in Settings and a blocking toast on the 6th attempt. **No KYC vendor integration** (Dojah is Nigeria-specific and out of scope) — verification is a manual admin toggle for now.

### 4. Landing hero illustration
Port the vector `hero-illustration.tsx` into `src/pages/Landing.tsx` as an optional visual. Purely presentational.

### 5. Reference archive
Copy the zip to `docs/reference/episcribe-latest-merge.zip` (excluding any `.git`) so you can browse it later.

## What is explicitly NOT ported

- Express routes, MySQL migrations, pm2, `migrate.js` — different stack.
- TanStack Router, EpiScribe's `__root.tsx`, `router.tsx`, `dashboard.*` routes — we already have routing.
- Dojah KYC (`kyc.js`) — geography/vendor mismatch.
- EpiScribe's own login/signup screens — we have Supabase auth.
- `dashboard-shell.tsx`, `dashboard.settings.tsx`, `dashboard.patients.tsx` — we have richer equivalents.

## Technical details

**Schema migration** (`patient_notes`):
```text
+ status         text not null default 'draft'
+ transcript     text
+ rejection_reason text
+ regenerated_at timestamptz
```
Backfill existing rows to `status='approved'`. RLS unchanged.

**New edge function** `regenerate-soap-from-transcript`:
- Input: `{ noteId, transcript, patientContext? }`
- Calls Lovable AI (`google/gemini-2.5-flash`) with a SOAP system prompt
- Writes SOAP back to `patient_notes`, sets `status='soap_pending'`, stamps `regenerated_at`
- Returns the parsed SOAP for immediate UI display

**Files touched**
- New: `supabase/migrations/<ts>_note_transcript_flow.sql`, `supabase/functions/regenerate-soap-from-transcript/index.ts`, `src/components/medical/NoteTranscriptPanel.tsx`, `src/components/medical/RejectedNoteBanner.tsx`, `src/assets/HeroIllustration.tsx`.
- Edit: `src/components/medical/NotesView.tsx` (status badge + filter), `src/components/medical/NoteDetailView.tsx` (dual-pane + actions), `src/hooks/useVoiceDictation.tsx` (background queue), `src/pages/Landing.tsx` (hero), `src/pages/Index.tsx` (verification banner), `src/types/medical.ts` (status enum).

**Order of work**: schema + edge function → NoteDetail dual-pane + regenerate → NotesView badges → voice hook queue → verification gate → hero → stash zip.

## Open question

Verification: OK with a manual admin-toggle `identity_verified` and a soft cap on unverified voice notes, or do you want the cap removed entirely?
