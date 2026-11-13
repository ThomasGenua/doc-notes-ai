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
2. On the home page, see “Record the visit.” and “Review and approve the note.”
   Check that Pricing and Contact links work. Repeat at a mobile width.
3. Compare signup, Pricing and FAQ. They must show the same free-note allowance
   returned by `/billing/offer`, or qualified wording if it is unavailable.
   None should promise five days of unrestricted free access.
4. Check English and French. French should not promise a fully translated app.
5. On Privacy, check the published contact and processor description. No
   placeholder contact, developer environment-variable names or unsupported
   certification claims should appear.
6. With a synthetic patient only, save a working visit, attach a note, review
   and sign it, then open filing. Each action must retain its existing gate;
   neither autosave nor signing should mark the note filed in the EMR.

Local automated coverage includes public allowance edge cases, signup/public
copy, signing and handoff boundaries, translations and prerendered HTML.
Physical microphone testing, native-speaker review, clinical approval and
verification of the actual server configuration remain separate checks.
