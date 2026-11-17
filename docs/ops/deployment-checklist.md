# Deployment checklist

This is an **operational** checklist, not a product feature. Complete it on the Canadian production host. The GitHub Actions deploy workflow is a delivery mechanism; it does not qualify the environment.

Use with [../pilot-acceptance.md](../pilot-acceptance.md) and `deploy/qualify-production.sh --run`.

## Before first production cutover

- [ ] `main` is protected (see [../protect-main.md](../protect-main.md)) and CI + CodeQL are green
- [ ] `deploy/ops-owners.env` lists privacy, incident, legal, and deployment owners
- [ ] Secrets injected from a vault — never committed (see `deploy/compose.env.example`)
- [ ] `APP_DOMAIN` / `VITE_PUBLIC_SITE_URL` are `https://gptdoc.ai` (or the live hostname)
- [ ] TLS certificates valid; HTTPS redirects
- [ ] Postgres in a Canadian region; `check-schema` / `check-queries` pass against that database
- [ ] Clinical object storage in a Canadian region; encryption at rest on
- [ ] AI: Canadian/self-hosted **or** approved cross-border processing; clinical AI off unless allowlisted
- [ ] Encrypted immutable backup to a **second account/region**
- [ ] Password-reset SMTP proven with a live mailbox
- [ ] External uptime monitor (`deploy/monitor.mjs` on a separate host, and/or the `Uptime` workflow's repository variables) + one test alert received by the incident owner
- [ ] Restore drill documented on a **separate** host
- [ ] Legal sign-off packet attached ([../legal-signoff.md](../legal-signoff.md))

## Each release

- [ ] Migrations applied: `npm run migrate` (server)
- [ ] Types regenerated if schema changed: `npm run generate:types && npm run check:types`
- [ ] `npm run check:schema && npm run check:queries`
- [ ] Image digest recorded; rollback revision known
- [ ] Smoke: sign-in, schedule, note approve, EMR handoff attempt/confirm, password reset
- [ ] Pilot report: `npx tsx server/scripts/pilot-report.ts` (from repo root after build, or `cd server && npx tsx scripts/pilot-report.ts`)
