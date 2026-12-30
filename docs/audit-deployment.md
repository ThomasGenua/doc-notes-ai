# Audit deployment notes — 2026-11-01

## Public site

Deploy the entire output of `npm run build`, including the generated route
directories, `app.html`, and `404.html`. Serve real files before the SPA
fallback. Otherwise the public-page prerendering and correct initial titles
will not be used. Do not cache HTML indefinitely; hashed assets can be immutable.

For Nginx, adapt inside the existing website server (not the API server):

```nginx
location / { try_files $uri $uri/index.html =404; }
location ~ ^/(app|setup|auth|portal|companion|practice|find-care)/?$ {
    try_files $uri /app.html;
}
error_page 404 /404.html;
location = /404.html { internal; }
```

Equivalent Apache/static-host rules: serve existing directories first; only
rewrite the listed application routes to app.html; return 404.html with status
404 for everything else. The React 404 also has noindex as a fallback if a
host still returns 200. Check direct requests to /pricing, /contact, /privacy
and a made-up path after deployment. Public HTML is English initially;
the saved language preference is applied when the interactive app loads.

The build verifies that public HTML has content, one title, working built
asset references, FAQ answers and a noindex 404. It does not prove production
network latency or host routing.

## Alerts 500

The exact header and notification-centre GET projections returned 200 against
a freshly migrated PostgreSQL database using a restricted API role, including
a second-clinician isolation test. No production credentials/logs were
available; the live 500's cause is **not confirmed**. Do not claim deploying this
PR alone fixes that 500. The bell now shows an error/retry instead of reporting
an empty inbox on failure, and refreshes when opened.

On the API host, run `cd server && npm run check:schema` with the deployment's
normal environment. Check the failing request's sanitized SQLSTATE internally:
42P01 means a missing relation, 42703 a missing column, and 42501 a privilege
problem. Confirm the deployed build matches this branch and that the migration
runner applied the application migrations plus server migrations 0018/0019.
Use the normal backed-up migration workflow if schema checks fail; do not
rename or replay old migration files. Do not grant BYPASSRLS as a workaround.
Do not put patient rows or bearer tokens in a support ticket.

## WebSocket /realtime

A read-only unauthenticated Upgrade request to api.gptdoc.ai/realtime on
2026-11-01 returned the Express JSON 404 through Cloudflare. The current Node
upgrade handler should instead return 401 when no token is supplied. This
narrows the issue to the upgrade path or a deployed server that did not attach
the handler, not a normal rejected login. A startup LISTEN failure could
previously prevent attachment; this PR separates attachment from database
reconnection and cancels reconnects at shutdown.

Check the same handshake on the host directly at 127.0.0.1:9073. If direct is
401 but public is 404, fix the proxy. If direct is also 404, confirm the process
starts server/dist/index.js (not app.listen from another entrypoint), deploy
the fix and inspect the realtime startup error. PORT 9073 is from .env.example;
substitute the actual Node port if different.

For an Nginx API virtual host, put this before/alongside the normal API proxy:

```nginx
location = /realtime {
    proxy_pass http://127.0.0.1:9073;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_buffering off;
    access_log off; # Current protocol carries a bearer token in the query.
}
```

