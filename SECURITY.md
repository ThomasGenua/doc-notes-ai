# Security

GPTDoc handles personal health information. A defect here can expose a
patient's chart, so reports are welcome and will be treated seriously.

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub's private vulnerability reporting on
this repository (Security → Report a vulnerability), which is enabled and goes
only to the maintainers.

Please include what you can: what you did, what happened, and what you expected.
A rough reproduction is more useful than a polished report — if you are not sure
whether something is a vulnerability, send it anyway.

We will acknowledge a report within **5 working days** and tell you what we
think it is. That is a commitment about acknowledgement, not about a fix date:
this project is maintained by a small team and inventing a remediation SLA it
cannot meet would be worse than saying so.

### Please do not

- Test against anyone else's deployment, or any instance holding real patient
  data. Run it locally — the whole stack comes up with `npm run migrate` and two
  `npm run dev`s.
- Access, download or retain patient information you encounter. If you do come
  across real data, stop and tell us rather than exploring further.
- Run scans that degrade a service other people are using.

## Scope

In scope: this repository — the frontend, the API server under `server/`, the
migrations, and the deployment scripts.

Out of scope, though still worth telling us about: findings in third-party
services this integrates with (report those to the vendor), and gaps already
documented in the README under
[Before anyone sees a patient with this](README.md#before-anyone-sees-a-patient-with-this).
Those are known, tracked, and not news — but if you think one is worse than we
have described, that *is* worth reporting.

## What this project does about security in code

Stated so a reviewer knows where to look, and so a claim can be checked rather
than believed:

- **Authorization is enforced twice** — in the application
  (`server/src/authz/policies.ts`) and again as PostgreSQL row-level security.
  The database connection the API uses is deliberately not BYPASSRLS.
- **PHI disclosure is recorded before transmission.** Every AI call writes an
  audit row naming the patient before chart content reaches the model gateway,
  and refuses to send if that record cannot be written.
- **The audit log is hash-chained per clinician** (`audit_logs.prev_hash` /
  `row_hash`), so a deleted or reordered row breaks the chain rather than
  disappearing quietly.
- **CI builds the schema from an empty Postgres on every push** and asserts
  structural invariants — no foreign key to the unused `auth.users` shim, no
  RLS-enabled table left without policies, no patient-shaped table with RLS off.
- **Client error reports are scrubbed** of UUIDs, emails, tokens, long digit
  runs and dates before leaving the browser, and query strings are dropped
  outright. This is damage limitation rather than a guarantee: a bare patient
  name is not a pattern and cannot be caught.

What it does **not** do: claim compliance with HIPAA, the GDPR or PIPEDA. Those
depend on contracts and operational controls outside this repository, and no
certification has been performed.
