# Server deployment with PM2

GPTDoc currently deploys as a static Vite frontend plus one Node/Express API.
PostgreSQL and private object storage are external services. Container files
are intentionally not part of this repository.

## Ports

- Frontend development server: `5173`
- Express API: `8080` by default (`PORT` can override it)
- Production frontend: static files from the root `dist/` directory

## Prepare the API

```bash
cd server
cp .env.example .env
npm ci
npm run migrate
npm run build
```

At minimum, set `DATABASE_URL`, `DATABASE_ADMIN_URL` when using separate RLS
roles, `JWT_SIGNING_KEY`, `CORS_ORIGINS`, and `APP_URL`. AI is disabled unless
an explicit `AI_GATEWAY_URL` and key are supplied. The former production
runtime gate that refused AI until `AI_DATA_BOUNDARY_ACKNOWLEDGED=true` has
been removed; that env var is optional/unused for enforcement.

## Configure subscriptions

Apply the account and plan migrations, including `20261210000000_subscription_trials.sql`, before deploying the API and frontend. Enable `customer.subscription.trial_will_end` on the live `/billing/webhook` endpoint, enable cancellation in the Billing Portal and check the mail sender. `BILLING_TRIAL_DAYS` defaults to 7 on the API. Use 0 to disable new trials. Configure the four recurring CAD prices on the API and run `npm run billing:check` from `server/` to verify Stripe and the database catalogue. Each account type has its own monthly and annual prices. [Billing settings](../server/README.md#gptdoc-subscriptions)

## Prepare the frontend

```bash
cd ..
cp .env.example .env
npm ci
npm run build
```

Set `VITE_API_URL` to the public HTTPS origin of the API before building. Serve
the generated `dist/` directory through Nginx, Caddy, Apache, or another static
web server and route unknown frontend paths back to `index.html`.

## Start and retain the API process

```bash
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

Useful checks:

```bash
pm2 status
pm2 logs gptdoc-api
curl http://127.0.0.1:8080/health
curl http://127.0.0.1:8080/ready
```

## Verify the deployed release

Every production build records its exact Git commit. From the repository root,
verify that the checked-out source and both local build outputs match:

```bash
npm run version:check
```

Also verify what Nginx and PM2 are actually serving. Replace the example URLs
with the public frontend and API base URLs used by the deployment:

```bash
npm run version:check -- \
  --public-url=https://app.example.com \
  --api-url=https://api.example.com
```

The frontend fingerprint is available at `/version.json`; the API fingerprint
is available at `/version`. The command exits unsuccessfully when any commit
differs or a bundle was built from uncommitted source.

`/health` confirms the process is responding. `/ready` also checks the
PostgreSQL connection. Put TLS and a reverse proxy in front of port 8080; do
not expose an unencrypted clinical API directly to the internet.

## Seed the conventional sample account

Run this only on an environment where a shared sample account is intended:

```bash
cd server
DEMO_EMAIL=demo@gptdoc.ai DEMO_PASSWORD='replace-with-a-strong-password' npm run seed:demo
```

The script creates or refreshes one verified physician/admin account with
sample patients, appointments, and notes. It uses normal email/password login;
there is no client-side bypass or separate sample dashboard.
