
# Next build — four parallel tracks

You picked "all", so this plan covers all four focus areas. Each track is independently shippable; I'll build them in the order below so early wins land fast.

---

## 1. Landing polish + SEO

- Add an **FAQ** section (accordion, EN/FR) covering: data safety, HIPAA/GDPR, pricing, cancellation, supported specialties, EHR import.
- Add a lightweight **testimonials / social proof** strip (3 quotes, avatars are initials + role — no fake photos).
- Tighten hero copy: sharper value prop line + one supporting sentence, keep the current two-column layout.
- **SEO in `index.html`**: keyword-focused `<title>` (<60 chars), `<meta description>` (<160), `og:title/description/type`, `twitter:card`, canonical.
- **Structured data**: `Organization` + `SoftwareApplication` + `FAQPage` JSON-LD (FAQPage generated from the FAQ items so they stay in sync).
- Add `<h1>` audit (one per page), `alt` text on all landing images, `loading="lazy"` on below-the-fold images.

## 2. Onboarding flow (new clinician first-run)

- **Welcome checklist** on `/app` first visit: "Complete profile → Add first patient → Try voice dictation → Generate first SOAP note → Explore Evidence". Persists per-user in a new `onboarding_progress` table (RLS: user reads/writes own row only).
- **Guided tour** overlay inside `/app` (reuse the existing `DemoTour` pattern) that highlights sidebar sections; dismissible + resumable from the checklist.
- **Sample patient seeder**: one-click "Load a demo patient" button that inserts a single anonymized patient + one note + one screening under the current user, tagged so it can be removed in one click.
- Empty-state improvements on Patients, Notes, and Evidence pointing back to the checklist.

## 3. Billing & subscriptions (Free / Pro $44 / Pro+ $65)

- Enable Lovable's built-in Stripe payments (Pro plan required — I'll confirm before enabling).
- Create three products: Free, Pro $44/mo, Pro+ $65/mo.
- **Plan gating** via a `useSubscription` hook + `subscribers` table (user_id, plan, status, current_period_end). Free tier limits: capped monthly notes, no Evidence advanced filters, no combined PDF pack, no RPM dashboard. Pro unlocks everything except multi-office + analytics dashboard, which are Pro+.
- **Billing page** under Settings: current plan, upgrade/downgrade, "Manage billing" → Stripe customer portal, invoices list.
- Webhook edge function to sync subscription state on `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`.
- Soft paywall components (`<UpgradePrompt feature="…"/>`) shown inline when a Free user hits a gated feature.

## 4. Practice analytics dashboard (Pro+ gated)

New `AnalyticsDashboardView` under the sidebar, physician-scoped, all queries in RLS-safe views:

- **Documentation impact**: notes created/day (7/30/90d), avg time from transcript → approved SOAP, regenerations per note.
- **Screening throughput**: PHQ-9/GAD-7/PRAPARE completions, % positive, avg score trend.
- **RPM adherence**: % patients meeting daily readings, alerts triggered vs resolved.
- **Care gaps**: open vs closed over time, top 5 open gap types.
- **Evidence usage**: searches/week, snippets inserted into notes, top queried topics.
- CSV export per widget (reuse `summaryExports.ts`).

---

## Technical notes

- **Schema additions**: `onboarding_progress`, `subscribers`, `demo_seed_marker`. All with `GRANT SELECT, INSERT, UPDATE, DELETE … TO authenticated`, `GRANT ALL … TO service_role`, RLS on, `auth.uid()` scoped policies.
- **Edge functions**: `stripe-webhook`, `create-checkout`, `customer-portal`. Stripe secret + webhook secret via `add_secret` after enable.
- **i18n**: all new UI copy added to `useLanguage` EN/FR dictionaries.
- **Theme**: light default preserved; all new components use semantic tokens only (no hardcoded colors).
- **Lazy loading**: new top-level views (`AnalyticsDashboardView`, `BillingView`, `OnboardingChecklist` page) added via `React.lazy` per project rule.
- **Mobile**: card-stack layouts for analytics widgets and billing invoices table.

## Build order

1. Landing polish + SEO (fastest, no backend).
2. Onboarding checklist + sample patient seeder.
3. Stripe enable → products → gating → billing page.
4. Analytics dashboard (depends on Pro+ gating from step 3).

Approve and I'll start with track 1, then loop back before enabling Stripe to confirm.
