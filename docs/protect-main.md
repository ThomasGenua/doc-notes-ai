# Protect main — required before any further merges

`main` currently has **no branch protection or rulesets**. Agent-generated changes have been able to land while CI is red. That is a release-control defect, not a process preference.

This repository cannot enable GitHub/Origin rules from an agent token. A human owner with admin access must apply the following **before** merging this release-candidate branch or any later work.

## Required ruleset on `main`

| Control | Setting |
| --- | --- |
| Pull requests | Required. No direct pushes. |
| Status checks | `CI` (the GitHub Actions workflow named `CI`) and `CodeQL` must pass. |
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
4. Require status checks to pass before merging — add `CI` and `CodeQL`
5. Require branches to be up to date before merging
6. Do not allow bypassing the above settings
7. Restrict who can push to matching branches — empty, or humans only (no agent apps)

### GitHub rulesets (preferred)

Create a ruleset targeting `main` with the same constraints. Include a bypass list of **zero** bots.

### Origin

If the canonical remote is Origin (`origin.cursor.com`), apply the equivalent ruleset there and keep the GitHub mirror in lockstep. `origin ruleset` requires an admin-scoped token this agent does not have.

## CodeQL results in the Security tab (tracker #20)

The workflow currently uploads CodeQL SARIF only when the repository variable `GPTDOC_CODEQL_UPLOAD` is set to `true`. Until GitHub Advanced Security / code scanning is enabled, upload is skipped so the job stays green.

After enabling code scanning:

1. Settings → Security → Code scanning → enable
2. Settings → Secrets and variables → Actions → Variables → `GPTDOC_CODEQL_UPLOAD` = `true`
3. Re-run CodeQL and confirm alerts appear under the Security tab
4. Keep CodeQL as a required check on `main`
