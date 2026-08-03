# App audit: login, demo mode, voice recorder

## What I checked and found

**Real login — works.** Email/password and session handling run through the real backend auth client; there are 4 confirmed accounts and 4 profiles in the database today. Sign up, sign in, magic link, password reset, 2FA and logout are all wired. Two caveats: the Google button will error on first use unless the Google provider is actually enabled on the backend (not yet verified), and the app also contains an alternate standalone-server auth path that is switched off by an env flag — dead code in the current setup.

**Demo mode — technically works, but shows an empty app.** "Try Live Demo" sets a local flag and injects a fake user whose ID is all zeros. Every screen then queries the database for that ID and gets zero rows, so the demo lands on a dashboard of blank charts and empty tables. Only 3 of ~90 views special-case demo mode. Any attempted write (create patient, generate note) fails because security policies reject the fake ID, and AI features reject it because there's no real auth token. So a prospective customer clicking "Try Live Demo" sees an empty shell, not a product tour.

**Voice recorder — works only in some browsers.** Dictation uses the browser's built-in speech recognition. That means: works in Chrome and Edge on desktop and Android; does nothing in Firefox and is unreliable/absent in iOS Safari. The UI does detect lack of support, but there is no fallback. The transcript-to-SOAP step (server-side AI) is solid and separate. Also, no audio is ever recorded/stored — only text — which is good for privacy but means nothing to replay if recognition mishears.

**Data state:** 6 patients, 0 clinical notes in the database — so most analytics/dashboard views are empty for real accounts too.

## Proposed fixes

### 1. Make demo mode actually demo something
- Add a demo data layer: a fixed set of realistic seeded patients, notes, screenings, claims and vitals served from local fixtures when the demo flag is on, instead of hitting the database.
- Block/soft-fail writes in demo with a clear "Demo mode — changes aren't saved" toast rather than a silent security error.
- Persistent "Demo mode" banner with an "Exit demo / Create account" action.

### 2. Make voice dictation work in every browser
- Keep browser speech recognition as the fast path where supported.
- Add a fallback recorder: capture microphone audio and transcribe it server-side via the AI speech-to-text endpoint, returning the same transcript the SOAP step already consumes.
- Show which mode is active and a clear message when the microphone is blocked.

### 3. Auth polish
- Verify/enable the Google provider so the button doesn't fail on first click.
- Seed a small starter dataset (or keep the existing onboarding checklist's sample-patient seeder front and centre) so a new real account isn't staring at empty dashboards.

## Technical notes
- Demo data: new `src/lib/demo/fixtures.ts` plus a demo-aware read shim, so views keep their current query calls.
- Voice fallback: extend `src/hooks/useVoiceDictation.tsx` with a WAV-encoding recorder path and a new transcription edge function; leave `voice-to-note` unchanged.
- Google auth: configure the social provider on the backend; no client changes needed.
