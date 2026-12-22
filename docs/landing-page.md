# The landing page

`/` (and `/landing`) leads with “Finish the note while the visit is still fresh.” It identifies independent Ontario clinicians, explains record → review/edit → manually file, and shows the same fictional duration correction as the first screen of the sample visit. No measured time saving is claimed.

The primary action, **Try a sample visit**, opens the existing `/practice` exercise without signup. It reuses the product's transcript display and correction-diff tools with fixed fictional data. It does not record, generate a live AI draft, sign a real note, or transmit to an EMR. A full-document `<a>` is required: this entry deliberately never mounts the clinical application's providers. Do not replace it with a client-side router link. The secondary account action remains available, and **Try the demo** below the workflow opens the broader sample workspace.

## The rules it follows

| Rule | Why | Enforced by |
|---|---|---|
| **The account button says what it does.** "Create your account" opens `/auth?mode=signup`; "Sign In" opens `/auth`. | Sign-up is open: there is no invitation, allowlist or approval step (`server/src/auth/registration.ts`). "Request pilot access" implied a request that nobody reads, and opened a sign-in form. If access is ever gated, change the wording and the target together. | `Landing.test.tsx`, `e2e/landing.spec.ts` |
| **The preview shows only what the pilot does.** Record, review and approve, today's clinic, the EMR handoff, the safeguards. | It used to show a ranked differential diagnosis with confidence percentages, drug-interaction and pharmacogenomic alerts, and a telehealth visit, above a page saying clinical AI is off. | `DemoTour.test.tsx` (both languages, mutation-checked), `e2e/landing.spec.ts` |
| **The drafted note in the preview holds only what was said in its transcript.** Subjective and Plan; no assessment, no code. | A scribe that appears to diagnose is the claim the page denies. | `DemoTour.test.tsx` |
| **No unsupported compliance badge.** No SOC 2, HIPAA BAA, GDPR, AES/TLS claims. Code safeguards include database access control and audited disclosure. The preview explicitly leaves backup encryption/recovery verification to the operator. | Code is not proof of operational certification or a tested recovery process. | `DemoTour.test.tsx`, `Landing.test.tsx` |
| **The limits are beside the hero action.** No signup/microphone is needed for the fictional exercise; no live AI, real signature or EMR transmission occurs. The subtitle says manual copying and not a replacement EMR. A short privacy disclosure says real encounter data/audio are processed outside Canada by default. | Visitors should understand the workflow and processing boundary before opening it. | `Landing.test.tsx`, `e2e/landing-sample-visit.spec.ts` |
| **Pricing is not a five-day free trial.** The hero links to prices; the pricing section includes the server-backed free-note allowance and separate verification terms. An unknown offer never implies free clinical access. | The sample visit is not an account entitlement. | `Landing.test.tsx` (unknown/zero/positive allowance), `MarketingClaims.test.tsx` |
| **A clinic sees what a seat costs, and only once checkout confirms it.** "For your clinic" appears beside the Professional card when Stripe's clinic or office staff price is known, and links to `/pricing`, which adds up a clinic's seats. The FAQ answers "several providers" and "our front desk" from the same text as `/faq` and `/pricing` (`src/lib/publicProductCopy.ts`). | No amount is written by hand: the page shell carried an old price in its search metadata for weeks after it changed. The FAQ said we set clinics up on request, after clinics could do it themselves. | `Landing.test.tsx`, `MarketingClaims.test.tsx`, `scripts/check-marketing.mjs` |
| **The FAQ says where the recording goes.** The audio goes to an AI service; the app will not transcribe or draft until the clinician confirms the patient's consent; the consent wording says whether that service is in Canada; the default processes outside Canada; every disclosure is written to the audit log first. | It is the first question a Canadian clinician asks, and the page said nothing. Sourced from `src/lib/aiConsent.ts`, `ScribeConsent.tsx` and `docs/regulatory/phipa-privacy-impact-assessment.md`. If the deployed gateway is Canadian-resident, say so here. | `Landing.test.tsx` |
| **No link goes nowhere.** Contact opens `/contact`, Pricing opens `/pricing`, and the sample visit includes a homepage return link in every supported interface language. | Visitors must be able to ask a question, inspect costs and leave the exercise without signing in. | `Landing.test.tsx`, `e2e/landing.spec.ts`, `e2e/landing-sample-visit.spec.ts` |
| **No testimonials, no customer numbers, no vendor logos.** | None exist; see the comments in `Landing.tsx`. | The comments in `Landing.tsx` |

