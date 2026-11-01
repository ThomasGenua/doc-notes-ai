# Realtime and session recovery

The API handles WebSocket upgrades at `/realtime` on the same HTTP listener as ordinary API requests. The committed PM2 deployment uses port **9073**. This change fixes a client failure that cached a rejected handshake forever and refreshes an expiring access token before opening a socket.

Read-only production checks on **2026-11-01** returned **200** for `https://api.gptdoc.ai/health` and **404** for the unauthenticated WebSocket upgrade below. The public route is not reaching an active authenticated upgrade handler (which should return 401). This rules out an expired browser token as the explanation for that particular probe. It does not distinguish a stripped Upgrade header, wrong route/upstream, stale deployed build, or a handler that failed to attach.

Production proxy configuration, local-host access and server logs were not available. Run the local comparison below before deciding which configuration to change; the Nginx block is the exact required forwarding configuration when Nginx serves this endpoint.

## Nginx

Add this location inside the existing TLS `server` block for `api.gptdoc.ai` (retain its certificate settings):

```nginx
location = /realtime {
    proxy_pass http://127.0.0.1:9073;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_buffering off;
    # The query string contains a short-lived bearer token. Do not log it.
    access_log off;
}
```

Run `nginx -t`, then reload Nginx. If the API actually listens on another port, use that port. Enable WebSockets in any CDN/load balancer in front of Nginx, preserve `/realtime` without rewriting it to `/`, and forward HTTP/1.1 Upgrade/Connection headers at every hop. Keep TLS between the browser and the public endpoint. Do not paste access tokens into logs or tickets.

## Verify each hop

Send a WebSocket upgrade **without a token** first:

```sh
curl -i --http1.1 https://api.gptdoc.ai/realtime \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' \
  -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=='
```

Repeat on the server using `http://127.0.0.1:9073/realtime`. Both should return **401**: the request reached the authenticated upgrade handler. A 200/404 at the public endpoint but 401 locally indicates proxy routing/upgrade stripping. A 502 indicates the upstream listener or port. With a signed-in browser the request should return **101**. A 401 with a token points to token expiry, signing-key mismatch between API instances, or authentication rather than proxy headers.

If no local upgrade handler responds, inspect the `gptdoc-api` startup log for `[realtime] failed to attach`. PostgreSQL LISTEN/NOTIFY needs a direct or session-pooled connection (not transaction pooling), the realtime migration/triggers, and working DB credentials. Presence is per-process; multiple API instances need a shared presence layer or deliberate routing.

## Alerts and refresh

`clinical_alerts` has a `description` column, not `message`. Both the bell and notification page now select and display it, and failures show an error rather than “all caught up.” No schema migration is needed for this fix.

Refresh rotation already serializes requests using a browser Web Lock and a short server reuse grace. The client now preserves the session for rate limits and 5xx responses; the server only clears the refresh cookie on a definitive authentication refusal. A single 401 during normal use still needs correlation with the server's error code and cookie presence. Check HTTPS, cookie path `/auth`, frontend/API origin configuration and credentialed CORS. Do not widen token reuse grace to hide a proxy/cookie problem. Database-backed refresh-rotation tests require a dedicated test database.
