# Issue tracker (release candidate)

GitHub/Origin issue numbers from the original hardening tracker. This file is the in-repo source of truth for **what is done vs what is operational/legal**.

| # | Topic | Status |
| --- | --- | --- |
| 10 | Record integrity (append-only versions, legal hold, hash chain) | **Resolved** — shipped on `main` |
| 12 | Clinical AI / treatment suggestions | **Stay disabled** outside the approved Ontario pilot. No new clinical AI surfaces. |
| 16 | Production deploy | **Checklist** — [ops/deployment-checklist.md](./ops/deployment-checklist.md). Qualify on a Canadian host; do not treat a merged workflow as “deployed”. |
| 17 | Cron / scheduled jobs | **Checklist** — [ops/cron-jobs.md](./ops/cron-jobs.md). Wire jobs in the host scheduler; the repo only defines the commands. |
| 20 | CodeQL | Workflow runs; **enable upload + Security tab**. Set `GPTDOC_CODEQL_UPLOAD=true` after GHAS. |
| 36 | Encounter continuity (schedule, vitals, SOAP, close, reopen) | **Resolved** — shipped on `main` |

Open until humans complete them: operational qualification (#16 path), legal sign-off, branch protection, CodeQL Security tab, ten synthetic encounters, design-partner recruitment.
