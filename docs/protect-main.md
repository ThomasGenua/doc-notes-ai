# Protect main — required before any further merges

`main` is only partly protected (verified 2026-12-31). GitHub classic branch
protection disables force-push and branch deletion and applies to
administrators, but it no longer requires pull requests, status checks or
reviews. No GitHub ruleset is configured. Commits have since landed on `main`
directly, including `[skip ci]` commits that never ran hosted CI.

The rule verified on 2026-12-12 required pull requests, all seven CI/analysis
checks, an up-to-date branch and one non-author approval. That approval cannot
be met while the repository has a single maintainer, and the rule was later
relaxed. Restoring the baseline below is an owner decision; until then this
release gate stays open.

Verify the live settings before changing or migrating the rule:

```sh
gh api repos/ThomasGenua/doc-notes-ai/branches/main/protection
```

The following settings are the required baseline. A restored classic rule, a
ruleset migration or protection on a separate canonical host must apply them.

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

## CodeQL results in the Security tab (tracker #20, closed)

The repository was made public on 2026-12-27, which made code scanning
available. `codeql.yml` detects code scanning and uploads its analysis without
a workflow or repository-variable change, and the alerts appear under the
Security tab. `GPTDOC_CODEQL_UPLOAD` is no longer read.

Triage new alerts there. A dismissal records its reason and comment; when a
later edit moves a dismissed false positive to another line, CodeQL can raise
it again, and it needs the same review rather than a blanket dismissal.

The [pilot evidence report](./pilot-release-report.md) can record the owner's
confirmation. The report does not apply settings or independently verify the
current remote configuration.
