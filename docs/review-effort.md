# Review-effort measurement across visits

Making "how long did this take to review" a real cross-visit, cross-device
number, instead of one browser tab's last guess.

## The problem this is built against

`ActiveReviewClock` (`src/lib/reviewBurden.ts`) already measured active,
idle-excluded review time — but it lived in a component-scoped `useRef`, so
it reset to zero on every remount. A clinician who reviewed a note, was
called away, and came back later (or on another device) had only the LAST
visit's time counted; every earlier visit's active time was discarded. The
column comment this feature replaces said so outright: *"active review
milliseconds in the final browser visit only... Not total lifetime editing
time."*

## How it works

**A row per visit, not a running clock.** `public.note_review_sessions`
(`server/migrations/0016_note_review_sessions.sql`) holds one row per
browser-tab visit to a note before it is signed: opened, heartbeated while
open, closed on the way out. `pilot_metric_events.duration_ms` on
`note_approved` keeps its shape — still one integer — but is now *computed*
by merging a note's session rows at sign time, not read off a single
in-memory clock.

**The sessions' own intervals are merged first; then two levels inside each
merge** (`mergeReviewSessions()`, `src/lib/reviewBurden.ts`):

- **Sessions are joined into clusters by their own wall-clock intervals.**
  Two sessions belong to one cluster only if their opened-to-last-heartbeat
  intervals overlap or touch (chained). A visit on Monday, a visit on Tuesday
  and an afternoon on a laptop between them are three clusters and simply add.
  An earlier version wrapped each *device's* sessions in one first-to-last span
  before merging, so 8 minutes on a workstation on Monday plus 8 on Tuesday
  became one two-day interval that swallowed the 15 minutes on a laptop in
  between, and the total was 16 instead of 31. `reviewBurden.test.ts` pins that
  exact case.
- **Inside a cluster, the same device is summed outright.**
  `ActiveReviewClock.activity()` only accrues while `document.hasFocus()` is
  true, and only one tab or window of one browser can hold OS focus at an
  instant. Two sessions sharing a `device_id` (a random token minted once per
  browser, `src/lib/reviewDeviceId.ts`, kept in `localStorage` so every tab of
  it shares one) cannot have overlapping REAL active windows, however their
  wall-clock spans overlap — summing them cannot double count.
- **Inside a cluster, different devices are conservatively bounded, never
  summed.** Two different physical machines carry no such guarantee. Their
  totals contribute the larger device's own claim, clamped to the cluster's
  wall-clock span — an upper bound, not a sum. This is where an overlap is
  counted once.

Each session's own `active_ms` is first clamped to that session's own span, so
one bad row cannot claim time it did not occupy.

This shape exists because simpler versions do not work. A `max()` at the
same-device level lets a low-activity session that merely spans the gap between
two genuinely disjoint high-activity sessions — a tab left open on a second
monitor, unfocused the whole visit — silently erase the smaller session's real
minutes. A per-device hull (above) swallows other devices' sessions. The tests
pin the overlapping-but-disjoint case, the "bridging" case and the
multi-day/multi-device case directly, each falsified against the earlier
version before being trusted.

**A failed read is "not available", never zero.** `fetchAndMergeReviewSessions`
(`src/lib/reviewSession.ts`) returns `null` when the read fails. The sign
dialog then says "Review time is not available for this note" (it says the same
when the note has no recorded session at all), and approval records this
visit's own clock instead of `0`. A total under a minute is shown as "Reviewed
for under a minute", not rounded up to one.

**Idle detection is unchanged.** `ActiveReviewClock` still counts only
visible, focused, active-within-30-seconds time; this feature changes
*persistence and lifecycle*, not the idle rule itself. What reaches the
server is never raw input — only the already-idle-excluded cumulative
number a heartbeat carries.

**An uncleanly-closed session still resolves correctly.** A tab that
crashes, is killed, or whose machine sleeps never sends a clean close.
`close_stale_review_sessions(timeout_seconds)` — called opportunistically by
the client on every note visit, scoped to the caller's own rows — closes it
with `closed_at = last_heartbeat_at`, never `now()`. That matters: pinning
the end to the last real heartbeat (not to whenever the closer happens to
run) is what stops an abandoned session's span from silently bridging into
a much later, genuinely separate visit and corrupting its total the same
way a bridging session does within one visit.

**A soft metric, not a tamper-proof one.** `active_ms` is self-reported by
the client. Nothing here makes it cryptographically attested, rate-checked,
or otherwise hardened against a clinician who wanted a bigger number for
their own record — that would be effort spent defending a number whose only
consumers are the clinician themselves and an aggregate pilot-operator
report. The one guard that exists (`min(activeMs, wallMs)` at both merge
levels) is a data-quality bound against a clock-drift bug, not
anti-tamper.

## What is measured, and what is explicitly not

**Pre-sign review of an existing note only.** A session opens only while
`!isLocked` and `noteId` is a saved note's id; first-draft composition on a
brand-new, unsaved note behaves exactly as it always did — in-memory only,
no server writes. A **signed** note is immutable
(`enforce_patient_note_integrity`), so review time on a note after signing
(reading it later, or writing an addendum) is a different question this
feature does not address.

