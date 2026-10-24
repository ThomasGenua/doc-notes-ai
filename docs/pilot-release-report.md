# Candidate-bound pilot evidence

`npm run check:pilot-release` in `server` runs the local software checks and
assembles a **pre-live evidence packet**, not permission to see patients. It
does not deploy, contact an AI provider, change GitHub settings or approve a
clinician's work. Production, physical-device, model-quality and legal evidence
still comes from the accountable people described in
[pilot-acceptance.md](./pilot-acceptance.md).

## Run or continue a qualification

Use a clean checkout of the exact committed candidate. The command rejects
uncommitted/untracked source changes and a candidate other than the checked-out
HEAD; it checks again after the local run.

In the POSIX environment described in
[ops/pre-merge-checks.md](./ops/pre-merge-checks.md), from `server`:

```sh
npm run check:pilot-release -- --manifest /secure/synthetic/packet.json --output /secure/synthetic/run-01
```

`--output` must be a new directory outside the repository, with an existing
parent. Omit it to create a private directory in the system temporary directory.
Copy completed evidence into your controlled evidence store if temporary
directories are not retained by your operating system.

The local run produces `local/local-checks.json`, `local/summary.txt` and
`local/logs/`. The combined result is `readiness.json`; `local-runner.log` holds
runner diagnostics. Each check records its run ID, candidate, state, exit code,
timestamps and log hash. Skips, setup failures, timeouts and interruptions do
not become passes. The local runner's uncovered checks remain explicit.

To continue reviewing the **same candidate** after collecting external evidence,
add the local artifact to the packet manifest with its SHA-256 and use:

```powershell
npm.cmd --prefix server run check:pilot-release -- --manifest C:\evidence\packet.json --output C:\evidence\review-02 --evidence-only
```

This mode runs no subprocess checks or network requests other than read-only
local Git identity/status commands. It still verifies the candidate, artifact
hashes, individual local log hashes and all required gates. A new candidate needs
new matching evidence. A fresh default run never falls back to an older green
local artifact if its own runner fails.

`--json` prints the combined JSON instead of the readable summary. Both modes
also persist `readiness.json`. Exit codes are 0 for a complete evidence packet,
1 for failed/blocked/not-run gates, and 2 for invalid inputs, an unsuitable
checkout or inability to persist the result. None authorizes deployment or
clinical use.

## Packet contract

The versioned schema is `server/src/release/pilot-readiness.ts`. A minimal
manifest intentionally remains blocked:

```json
{
  "schemaVersion": 1,
  "stage": "pre-live",
  "candidate": "0000000000000000000000000000000000000000",
  "environmentId": "ontario-synthetic",
  "cohortId": "dry-run-01",
  "artifacts": {},
  "attestations": []
}
```

Replace the illustrative candidate with the full `git rev-parse HEAD` result.
Environment/cohort IDs are opaque labels, not names or patient identifiers.

Each optional `artifacts` entry is `{ "path": "...", "sha256": "..." }`:

- `localChecks`: the local runner's `local-checks.json`, with its sibling
  `logs` directory retained. A default run supplies this automatically.
- `metrics`: the scoped synthetic aggregate export described below.
- `language`: the existing captured-and-reviewed language evidence accepted by
  `check:language-release`. All existing cases, request/output bindings and
  review requirements still apply. This command never runs capture.
- `recordings`: the existing `qualify:recordings` manifest, with its original
  synthetic audio files. The existing acoustic and physical-device matrix
  still applies; neither browser simulation nor text screening replaces it.

Paths are relative to the packet's directory. Referenced JSON/documents must
remain inside it and cannot use symlinks or absolute/escaping paths. Local logs
are relative to their local-results file; audio is relative to the recording
manifest. JSON/document evidence is bounded at 8 MiB, individual logs at 128 MiB
and each recording at the existing 180 MiB limit. Rehash a deliberately revised
artifact; never reuse the old review as approval of changed content.

For example, PowerShell can obtain a digest without opening an artifact:

```powershell
(Get-FileHash C:\evidence\metrics.json -Algorithm SHA256).Hash.ToLowerInvariant()
```

## Human and hosted evidence

Every required manual gate needs exactly one attestation:

- `hosted-ci`: all actual candidate CI check contexts, including container/native
  OCR and Deno checks, succeeded; not a local substitute or an unstarted job.
