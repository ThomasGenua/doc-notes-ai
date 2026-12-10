# GPTDoc API

Node 22, Express, and PostgreSQL power authentication, clinical data, realtime
notifications, storage signing, scheduled tasks, and AI routing.

## Development

```bash
cp .env.example .env
npm ci
npm run migrate
npm run dev
```

The API listens on `http://localhost:8080` unless `PORT` is changed. The Vite
frontend runs separately on `http://localhost:5173` and must set
`VITE_API_URL=http://localhost:8080`.

Required configuration:

- `DATABASE_URL`: normal application PostgreSQL connection
- `DATABASE_ADMIN_URL`: administrative connection for actor-less operations
- `JWT_SIGNING_KEY`: at least 32 bytes of entropy
- `CORS_ORIGINS`: allowed frontend origins
- `APP_URL`: frontend origin used in verification/reset emails

For production, keep `ENFORCE_DATABASE_RLS=true`. The `DATABASE_URL` login role
must be a member of the NOLOGIN `authenticated` role so user transactions can
run `SET LOCAL ROLE authenticated`; `DATABASE_ADMIN_URL` must use a table owner
or `BYPASSRLS` role for registration, login, account deletion, and scheduled
jobs. Do not use the administrative URL for ordinary authenticated requests.

AI routes have no vendor default. They remain unavailable until both
`AI_GATEWAY_URL` and the server-only `OPENAI_API_KEY` are explicitly set.
The former production data-boundary acknowledgment halt is no longer enforced.

OSCAR Pro configuration, OAuth, provider/schedule access, the test adapter, and
the deliberately disabled live note-write contract are documented in
[`../docs/oscar-phase3.md`](../docs/oscar-phase3.md). Phase 4 reliability work
and the live qualification checklist are in
[`../docs/oscar-phase4-validation.md`](../docs/oscar-phase4-validation.md).

## GPTDoc subscriptions

Each account pays for an individual subscription in Canadian dollars through Stripe.

| Account | Monthly | Annual |
| --- | --- | --- |
| Doctor | CAD $79 (`pro_monthly`) | CAD $790 (`pro_yearly`) |
| Admin staff | CAD $56 (`admin_monthly`) | CAD $560 (`admin_yearly`) |

Checkout collects a card for both account types. The API offers one trial on an account's first subscription and charges the selected plan automatically at trial end unless canceled beforehand. `BILLING_TRIAL_DAYS` defaults to 7. Set it to 0 to disable new offers. Public pricing, signup, FAQ and Terms read the duration from `GET /billing/offer`. The authenticated `/billing/status` response reports the days available to that account.

Migration `20261210000000_subscription_trials.sql` adds `trial_end` and a durable `trial_used_at` marker and backfills established paid plans and recorded paid-plan usage. An abandoned Checkout Session does not use the trial. Checkout checks Stripe history for existing customers and expires superseded links when the user changes plans. Active and trialing accounts have their plan's usual access and usage limits. The dashboard counts trialing accounts separately from paying subscribers.

Set the two recurring Price IDs for each account type. The legacy `STRIPE_PRO_PRICE_ID` supplies the doctor monthly price when its replacement is unset. Checkout readiness is evaluated separately for each pair. Existing subscriptions can renew on their recorded Stripe price.

```bash
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRO_MONTHLY_PRICE_ID=price_...
STRIPE_PRO_YEARLY_PRICE_ID=price_...
STRIPE_ADMIN_MONTHLY_PRICE_ID=price_...
STRIPE_ADMIN_YEARLY_PRICE_ID=price_...
BILLING_TRIAL_DAYS=7
STRIPE_WEBHOOK_URL=https://api.gptdoc.ai/billing/webhook
```

Configure Stripe to send `checkout.session.completed`,
`customer.subscription.created`, `customer.subscription.updated`,
`customer.subscription.deleted`, `customer.subscription.trial_will_end`, and `invoice.payment_failed` events to
`POST /billing/webhook`. The endpoint verifies the raw-body signature and keeps
an event-ID ledger so retries are idempotent. Enable subscription cancellation in the live Billing Portal. Configure the existing mail sender and set `APP_URL` to the public app origin. Stripe sends the trial-ending event about three days before the end. GPTDoc emails the end date, chosen plan, estimated next invoice amount and the app’s Subscription link in English and French. A trial already scheduled to end without a charge skips the billing reminder. Configure its product-switching options to keep each account on its own product. Card details are collected by Stripe.

Before restarting a live deployment, verify the Stripe account, exact recurring
prices, webhook endpoint/events, Billing Portal, and PostgreSQL catalogue without
printing secrets or changing billing state:

```bash
npm run billing:check -- --require-live
```

## Commands

```bash
npm run dev          # watch mode, port 8080
npm run build        # compile to server/dist
npm start            # run compiled server
npm run migrate      # apply PostgreSQL migrations
npm run seed:demo    # create/update the conventional sample login and data
npm run typecheck
npm run billing:check # add -- --require-live on production
npm test
```

The sample account uses the same password login and authorization flow as any
other account. Override `DEMO_EMAIL` and `DEMO_PASSWORD` when seeding a shared
environment.

## PM2

From the repository root:

```bash
npm --prefix server run build
pm2 start ecosystem.config.cjs
pm2 save
```

The committed PM2 file runs `server/dist/index.js`, reads `server/.env`, names
the process `gptdoc-api`, and restarts it on failure. Put a TLS reverse proxy in
front of port 9073. Use `/health` for liveness and `/ready` for PostgreSQL-aware
readiness.
