# The landing page

`/` (and `/landing`) is what a clinician sees before they have an account. It has one job: say plainly what the pilot is, and get the right person to the sign-up form or the demo.

## The rules it follows

| Rule | Why | Enforced by |
|---|---|---|
| **The account button says what it does.** "Create your account" opens `/auth?mode=signup`; "Sign In" opens `/auth`. | Sign-up is open: there is no invitation, allowlist or approval step (`server/src/auth/registration.ts`). "Request pilot access" implied a request that nobody reads, and opened a sign-in form. If access is ever gated, change the wording and the target together. | `Landing.test.tsx`, `e2e/landing.spec.ts` |
| **The preview shows only what the pilot does.** Record, review and approve, today's clinic, the EMR handoff, the safeguards. | It used to show a ranked differential diagnosis with confidence percentages, drug-interaction and pharmacogenomic alerts, and a telehealth visit, above a page saying clinical AI is off. | `DemoTour.test.tsx` (both languages, mutation-checked), `e2e/landing.spec.ts` |
| **The drafted note in the preview holds only what was said in its transcript.** Subjective and Plan; no assessment, no code. | A scribe that appears to diagnose is the claim the page denies. | `DemoTour.test.tsx` |
| **No compliance badge that cannot be pointed at.** No SOC 2, HIPAA BAA, GDPR, AES/TLS claims. Safeguards are properties of the code: database-enforced access control, a hash-chained audit log, AI disclosure recorded before data is sent, encrypted backups with a tested restore. | A certification claimed and not held is the one item on the page a buyer cannot check. | `DemoTour.test.tsx`, `Landing.test.tsx` |
| **The limits are in the first screen.** The subtitle under the headline says clinical AI is off, and that it is not a replacement EMR and not operationally certified. | Not only in a FAQ below the fold. | `Landing.test.tsx` |
| **The FAQ says where the recording goes.** The audio goes to an AI service; the app will not transcribe or draft until the clinician confirms the patient's consent; the consent wording says whether that service is in Canada; the default processes outside Canada; every disclosure is written to the audit log first. | It is the first question a Canadian clinician asks, and the page said nothing. Sourced from `src/lib/aiConsent.ts`, `ScribeConsent.tsx` and `docs/regulatory/phipa-privacy-impact-assessment.md`. If the deployed gateway is Canadian-resident, say so here. | `Landing.test.tsx` |
| **No link goes nowhere.** "Contact us" goes to the Contact section of the privacy policy, which shows `VITE_PRIVACY_CONTACT`. There is no "About" link because there is no About page. | The footer had two `href="#"` links, so a visitor with a question had no way to ask it. | `Landing.test.tsx`, `e2e/landing.spec.ts` |
| **No testimonials, no customer numbers, no vendor logos.** | None exist; see the comments in `Landing.tsx`. | The comments in `Landing.tsx` |

## Accessibility and motion

- A "Skip to content" link, a `<main id="main">` landmark, and a menu button that says whether it is open.
- The logo is decorative (`alt=""`): it sits next to the word "GPTDoc".
- The preview tour starts paused for a visitor whose system asks for reduced motion, pauses when they use Next or pick a step, marks the current step with `aria-current`, and is a labelled region. Its decorative animation is `motion-safe`.
- `LanguageProvider` sets `<html lang>` when the language changes.

## Layout notes

- The full navigation bar shows at `xl` (1280px) in English and `2xl` (1536px) in French, whose labels run about a third longer. At 1366px it fitted in English with 105px to spare and had none in French. Below that, the menu.
- The language notice ("Some screens remain in English…") sits inside the hero, so it no longer leaves a gap above it.
- The typeface, DM Sans, is served from this site (`@fontsource-variable/dm-sans`, OFL-1.1, imported in `src/index.css`). It came from Google Fonts, which sent every visitor's address to Google. `src/lib/firstPartyAssets.test.ts` fails if the page shell or a stylesheet fetches from another origin, and `e2e/landing.spec.ts` checks that the page asks only this site and the API. There is no content-security policy yet (`deploy/Caddyfile` sets none); one would now need only this site, the API and the storage bucket.
- Images: the illustration is a 1000px WebP (62 KB, was a 1 MB PNG), the logo a 192px PNG (was 816px, 432 KB). `doctor-consult.png` was unused and is deleted. `public/favicon.png` is still 816px because the web-app manifest declares that size.

## Where it lives

| | |
|---|---|
| Page | `src/pages/Landing.tsx` |
| Headline, buttons and section copy | `src/hooks/useLanguage.tsx` (`hero.*`, `nav.*`, `pricing.*`, `faq.*`, `cta.*`, `footer.*`; English and French) |
| Preview tour | `src/components/landing/DemoTour.tsx` (its own English and French text) |
| Demo banner and limits | `src/components/DemoBanner.tsx`, `src/components/DemoExplainer.tsx` |

## Known limitations

- **French wording is an implementation draft**, not reviewed by a native-speaker clinician (see `docs/multilingual-interface.md`). Other interface languages see English on this page.
- **The preview is illustrative mock-ups**, not screenshots of the app, so it cannot go stale in a way the tests miss, but it is not the real screens. "Try the demo" opens the real app.
- **Link previews use the square logo.** A designed 1200×630 share image would be better.
- **The Contact link shows `VITE_PRIVACY_CONTACT`.** If the production build does not set it, the policy shows "[privacy contact not yet configured]".
- **The FAQ does not answer** whether a clinician can export their data on leaving, because that screen is not in the pilot.
