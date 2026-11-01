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