- `branch-protection`: required checks and human review are enforced.
- `code-scanning`: the intended CodeQL analysis and result-upload configuration
  have been confirmed by the repository owner.
- `production-host`: the intended Canadian deployment and contracted processing
  configuration passed operational qualification.
- `backup-restore`: encrypted off-machine backup and separate-host recovery
  evidence satisfy the existing operational freshness requirements.
- `mail-monitoring`: password-reset delivery, monitoring and the alert exercise
  are complete.
- `emr-round-trip`: actual manual filing and patient/content verification in the
  selected EMR are recorded; copying or downloading alone is not receipt.
- `synthetic-exercise`: the ten-encounter exercise and its deviations were
  reviewed for this candidate/cohort.
- `clinic-approval`, `privacy-approval`, `legal-approval`: the named accountable
  owners recorded their decisions and conditions.

An attestation has `gate`, `candidate`, `environmentId`, `cohortId`,
`outcome` (`passed` or `failed`), `reviewer`, `recordedAt` (ISO timestamp) and an
`evidence` file reference with a SHA-256. All scope fields must match the packet.

The first six gates also require `validUntil`, chosen by the responsible owner
from the underlying check's actual validity/expiry policy. The report does not
invent a new restore-drill or backup freshness policy. Any supplied validity
must still be current, and future-dated reviews or duplicate attestations fail.
Other approvals remain bound to this candidate and scope.

The tool verifies recorded decisions and file/content bindings, **not reviewer
identity, document authenticity or the current state of a remote service**.
Keep evidence and reviewer access controlled. It is a snapshot, not monitoring
or a newly enforced deployment gate.

## Export only the selected synthetic cohort

The ordinary `pilot:report` remains the existing human-readable operational
report. Its successful exit, lifetime aggregates and no-events message do not
qualify a candidate.

The opt-in JSON mode requires a scope file containing:

- `schemaVersion: 1`, `dataClass: "synthetic"`, the full `candidate`,
  `environmentId` and `cohortId`;
- `window` with ISO `from` (inclusive), `to` (exclusive) and an IANA `timeZone`;
- `physicianIds`, a nonempty, unique list of the synthetic operator accounts'
  UUIDs. This input is private and is not copied into report output.

Run against the explicitly selected synthetic database with the existing
`DATABASE_ADMIN_URL` credential:

```sh
npm run --silent pilot:report -- --json --scope /secure/synthetic/cohort.json > /secure/synthetic/metrics.json
```

The capture uses a read-only repeatable-read transaction. Every event and
handoff is scoped to the same cohort/window, with missing handoffs retained in
the approval denominator. The result contains only aggregate counts/values,
scope metadata and a scope hash, not patient, note, session or clinician UUIDs.
The operator supplies the source deployment's candidate and synthetic
classification; the tool cannot infer either from existing metric rows.

Ten completed encounters means distinct recording sessions with an attached
note and a subsequent approval, not ten unrelated approvals. The existing
acceptance values remain exported through `src/lib/pilotAcceptance.ts`, with
their shared definition in `server/src/release/pilot-acceptance.ts`.
Threshold boundaries are inclusive. Missing events, zero denominators and
incomplete draft-retention measurement are unavailable, never zero-error passes.
Failure and explicit-rejection counts retain their event/attempt semantics;
they are not automatically deduplicated into distinct clinical errors.

Week-over-week clinician retention remains a **later partner-expansion gate**.
The pre-live report displays that distinction and the existing threshold instead
of inventing a retention result for ten synthetic encounters. Draft retention,
edits and explicit rejections are workflow proxies, not clinical accuracy.

## Evidence handling

Only synthetic material belongs in this qualification packet. Keep raw test
logs, model outputs and recordings private; do not assume raw logs are redacted.
POSIX output uses private file/directory modes; Windows evidence also depends
on the user's directory ACLs. The combined JSON omits raw clinical text,
recordings, source file contents, reviewer names and credentials.

Do not commit qualification artifacts, secrets or approval documents. Retain
the packet and its original files in the approved evidence store so another
operator can reproduce the report. Never run
`deploy/qualify-production.sh --run` as an implicit part of this command: that
operation changes deployed services and requires separate authorization.