**No structural enforcement of "no clinical text" existed before this PR,
anywhere** — `pilot_metric_events`' and `note_review_sessions`' "PHI-free by
design" claims lived only in comments and in the client's own explicit field
allow-lists (`pilotMetrics.ts`). `check-schema.ts` invariant 9 turns that
into a build failure: any `text`/`varchar`/`json`/`jsonb` column on either
table without an enumerated `CHECK` fails the build. Falsified — a
column added without one was confirmed to fail, then removed.

## The edit-density summary, and what it deliberately does not say

Shown in the sign-confirmation dialog, at the moment of signing:

- **How long, across how many visits.** "Reviewed for N min across M
  visit(s) before signing" — the deduplicated total and the raw session
  count `mergeReviewSessions` computed.
- **Which SOAP sections changed from the AI draft**, by name — "Sections you
  edited from the draft: Assessment, Plan" — reusing `summarizeReview`'s
  existing bitmask. Never a count, never the words "error," "correction," or
  "mistake" anywhere near it: the copy names what changed, not a judgment
  about it. An edit is not necessarily a correction, and equating the two
  would misrepresent both the reviewing clinician's diligence and the AI
  draft's accuracy.

`server/scripts/pilot-report.ts`'s own console caveat is rewritten to match
the new semantics, and now also prints the median number of visits per note
— an operator-facing aggregate, never shown to a clinician per note.

## Migration requirements

- `server/migrations/0016_note_review_sessions.sql` — new table (RLS:
  `authenticated` sees/inserts/updates only its own rows, no DELETE policy —
  a review-time record a clinician can delete is not a measurement, same
  convention as `pilot_metric_events`; no TRUNCATE, no `GRANT ALL`, per
  check-schema invariant 8). Adds `pilot_metric_events.duration_sessions`
  (nullable integer). No existing row changes or is backfilled;
  `duration_ms` on rows written before this PR keeps its old, single-visit
  meaning — there is no way to reconstruct the visits behind it after the
  fact.
- `server/migrations/0017_review_duration_comment.sql` — corrects the column
  comment 0016 put on `pilot_metric_events.duration_ms`, which described an
  earlier draft of the merge (a pure interval union) rather than the
  sum-per-device algorithm that shipped. Comment only; no data or type change.
- `check-schema.ts` invariant 9 (new): no unchecked free-text column on
  `pilot_metric_events` or `note_review_sessions`.
- `server/src/data/rpc.ts` — `close_stale_review_sessions` added to the
  RPC allowlist.
- `server/src/authz/policies.ts` — `note_review_sessions` entry
  (select/insert/update, no delete).
- Run `npm run generate:types` after migrating (new table, one new column).

## Known limitations

- **`device_id` is a browser correlation, not a hardware one.** Two
  different browsers on the same physical machine (or the same browser in
  two different profiles) get different ids and are treated, conservatively,
  as different devices — same-device summing under-applies rather than
  over-applies in that case, which is the safe direction to be wrong in.
- **A session with no readable `device_id`** (private browsing, storage
  blocked) is given a fresh, unshared id and never grouped with anything —
  degrading dedup precision for that one visit, never correctness.
- **No cross-clinician cosign accounting.** `note_review_sessions.
  physician_id` and every RLS policy scope strictly to the reviewing
  physician; a `note_revisions.action = 'cosign'` workflow would need its
  own accounting.
- **Retention is off until an operator sets it.** `PILOT_METRICS_RETENTION_DAYS`
  (minimum 30) makes the daily `purge-review-metrics` job
  (`server/src/cron/purge-review-metrics.ts`) delete `note_review_sessions` and
  `pilot_metric_events` rows older than that; unset, the job deletes nothing and
  reports `retentionDays: null`. A session ages from its last heartbeat, so a
  note under review keeps its sessions — but a note left unsigned longer than
  the retention period signs with only the sessions still inside it.
- **Heartbeat interval (20s) and server timeout (300s) are starting
  numbers**, not validated against real-world background-tab throttling
  (Chrome/Safari throttle or suspend backgrounded timers differently). A
  timeout too tight would spuriously fragment `sessionCount` for a
  merely-backgrounded tab without affecting `duration_ms` — idle time was
  never counted either way.
- **The `pagehide` close is best-effort.** `fetch(..., { keepalive: true })`
  gives the request a real chance to complete after the page starts tearing
  down, but nothing guarantees it lands; the server-side timeout closer is
  the backstop that makes correctness not depend on it.

## Release and verification

Server: `cd server && npm run check:schema && npm run check:queries && npm
run check:types && npm test` — real Postgres, migrated through 0016. Every
safety-relevant guard (`mergeReviewSessions`'s two-level algorithm, the
identity/closed-state pin trigger, `check-schema` invariant 9, the
`phiStorage.test.ts` key inventory) was falsified — deliberately broken,
confirmed to fail, restored — before being trusted, matching this
codebase's standing convention. Frontend: `npm run typecheck && npx vitest
run`. Browser: `npx playwright test e2e/review-effort.spec.ts`.

No deploy, and no paid AI call, was made in building this feature.