## Accessibility and motion

- A "Skip to content" link, a `<main id="main">` landmark, and a menu button that says whether it is open.
- The logo is decorative (`alt=""`): it sits next to the word "GPTDoc".
- The preview tour starts paused for a visitor whose system asks for reduced motion, pauses when they use Next or pick a step, marks the current step with `aria-current`, and is a labelled region. Its decorative animation is `motion-safe`.
- `LanguageProvider` sets `<html lang>` when the language changes.

## Layout notes

- The full navigation bar shows at `xl` (1280px) in English and `2xl` (1536px) in French, whose labels run about a third longer. At 1366px it fitted in English with 105px to spare and had none in French. Below that, the menu.
- The sample limits and real-visit privacy notice sit directly below the actions. The region, price and language notice sit together at the bottom of the hero. Regional links appear with Clinical research.
- **Estimate clinic costs** takes visitors straight to the clinic card, including on phones. The same calculator runs on Pricing. The owner takes the first clinician seat. Staff seats can be purchased separately. Only confirmed prices contribute to the estimate, and an invalid count hides the total until corrected.
- The secondary public pages use a menu below 1280px, with Escape returning focus to the menu button.
- The typeface, DM Sans, is served from this site (`@fontsource-variable/dm-sans`, OFL-1.1, imported in `src/index.css`). It came from Google Fonts, which sent every visitor's address to Google. `src/lib/firstPartyAssets.test.ts` fails if the page shell or a stylesheet fetches from another origin, and `e2e/landing.spec.ts` checks that the page asks only this site and the API. The content-security policy covers framing and the base address only (`deploy/nginx-frontend.conf`: no other site can show the app inside its own page). One that also limits what the page loads would need only this site, the API and the storage bucket.
- Images: the illustration is a 1000px WebP (62 KB, was a 1 MB PNG), the logo a 192px PNG (was 816px, 432 KB). `doctor-consult.png` was unused and is deleted. `public/favicon.png` is still 816px because the web-app manifest declares that size.

## Where it lives

| | |
|---|---|
| Page | `src/pages/Landing.tsx` |
| Headline, buttons and section copy | `src/hooks/useLanguage.tsx` (`hero.*`, `nav.*`, `pricing.*`, `faq.*`, `cta.*`, `footer.*`; English and French) |
| Preview tour | `src/components/landing/DemoTour.tsx` (its own English and French text) |
| Demo banner and limits | `src/components/DemoBanner.tsx`, `src/components/DemoExplainer.tsx` |

## Known limitations

For a local release check, run `npm run build` then `npm run test:public`. To test an already running local frontend container, set `E2E_PUBLIC_URL` to its origin. No real checkout, microphone, clinician credentials or clinical API are needed.

- **French wording is an implementation draft**, not reviewed by a native-speaker clinician (see `docs/multilingual-interface.md`). Other interface languages see English on this page.
- **The hero uses the actual fictional sample.** The animated product tour remains under “How a visit works.” Neither is a demonstration of AI accuracy. The sample's source and draft stay in English when the interface changes language.
- **Publishing requires updating the separate Linux server.** A merged PR does not update its running frontend. See `docs/product-clarity-release.md` for the observed mismatch and post-deployment checks.
- **The FAQ does not answer** whether a clinician can export their data on leaving, because that screen is not in the pilot.

## Local verification (CI remains disabled)

Build with the local test API origin, not a production service. Shell examples below use POSIX syntax:

```sh
VITE_API_URL=http://localhost:8080 npm run build
npm run typecheck
npx vitest run --maxWorkers=2
npx playwright test --config playwright.public.config.ts
```

The standalone public-browser config needs Chromium but no database, account, or server credentials. It checks desktop/mobile English and French, the complete fictional visit with no clinical/API/socket traffic, direct Pricing access, and prerendered content with JavaScript disabled. It does not validate real recording, AI output quality or deployed processing settings.

`prerenderPreviewPlugin` makes Vite preview resolve generated `/pricing/index.html` for `/pricing`, just as the production Nginx configuration already does. Without it, Vite's SPA fallback returned the homepage until JavaScript loaded. FAQ content is force-mounted for prerendering, with closed-state visibility applied to the actual Radix state-bearing element rather than its inner text wrapper.
