# Product clarity release

This is a copy and presentation change, not a new clinical capability or a
compliance assessment. It does not change access, billing, signing, consent,
EMR filing rules, deployment configuration, or database migrations.

## What should be consistent

- Audience: independent Ontario clinicians; GPTDoc supplements the existing EMR.
- AI: configured transcription and drafting, not diagnosis or treatment advice.
- Access: the public `/billing/offer` response supplies the free-note allowance.
  Zero means no free notes; an unavailable response must not invent an offer.
  The AI trial has a separate usage limit. The licence-review target is separate
  from billing and does not create an automatic five-day lockout.
- Notes: autosave keeps working material; attaching creates an unsigned chart
  note; signing locks it. Copy/download is not confirmed EMR filing.
- Filing: the clinician confirms receipt in the EMR. The status is not a vendor
  receipt and does not imply a live PS Suite, Accuro or OSCAR connection.
- Features: PubMed search is available from Research. A drug directory is not
  an interaction checker. Language selection does not mean every screen is
  translated. No shared-clinic charts, built-in video calls or OHIP submission
  are promised.
- Support: no invented priority-response guarantee, testimonials or badges.

## Publishing on the separate Linux server

The live public pages reviewed on 2026-11-12 were older than current repository
pages (including a missing `/pricing` page). A merged PR alone does not prove
the running frontend has changed. This work does not access or deploy to that
server.

A read-only recheck on 2026-11-13 found `/version.json` reporting frontend
commit `02f060b7a83e36321c5abe8a6fc3dd200b9a3c2c`, built
`2026-09-29T19:55:30.905Z`. The reviewed main revision was `3c8ec7698a1cb2f0e6dadeb64f53dbd5e98a216f`.
Both `/` and `/pricing` returned HTTP 200, but `/pricing` rendered the app's
“Page not found” view: this is a soft 404, not an HTTP 404 response. These
observations establish a stale public build, not whether the origin, proxy or
browser cache caused it. No server or workflow configuration was changed.

Use the established [deployment procedure](deployment.md) for the actual
hosting layout. Build the frontend from the reviewed commit with the intended
public API URL, and deploy the complete build, including the prerendered route
directories and assets. Avoid mixing an old HTML snapshot with new assets.
Serve the generated route files using the existing frontend routing setup;
do not copy only `dist/index.html`. Clear any HTML/CDN/service-worker cache that
is still returning the previous release. Check the site from a fresh browser
session as well as a browser that previously visited it.

Do not change AI residency acknowledgements or provider configuration to make
the wording sound better. Confirm the deployed processor and actual handling
of identifiable audio before clinical use. See the privacy policy and
[deployment checklist](ops/deployment-checklist.md).

## Post-deployment smoke check (no patient information)

1. Open `/`, `/features`, `/how-it-works`, `/faq`, `/pricing`, `/contact` and
   `/privacy` directly. Expect the matching page, not the home page or a 404.
2. On the home page, see “Finish the note while the visit is still fresh.”
   Check that Pricing and Contact links work. Repeat at a mobile width.
   Choose “Try a sample visit”; expect `/practice`, explicitly fictional data,
   no signup/microphone request, and a working “Back to homepage” link. Complete
   the correction and simulated filing sequence. Copy/export alone must not
   show confirmed EMR filing. The separate “Try the demo” action should still
   open the sample workspace with its demo banner.
3. Check `node scripts/check-public-entrypoints.mjs https://gptdoc.ai https://api.gptdoc.ai`. It checks the actual page HTML and the anonymous monthly checkout quote; a 200 response containing an old home, a 404 screen or no price does not pass. Publish both `dist/pricing/index.html` and `dist/practice/index.html`, and the matching assets.
   Compare signup, Pricing and FAQ. They must show the same free-note allowance
   returned by `/billing/offer`, or qualified wording if it is unavailable.
   None should promise five days of unrestricted free access. The public API must allow an anonymous GET to `/billing/offer`; do not make any other billing route public. For example, `curl --fail https://api.gptdoc.ai/billing/offer` should return the offer, not a login page or a 401. Redeploy the API as well as the frontend. Check optional clinic, staff and annual amounts only when the plan is on sale and has a configured checkout price.
   Prices in this response come from the exact Stripe IDs used for checkout. Product names, catalogue defaults and database list amounts cannot identify the deployed price. Unavailable quotes show no amount; the final total and applicable taxes remain at checkout. The operator's separate `billing:check -- --require-live` readiness check can flag differences from the intended commercial policy: investigate those differences, don't change customers' rates just to fix public copy.
4. Check English and French. French should not promise a fully translated app.
5. On Privacy, check the published contact and processor description. No
   placeholder contact, developer environment-variable names or unsupported
   certification claims should appear.
6. With a synthetic patient only, save a working visit, attach a note, review
   and sign it, then open filing. Each action must retain its existing gate;
   neither autosave nor signing should mark the note filed in the EMR.

For the clinic pilot, have each reviewer compare equivalent synthetic visits
using their usual process and GPTDoc. Start timing at the end of the visit;
stop when the reviewer verifies the saved note in the correct EMR chart, not
when they sign or copy it. Record material corrections (duration, dose,
negation, speaker) separately from style edits. Use aggregate counts and
elapsed time, not patient text. The public sample contributes no pilot data.

Local automated coverage includes public allowance edge cases, signup/public
copy, signing and handoff boundaries, translations and prerendered HTML.
Physical microphone testing, native-speaker review, clinical approval and
verification of the actual server configuration remain separate checks.
