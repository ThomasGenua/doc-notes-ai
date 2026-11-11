# OSCAR Pro integration and platform administration

Phase 4 reliability changes and the explicit live-validation boundary are
recorded in [`oscar-phase4-validation.md`](oscar-phase4-validation.md). Where
state handling differs, the Phase 4 document is authoritative.

Phase 3 adds a generic, organization-scoped OSCAR Pro connector and a separate
GPTDoc Superadmin experience. It does not make GPTDoc an EMR and it does not
implement OSCAR billing or claims.

## Current status

The deterministic **Mock/Test OSCAR** path is implemented and exercised against
PostgreSQL through the real HTTP routes. The live connector implements OAuth
1.0a initiation and exchange, provider verification, schedule retrieval, and
exact demographic retrieval using the standard OSCAR endpoint model. The
`oscar_rest_v1` adapter also implements the documented quick-search contract at
`GET /demographics/quickSearch?query=...`. These live paths still require
qualification against the clinic's authorized OSCAR Pro installation.

No live OSCAR installation was available during implementation. In particular,
the request schema for `/notes/{demo}/save` or `/notes/{demo}/saveIssueNote` was
not verifiable. GPTDoc therefore refuses live note write-back with
`live_schema_unverified`; it does not manufacture a payload or report a false
success. Live OSCAR operations and live integration creation are additionally
blocked by default with `OSCAR_LIVE_MODE_ENABLED=false`; the gate must not be
enabled until clinic/vendor authorization and sandbox qualification are
documented. The test adapter exercises the finalized-note, status, retry, and
idempotency workflow without making a clinical-system network request.

## Architecture

The existing `practices` and `practice_members` tables are the organization and
membership model. Phase 3 deliberately does not introduce a second tenant
concept.

```text
practice / organization
  -> oscar_integrations (installation URL, mode, encrypted client credentials)
       -> oscar_provider_connections (one OAuth authorization per GPTDoc user)
            -> oscar_consultation_links (encrypted patient/appointment refs)
                 -> oscar_note_syncs (NOT_SENT/SENDING/SENT/FAILED/UNKNOWN)
       -> oscar_sync_events (non-clinical operational audit)
```

An organization can have more than one integration, and an integration can
have more than one provider authorization. All doctor-facing queries prove
active account status, active practice membership, integration ownership, and
provider-token ownership on the server. Knowing another organization's UUID is
not sufficient to retrieve its integration, schedule, patient, consultation,
or synchronization data.

## Required environment configuration

Configure the API in `server/.env` from `server/.env.example`. The OSCAR-specific
application values are:

```dotenv
# Keep false until the authorized installation and sandbox checklist below pass.
OSCAR_LIVE_MODE_ENABLED=false

# A dedicated base64-encoded 32-byte AES-256 key. Do not reuse the JWT or TOTP key.
OSCAR_CREDENTIAL_ENCRYPTION_KEY=

# The public frontend callback registered with OSCAR.
OSCAR_CALLBACK_URL=https://app.example.ca/oscar/callback

# Mock/Test mode is separate from live qualification.
OSCAR_TEST_MODE_ENABLED=false
```

Generate the encryption key with the command documented in `.env.example`.
Store it in the server's secret manager or protected environment file, back it
up securely, and never print or commit it. Losing it makes stored OSCAR client
credentials and provider tokens unreadable. Organization-specific base URLs,
client keys, and client secrets belong in the encrypted integration records;
they are not global environment variables.

The normal server requirements still apply: `DATABASE_URL`,
`DATABASE_ADMIN_URL`, `JWT_SIGNING_KEY`, `CORS_ORIGINS`, and `APP_URL`. Keep
`ENFORCE_DATABASE_RLS=true` in production. See `server/README.md` and
`docs/deployment.md`.

## Migrations

Apply migrations from `server/`:

```bash
npm run migrate
npm run check:schema
npm run check:types
npm run check:queries
```

`database/migrations/20260914020000_phase3_platform_admin_oscar.sql` adds the
platform role, platform audit, integration, provider authorization, OAuth
transaction, consultation association, note-sync, and sync-event structures.
It reuses existing data and does not destructively rewrite clinical records.

The Phase 3 operational tables are not registered with the generic `/data`
API. Their grants and RLS policies deny the browser role; access is through the
dedicated server routes only.

