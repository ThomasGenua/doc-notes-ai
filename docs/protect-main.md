# Protect main — required before any further merges

`main` is protected by GitHub classic branch protection (verified 2026-12-12).
The active rule requires pull requests, all seven current CI/analysis checks,
an up-to-date branch, and one approval; stale approvals are dismissed and
administrators are subject to the rule. Force-push and branch deletion are
disabled. No GitHub ruleset is configured.

Verify the live settings before changing or migrating the rule:

```sh
gh api repos/ThomasGenua/doc-notes-ai/branches/main/protection
```

This repository cannot enable GitHub/Origin rules from an agent token. A human owner with admin access must apply the following **before** merging this release-candidate branch or any later work.

## Required protections on `main`

| Control | Setting |
| --- | --- |
| Pull requests | Required. No direct pushes. |
| Status checks | Require the actual job check contexts: `Frontend`, `API server`, `Database`, `End-to-end`, `Container images`, `Edge functions`, and CodeQL's `Analyze`. Select the GitHub Actions source and confirm the exact names shown on a current candidate. |
| Reviews | At least **one** approving review from a human who is not the author. |
| Up to date | The branch must be up to date with `main` before merge. |
| Stale reviews | Dismiss stale reviews when new commits are pushed. |
| Force push / delete | Disabled. |
| Bypass | Administrators should **not** bypass required checks in production. |
| Bots / agents | Do **not** grant `main` write to Cursor Cloud Agents, GitHub Actions `GITHUB_TOKEN` with contents write on `main`, or other automation that can push without a PR. |

### GitHub UI (classic branch protection)

Settings → Branches → Add rule → Branch name pattern `main`:

1. Require a pull request before merging
2. Require approvals: 1
3. Dismiss stale pull request approvals when new commits are pushed
4. Require the job check contexts listed above, using their exact current names
5. Require branches to be up to date before merging
6. Do not allow bypassing the above settings
7. Restrict who can push to matching branches — empty, or humans only (no agent apps)

`CI` and `CodeQL` are workflow display names, not a guarantee that status checks
with those names exist. Do not configure nonexistent contexts, substitute local
results for hosted checks, or accept jobs that never started because of an
Actions budget. Restore runner capacity and confirm the actual contexts first.

### GitHub rulesets (optional migration)

If migrating the classic rule to a ruleset, target `main` with the same
constraints. Keep the bypass list empty, including for administrators and bots.

### Origin

If the canonical remote is Origin (`origin.cursor.com`), apply equivalent
protection there and keep the GitHub mirror in lockstep.

## CodeQL results in the Security tab (tracker #20)

The CodeQL workflow runs on GitHub and `Analyze` is a required `main` check.
Code scanning is not enabled, so CodeQL emits a warning and stores SARIF as the
`codeql-sarif` Actions artifact instead of uploading findings to the Security
tab. The code-scanning API currently returns HTTP 403 for this repository.

Code scanning on this repository needs GitHub Code Security (Advanced Security), because the repository is private and owned by a personal account. Enabling it through the API currently fails with `Advanced security has not been purchased`. Choose one of these:

- make the repository public, where code scanning is free, or
- move it to an organization with GitHub Code Security, then turn it on under Settings → Code security.

After an eligible GitHub Code Security plan is available:

1. Settings → Code security → Code scanning → choose **Advanced** setup. This repository has its own workflow, and *Default* setup would conflict with it.
2. Re-run CodeQL and confirm that the `Detect code scanning` step no longer warns and that alerts appear under the Security tab.
3. Keep the actual CodeQL analysis check context required on `main`, and verify
   that a new run uploads results to the Security tab before attesting this gate.

No repository variable is needed. `GPTDOC_CODEQL_UPLOAD` is no longer read.

The [pilot evidence report](./pilot-release-report.md) can record the owner's
confirmation. The report does not apply settings or independently verify the
current remote configuration.
