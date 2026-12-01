# A new clinician's first time

What a clinician meets between the landing page and their first signed note, and the rules it follows. Found by walking the path as a new account in the shipped build — desktop, a phone, and French — and kept by `e2e/first-run.spec.ts`.

## The path

1. **Landing page → "Create your account"** opens the sign-up form (`/auth?mode=signup`), headed "Clinician Sign-Up". See `docs/landing-page.md`.
2. **Sign up**: name, country (Canada by default), email, password, agreement to the terms and privacy policy.
3. **Verify the email**: the link in the message opens `/auth`, verifies the address, and says so.
4. **Sign in → scribe setup** ("Make the scribe yours"): name, specialty, licence, note style, an acknowledgement, an optional microphone check and an optional practice visit with a fictional patient.
5. **What the account has**: how many notes are free and what GPTDoc costs afterwards, with *Start with my free notes* and *See plans*, and what a clinic plan costs. An account that already has a plan, or a seat on a clinic plan, goes straight through. See `docs/subscription-and-trial.md`.
6. **The dashboard**, which for an empty practice shows **Your first visit**: add the patient, book them today and check them in, Start Encounter, then review, sign and record the handoff.
7. **The visit**: Start Encounter opens the scribe bound to that patient; after Attach, *Open the note* leads to Sign and lock and the EMR handoff.

## Rules

| Rule | Why | Kept by |
|---|---|---|
| **Everything the sign-up and verification screens say is in the interface language**: the verification screen, the terms sentence, and every message the form sends back (missing name, missing agreement, which password rule is broken, account created, verified, failed). | The form was French and everything it answered with was English. | `Auth.test.tsx`, `EmailVerificationPending.test.tsx`, `e2e/first-run.spec.ts` |
| **The terms sentence is translated whole**, with the two linked phrases in brackets (`I agree to the [Terms of Service] and [Privacy Policy]`). | The words around a link move between languages; three fragments translated apart do not make a sentence. | `Auth.test.tsx` |
| **The password checklist is the rules a password is held to**, and nothing else. A symbol still strengthens the meter. | It listed "Contains special character" with a cross, as if it were a fifth rule. Neither the browser nor the server requires one. | `Auth.test.tsx`, e2e |
| **A one-time link leaves the address bar once read** (verify, reset, sign-in link). | Left there, a reload spent the verification token again and told the clinician verification had failed; the token also stayed in the history. | `Auth.test.tsx` (mutation-checked), e2e |
| **The country hint says what the country does**: where the account and practice are created. | It promised "units, drug databases, and billing codes"; the pilot has no drug database or billing. | — |
| **Setup names the region in words** ("Canada", not "CA"), and **says what the practice name is for**: the clinic that colleagues are invited to and a clinic plan is bought for. Somebody a clinic invited leaves it blank and accepts the invitation. | It said nothing in the pilot depended on the name; clinic invitations and the clinic plan now do. | `OnboardingWizard.test.tsx` |
| **A clinic invitation link outlasts sign-up.** Opened signed out, its id is kept in the browser (`localStorage`, seven days) through sign-up, verification, setup and the plan step; the plan step says an invitation is waiting, and the dashboard opens it for review. It is forgotten once answered or if it is not this account's. | The link's `#fragment` was lost at the sign-in redirect, so a colleague who signed up from it reached a dashboard with no invitation in sight, and was offered a personal plan instead. Only the id is kept: accepting still needs the invited, verified address. | `pendingInvitation.test.ts` |
| **Office staff start at the front desk**, not in this path. An account that is office staff, or was invited as office staff and as nothing else, and has not finished the clinician setup, is sent from `/app` to `/front-desk`, where its invitation is answered (`docs/front-desk.md`, How office staff get in). A finished setup, a clinician's role or charts of its own keep the workspace; an unreadable answer keeps the workspace. | Office staff were walked through the clinician's setup (specialty, licence), offered a clinician's plan and shown a dashboard asking them to add their first patient, into a chart of their own. | `ScribeAppGate.test.tsx`, `server/src/frontdesk/arrival.test.ts` |
| **The invitation link is kept where the redirect to sign-in happens** (`/app` and `/front-desk`). | The code that kept it sat in a route guard that was never mounted, so the link was lost at sign-in, as this rule's own row describes. | `ScribeAppGate.test.tsx`, `FrontDesk.test.tsx` |
| **An empty practice is shown its first visit**, in the words the screens use, with buttons to Patients and today's schedule. It goes away with the first patient, and is not shown while the count is loading or if it could not be read. | The first dashboard was a row of zeros whose first action, New Appointment, cannot be booked until a patient exists. | `DashboardView.test.tsx` (mutation-checked), e2e |
| **The sign dialog names who is signing**, with the account's email beneath. | It read back the email alone, for an attestation. | `NoteDetailView.review.test.tsx` |
| **Ambient scribe mode does not ask for billing codes unless this deployment runs clinical-decision AI functions** (`AI_CLINICAL_FUNCTIONS_ENABLED`), the same condition the note screen's coding widget already has, and its description says so. | It asked on every stop — sending the finished note to the AI service, with a disclosure recorded against the patient — and read the answer under names the function does not return (`icd10`/`cpt`, not `icd10_codes`/`cpt_codes`), so in the pilot nothing was ever shown for a disclosure made every time. Its switch promised "ICD/CPT codes". | `VoiceNoteGenerator.test.tsx` (both halves mutation-checked) |
| **The account emails (verification, password reset, sign-in link) are written in English, then French**, each half with the link. | They were English only. The server cannot know the reader's language when they are sent, before anyone is signed in, so it sends both rather than guess. | `server/src/email/templates.test.ts` |
| **The demo banner and the demo-versus-account table are in the interface language.** | They were English on the French sign-in page and in the French app. | Translation catalog gate |

