# Deployment checklist

Complete this checklist on the Canadian production host using the
[deployment guide](../deployment.md). Record the deployed revision, results and
[pilot sign-offs](../pilot-acceptance.md#operational-acceptance). CI verifies
the images against synthetic services. The operator must verify the live environment.

## Before first production cutover

- [ ] `main` is protected (see [../protect-main.md](../protect-main.md)) and CI + CodeQL are green
- [ ] `deploy/ops-owners.env` lists privacy, incident, legal, and deployment owners
- [ ] Secrets injected from a vault — never committed (see `deploy/compose.env.example`)
- [ ] `APP_DOMAIN` / `VITE_PUBLIC_SITE_URL` are `https://gptdoc.ai` (or the live hostname)
- [ ] TLS certificates valid; HTTPS redirects
- [ ] PostgreSQL runs in a Canadian region. From `server/`, `npm run check:schema` and `npm run check:queries` pass against that database.
- [ ] Clinical object storage in a Canadian region; encryption at rest on
- [ ] AI: Canadian/self-hosted **or** approved cross-border processing; clinical AI off unless allowlisted
- [ ] Encrypted immutable backup to a **second account/region**
- [ ] Password-reset SMTP proven with a live mailbox
- [ ] Run `node deploy/monitor.mjs` on a separate host and confirm the incident owner receives a test alert. The `Uptime` workflow provides an additional public check.
- [ ] Restore drill documented on a **separate** host
- [ ] Legal sign-off packet attached ([../legal-signoff.md](../legal-signoff.md))

## Each release

Run the npm commands from `server/` with the intended database selected.

- [ ] Migrations applied: `npm run migrate` (server)
- [ ] Types regenerated if schema changed: `npm run generate:types && npm run check:types`
- [ ] `npm run check:schema && npm run check:queries`
- [ ] Image digest recorded; rollback revision known
- [ ] Smoke: sign-in, schedule, note approve, EMR handoff attempt/confirm, password reset
- [ ] Generate the pilot report with `npm run pilot:report`.
