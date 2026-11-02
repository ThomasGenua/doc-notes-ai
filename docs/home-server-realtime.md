# GPTDoc on a separate Linux home server

This is an operator diagnostic, not a production repair or a request for server
credentials. The development Windows computer cannot inspect the Linux host.
Do not paste `.env`, cookies, bearer tokens, patient data or full server logs.

## Read-only check

On the Linux computer, from the updated repository, with Node 22 or newer:

```sh
node deploy/check-realtime.mjs --public-url https://api.gptdoc.ai --origin-url http://127.0.0.1:8080
```

`8080` is the loopback port in this repository's Docker Compose setup. For a
manual Node installation, substitute the actual API listening port (`PORT`);
do not point it at the frontend, router administration UI or database. The
script sends only four unauthenticated GET requests, follows no redirects,
verifies TLS and prints statuses, not response bodies. Share that JSON output.
If Node runs only inside Docker, use a Node-enabled operator environment that
can reach the host loopback port; `127.0.0.1` inside a container refers to that
container, not automatically the host.

Expected: `/ready` responds 200 and an **unauthenticated** `/realtime`
WebSocket upgrade responds 401. This confirms routing only. A signed-in browser
must separately receive 101, deliver an authorized event and reconnect after
an interruption. Never add a token to the diagnostic command.

| Direct API / public upgrade | What to inspect |
| --- | --- |
| 401 / 404 | The API recognizes the route; check the proxy/tunnel destination and path rewrites. |
| 404 / 404 | Wrong direct port, stale deployed build or wrong startup entrypoint. |
| 401 / 401 | Routing recognizes the handler; authenticated browser testing remains. |
| Any unauthenticated 101 | Stop and investigate authentication; not a successful security check. |
| Timeout, TLS error or other status | Resolve that failure first; do not disable TLS/authentication. |

## Changes to make only after identifying the failing hop

- **Entrypoint/build:** the built API starts with `node server/dist/index.js`
  from the repo root (or `node dist/index.js` inside `server/` or its image).
  `src/index.ts` creates the HTTP server and attaches realtime; serving only
  the Express app does not install the WebSocket upgrade handler. Confirm the
  deployed commit and build before restarting during an approved window.
- **Repository Caddy setup:** keep the complete API host on
  `reverse_proxy api:8080`, as in `deploy/Caddyfile`. Do not send `/realtime`
  through the frontend SPA fallback, strip that path, or create a competing
  static route. Caddy's reverse proxy supports WebSocket upgrades directly.
- **Another proxy or Cloudflare Tunnel:** route `api.gptdoc.ai`, including
  `/realtime`, to the same Node API listener as `/ready`. Use the service name
  on a container network, or the actual loopback API port when the tunnel runs
  on the host. A frontend catch-all can return HTML/404 while API health is
  still green. Check WebSocket support and tunnel ingress precedence in the
  actual provider configuration before editing it.

The observed public 404 alone does **not** prove which of these is responsible.
No home-server configuration was changed by this repository work. Do not open
new router ports, expose PostgreSQL or grant remote access to run this check.

Reference: [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).