## On a phone

The landing page says the scribe is meant to run on a phone in the room, so the whole visit was walked at 390px: schedule, booking, check-in, Start Encounter, recording, draft, attach, sign, handoff. It works end to end. What it showed, and `e2e/mobile-shell.spec.ts` now keeps (each check fails against the old layout):

| Rule | Why |
|---|---|
| **The day's grid is never wider than the phone.** Visit cards wrap their badges and buttons. | Each row of the day was as wide as its widest card, inside a scroller that hides sideways overflow: the status badge and the Start Encounter button sat past the right edge, out of a thumb's reach. |
| **On the scribe, the page heading scrolls away with the page** (below the `md` breakpoint). | The heading, a three-line description and the EMR check stayed pinned above the scribe and, with the two-factor reminder, left about half the screen for the recording controls. |
| **The two-factor reminder is not shown on the scribe**, and fits the screen elsewhere. | It is on every other screen, including the dashboard between visits. On the scribe it sat over the recording controls, and it ran 12px past a phone's edge. |
| **The note's actions wrap** (Attach, Revise, Copy). | Copy ran past the card's edge. |
| **A completed visit's status is readable.** | "Completed" was white text on a light grey badge. |

## What is still true and not fixed here

- **The server does not refuse coding suggestions in the pilot.** `ai-coding-suggestions` is not marked `clinical` in `server/src/ai/registry.ts`, so it is callable with a session token even where the interface no longer offers it. `docs/regulatory/health-canada-samd-assessment.md` records this as a scope decision with regulatory weight for whoever owns the submission, so it is left as it is.
- **The dashboard says "Welcome back, Dr. …"** on a clinician's first visit, and assumes a physician. Changing it touches every end-to-end sign-in.
- **The scribe is called three things**: "New Consultation" and "Voice Notes" in the sidebar, "Voice-to-Note Generator" on the screen.
- **French wording is an implementation draft**, not reviewed by a native speaker (`docs/multilingual-interface.md`).

## Where it lives

| | |
|---|---|
| Sign-up, verification link handling | `src/pages/Auth.tsx`, `src/components/auth/` |
| Password rules and their messages | `src/lib/passwordPolicy.ts` |
| Setup | `src/components/medical/OnboardingWizard.tsx` |
| First-visit guide | `src/components/medical/FirstVisitGuide.tsx`, shown from `DashboardView.tsx` |
| Demo banner and table | `src/components/DemoBanner.tsx`, `src/components/DemoExplainer.tsx` |
| Catalog | `src/lib/firstRunMessages.ts` |