Preserve /realtime and its query string through every proxy hop. Nginx requires
explicit forwarding of the upgrade headers
([Nginx documentation](https://nginx.org/en/docs/http/websocket.html)).

If Apache is the proxy instead, enable proxy, proxy_http and proxy_wstunnel,
and put the specific rule before the catch-all ProxyPass:

```apache
ProxyPass "/realtime" "ws://127.0.0.1:9073/realtime"
ProxyPassReverse "/realtime" "ws://127.0.0.1:9073/realtime"
```

Exclude realtime query strings from Apache and upstream access logs. Confirm
the installed Apache version's WebSocket support
([Apache documentation](https://httpd.apache.org/docs/2.4/mod/mod_proxy_wstunnel.html)).
In Cloudflare, check Network → WebSockets is On; retain authentication and WAF
protections rather than bypassing them globally
([Cloudflare documentation](https://developers.cloudflare.com/network/websockets/)).
Then verify an unauthenticated request gets 401 and an authenticated browser
gets 101. No production proxy settings were changed during this audit.

## Refresh and data boundary

Use HTTPS, NODE_ENV=production and an exact CORS_ORIGINS entry for
https://gptdoc.ai. Keep credentials enabled; do not cache /auth/* or /data/* at
the CDN. The httpOnly refresh cookie uses path /auth and SameSite=Lax; the .ai
site and api.gptdoc.ai are same-site. A different preview domain is not.

Concurrent rotation/grace tests pass. This PR stops temporary database/429/5xx
failures from clearing valid sessions and prevents late refresh responses
from overwriting a newer sign-in. A missing, expired or revoked cookie still
correctly returns 401; the historical isolated 401 cannot be conclusively
attributed without its error code.

AI generation sends selected encounter text to AI_GATEWAY_URL, or to DeepSeek
when it is empty. Audio goes to a separate transcription provider (see "Keeping
AI processing in Canada" below). Both defaults are classified as outside Canada.
Production requires an HTTPS endpoint and AI_DATA_BOUNDARY_ACKNOWLEDGED.
Do not enable that acknowledgement or claim Canadian processing without
verifying the actual provider contract, region, storage and retention. The
public policy no longer contradicts the code, but deployment geography was
not independently verified.

## Verification record

Local verification on Windows, 2026-11-01; synthetic data only. No live patient
records were accessed and no production settings were changed.

- `npm run build`: passed, including all public-route prerenders and marketing
  HTML assertions. The build still warns about large chunks and existing Vite
  configuration; this is not a measured production latency guarantee.
- `npm run typecheck` and `npm --prefix server run build`: passed.
- `npm run check:bundle-scope`: passed (26 shipped screens; 108 excluded screens).
- Final changed-area server regressions: 12/12 passed (clinical alerts HTTP/RLS,
  refresh rotation and transient failures, WebSocket attachment and drug lookup).
  The focused note regression run passed 84/84; client-auth tests passed 16/16.
- Full frontend: 2,869 tests, initially 2,864 passed / 5 failed. The two catalog
  regressions were fixed; both timeout cases passed in a single-worker rerun with
  a 15-second per-test allowance. The four affected files then had 74 passing
  tests and one remaining failure. App-polish/catalog checks also passed 30/30.
- Remaining frontend failure: `pilotScreenText.test.ts` reports four pre-existing
  strings in `ResearchEvidenceBrief`, `MedicationUseCheckin` and
  `PublicFormExamples`. Those components and that test are unchanged from the
  base commit. Full French completion remains a separate roadmap item; the guard
  was not relaxed or skipped to obtain a green result.
- Full server against a freshly migrated, isolated Postgres database, using a
  non-superuser/non-BYPASSRLS API role: 1,357 tests; initially 1,305 passed,
  41 failed, 6 cancelled and 5 skipped. The first run omitted the synthetic
  `TOTP_ENCRYPTION_KEY`; all five affected auth suites passed on rerun (67/67).
  Adding the available Git Bash to PATH fixed the backup test, and the lab-key
  suite passed without concurrent database load.
- The three remaining server suites were rerun together: 22 passed / 6 failed.
  All six remaining failures are in the unchanged document-delivery integration
  fixture: initial PDF text extraction fails and dependent filing assertions
  cascade. `pdftotext` is absent from this Windows runtime (the bundled Poppler
  subset supplies pdfinfo/pdftoppm only). Re-run with the full native PDF toolchain
  used by the deployment; these tests are not recorded as passing. Five optional
  full-suite tests remain skipped, including real-object-store/Bash harness cases.

The complete suites are therefore **not green**. Keep the distinctions between
changed-area regression coverage, local environment limitations, pre-existing
coverage gaps and the unresolved production alerts error when reviewing this PR.

## Follow-up — 2026-11-13

### Production is still running the September build

On 2026-11-13, read-only requests showed that production has not received any
of the audit fixes:

- `https://api.gptdoc.ai/version` reports commit `b5ade0d` from branch
  `gptdoc-v1-launch`, built 2026-09-29. That is about 640 commits behind main.
- The `gptdoc.ai` HTML was last modified on 2026-09-29. Its JavaScript still
  contains the old privacy text (developer notes in section 9, the
  unconfigured privacy contact, and "NPI number").
- `/contact`, `/pricing` and a made-up path all return the same 200 SPA shell,
  so the site is not being served from `deploy/nginx-frontend.conf`.

Everything below assumes main is deployed. The live symptoms in the original
audit came from the old build.

### clinical_alerts 500

The most likely cause is in the old frontend. Before #292,
`NotificationCenter` requested a `message` column. `clinical_alerts` has no
`message` column (it has `description`), so Postgres raised SQLSTATE 42703 on
every screen. Current main selects `description`. `npm run check:queries`
passes, and the fresh-migration HTTP test passes.

As a backstop, if a `clinical_alerts` read fails with 42703 (missing column) or
42P01 (missing table), the API now logs an error and returns `[]` with the
header `X-GPTDoc-Degraded: clinical_alerts`, instead of a 500. Any other error,
on any table, still goes to the normal error handler. Note what this means: an
empty bell does not prove there are no alerts. Alert on that log line.

### /realtime

In the deployed build (`b5ade0d`), the upgrade handler was only registered
after the initial Postgres `LISTEN` succeeded. If that `LISTEN` failed at
startup, the handler was never registered, and Express answered `/realtime`
with its JSON 404. That matches what production returns over HTTP/1.1 today.
#292 registers the handler first.

The repository's own edge config needs no change:

- Caddy's `reverse_proxy` forwards WebSocket upgrades by default.
- `deploy/nginx-frontend.conf` already returns real 404s.

If production uses a different proxy or tunnel, apply the Nginx, Apache or
Cloudflare snippets above. After deploying, run `node deploy/check-realtime.mjs`.

### Keeping AI processing in Canada

By default identifiable encounter text goes to DeepSeek (`api.deepseek.com`),
which stores data in China. Audio goes to the service `AI_TRANSCRIBE_PROVIDER`
selects. That is classified as outside Canada. To keep processing in Canada, set
all four of these, and `AI_MODEL_FLASH`, in the API environment. Leave
`AI_TRANSCRIBE_PROVIDER` and `AI_TRANSCRIBE_URL` empty: the in-Canada setting
below describes `AI_GATEWAY_URL` only, so it would not notice audio going
elsewhere.

- `AI_GATEWAY_URL`: the HTTPS chat-completions URL of a Canadian-resident or
  self-hosted, OpenAI-compatible gateway. It must have no credentials, query or
  fragment in the URL. Transcription uses `<same origin>/v1/audio/transcriptions`,
  so that origin must serve transcription too. Set `AI_MODEL_FLASH` to the model
  id that gateway serves.
- `AI_GATEWAY_API_KEY`: that gateway's key.
- `AI_DATA_BOUNDARY_ACKNOWLEDGED=true`: only after the PHIPA privacy impact
  assessment is done for that gateway. Production AI refuses requests without
  it.
- `AI_GATEWAY_RESIDES_IN_CANADA=true`: this switches consent to the in-Canada
  wording. It is ignored for DeepSeek and any `*.lovable.dev` host, and it is an
  operator attestation, not something the app verifies.

`server/src/ai/providers.ts` resolves the URL, key and model for every text call
outside US practices. `ANTHROPIC_API_KEY` is used only by deep research, when
DeepSeek is unavailable.

### Local verification without the document tools

The document-intake tests that extract PDF text skip with a stated reason unless
every tool document processing needs is installed: `pdfinfo`, `pdftotext`,
`pdftoppm` and `tesseract` with English language data. They reuse the server's
own readiness check (`checkDocumentTools`), so a machine with only `pdftotext`
(for example Git for Windows' `ucrt64`) skips rather than failing with
"Document processing is unavailable". CI installs `poppler-utils` and
`tesseract-ocr-eng`, so they still run there.