## Registering GPTDoc in OSCAR

An OSCAR administrator must register GPTDoc as a REST/OAuth client for the
specific OSCAR installation and provide, through an approved secret channel:

- the exact HTTPS base URL, including any deployment context such as `/oscar`
  or `/kaiemr`;
- the registered client key and client secret;
- the GPTDoc callback URL from `OSCAR_CALLBACK_URL`;
- the OSCAR version and enabled API permissions, where the installation exposes
  them.

Do not send an OSCAR password to GPTDoc. The doctor authorizes GPTDoc in OSCAR.
The URL builder preserves configured deployment paths and appends:

```text
/ws/oauth/initiate
/ws/oauth/authorize
/ws/oauth/token
/ws/services/providerService/provider/me
/ws/services/schedule/day/{date}
/ws/services/demographics/{id}
```

Only HTTPS base URLs without embedded credentials, query strings, or fragments
are accepted. Outbound calls use a ten-second timeout and refuse redirects.

## Connection workflow

1. A Superadmin creates the organization-level installation from
   `/admin/integrations`. Secret inputs are encrypted immediately and are never
   returned by the API.
2. A doctor opens **Settings -> Integrations -> OSCAR Pro** and selects
   **Connect OSCAR Pro**.
3. GPTDoc obtains a request token server-side and stores only hashes of the
   state and request token. The request-token secret is encrypted.
4. OSCAR authorizes the doctor and redirects to `/oscar/callback`.
5. The already-authenticated GPTDoc browser posts the state, request token, and
   verifier to the API.
6. The API binds the one-time, ten-minute transaction to the same GPTDoc user,
   integration, and active organization membership, exchanges the token, and
   calls `/providerService/provider/me`.
7. Only a verifiable provider response produces a connected provider record.

Disconnect erases GPTDoc's stored provider token and token secret, marks the
provider connection revoked, and leaves OSCAR's own records untouched. The
generic OSCAR documentation used for this phase did not establish a remote
token-revocation endpoint, so remote revocation must be confirmed with the
target OSCAR vendor/installation.

## Schedule, patients, and consultations

The Schedule screen retrieves the connected provider's day from
`/schedule/day/{date}` and labels imported rows **Source: OSCAR Pro** or
**Mock/Test OSCAR**. The mapper supports OSCAR's `patients` response collection,
numeric or ISO appointment dates, and local wall-clock values. It does not
create duplicate local appointments.

Exact patient retrieval uses `/demographics/{id}`. Search uses OSCAR REST v1's
`/demographics/quickSearch?query=...`, returns at most ten normalized matches,
and is available from the Schedule screen. GPTDoc creates a minimal
physician-owned local patient shell only when the doctor explicitly starts an
OSCAR consultation, because the existing note workflow requires a local chart
foreign key. It does not copy addresses, medication histories, or the complete
OSCAR chart.

OSCAR demographic and appointment references in the durable consultation link
are AES-256-GCM encrypted. Keyed HMAC values support equality and deduplication
without exposing low-entropy numeric identifiers in logs or admin screens.

## Finalized-note write-back

The send route accepts only a note owned by the authenticated doctor, attached
to that doctor's OSCAR consultation/provider connection, with `status=approved`,
`signed_at`, and a content hash. Drafts are refused.

Each note has one synchronization row with a content-derived idempotency key:

- `NOT_SENT`: no send attempt;
- `SENDING`: an attempt is in progress; concurrent attempts are refused;
- `SENT`: confirmed by the adapter; later attempts return
  `duplicatePrevented=true`;
- `FAILED`: retry is available and the safe failure category is retained.
- `UNKNOWN`: a live request may have succeeded without a usable response;
  retry is blocked until the OSCAR record is checked to prevent duplication.

No note body is copied into the sync or platform-audit tables. Live write-back
will remain disabled until the target installation establishes the HTTP method,
content type, body/parameters, note type, provider and encounter association,
response format, and duplicate behavior for its supported note endpoint.

## Mock/Test OSCAR procedure

1. Set `OSCAR_TEST_MODE_ENABLED=true` only in the intended environment.
2. In the Superadmin portal, create an integration with mode **Mock/Test
   OSCAR**. It still requires an organization and a syntactically valid HTTPS
   base URL, but it never contacts that URL.
3. Sign in as a doctor who is an active member of that organization.
4. Connect from Settings. The callback is automatic and visibly marked test.
5. Open Schedule and retrieve the deterministic designated test appointment.
6. Start its consultation, create a note, review it, and finalize it.
7. Send it from the signed-note OSCAR card. Confirm `SENT` and retry once to
   confirm duplicate prevention.
8. Disconnect and confirm the provider status is revoked.

Automated coverage for this path lives in `server/src/oscar/routes.test.ts`.
It also verifies cross-tenant ID manipulation, one-time OAuth state, encrypted
references, draft refusal, idempotency, and token erasure.

## Real-installation qualification

Use a designated test patient and appointment; do not start with real patient
information. Record the OSCAR product/version and preserve redacted evidence of
each result.

1. Confirm the exact HTTPS base URL and deployment context.
2. Register the callback and exchange the client key/secret securely.
3. Complete OAuth as the designated provider.
4. Verify the returned provider identity against the OSCAR account.
5. Retrieve the provider's designated test day.
6. Inspect and map the real schedule response; remove compatibility guesses not
   supported by that version.
7. Retrieve the designated test demographic by ID.
8. Verify the installation's supported quick-search contract before enabling
   live search.
9. Start a GPTDoc consultation and confirm only minimal local data persists.
10. Create, review, and finalize a test note.
11. Obtain and document the real supported note-write request and response
    schema from that OSCAR installation/vendor.
12. Implement that schema behind an installation/version capability flag.
13. Send the finalized test note once and confirm it appears correctly in
    OSCAR under the expected patient, provider, and encounter.
14. Simulate timeout/failure and retry, confirming OSCAR and GPTDoc contain no
    duplicate note.
15. Confirm synchronization status and redacted audit events, then disconnect.

Keep `OSCAR_LIVE_MODE_ENABLED=false` until the clinic/vendor authorization and
designated sandbox evidence are recorded and reviewed. Mock/Test success does
not satisfy this gate. Until then, live integration creation, OAuth, schedule,
patient lookup, consultation association, connection tests, and note sending
are blocked server-side; existing live connections can still be disconnected.
Until all applicable steps pass, describe the connector as unqualified for
live clinical use.

## Superadmin privacy and authorization boundary

The console is one page, `/admin`, with its section in the query string
(`docs/admin-console.md` describes what is switched on). Organizations and
OSCAR integrations are written and tested but not served: their routes are in
`preparedPlatformAdminRoutes`, which the running server does not register. The
console is linked only from the sidebar of an administrator's own account.
Frontend guarding is only a usability layer: every `/admin/*` API request must
pass normal authentication and a fresh database-backed `platform_role =
superadmin` check.

The portal uses real account, subscription, organization, webhook, job, and
integration metadata. It does not query patient charts, transcripts, or note
bodies and never returns credential ciphertext. Suspending an account revokes
its refresh sessions; user deletion is not offered.

The protected admin server routes are registered and active. Their shared route
boundary applies normal authentication followed by a fresh database-backed
Superadmin check before any admin handler runs. Database-backed route tests
cover unauthenticated access, ordinary-doctor denial, authorized access,
account and role safeguards, audit recording, and secret non-exposure.

An operator-only first-Superadmin bootstrap command has not been added. Do not
manually update `users.platform_role`; introduce the reviewed bootstrap command
and its audit event as a separate, explicitly approved operational change.

## Audit and error handling

`platform_audit_events` records administrative and selected connection events.
`oscar_sync_events` records operational integration events. The audit helper
removes keys suggesting passwords, tokens, secrets, credentials, patients,
demographics, appointments, transcripts, clinical content, or notes; nested
objects are not accepted into platform audit detail.

Doctor-facing responses use stable categories such as `network_failure`,
`timeout`, `authorization_failure`, `rate_limited`, `oscar_unavailable`,
`malformed_response`, `provider_unverified`, `note_not_finalized`, and
`live_schema_unverified`. Raw OAuth errors, credentials, response bodies, and
patient identifiers are not returned or logged. GPTDoc does not blindly retry;
the doctor initiates a retry after the status becomes `FAILED`.

Stripe remains separate. Configure its signed webhook exactly as described in
`server/README.md`; the Superadmin system page exposes only event type/status
and a `has_error` flag, never webhook payloads or Stripe secret keys.
