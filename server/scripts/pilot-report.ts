/**
 * The pilot's six numbers, from the PHI-free events table, by ISO week.
 *
 *   npm run pilot:report
 *
 * Runs as the ADMIN role deliberately: the metrics exist to be aggregated
 * across the clinic by the operator, and the API role's row security scopes
 * every read to one physician. Nothing here touches a chart — the events
 * table holds enums, numbers, uuids and timestamps, and this script prints
 * only aggregates on top of that.
 *
 * "Same day" is judged in the clinic's timezone (PILOT_TZ, default
 * America/Toronto for the Ontario pilot), not UTC: a note approved at 21:30
 * Toronto time is same-day closure, and in UTC it would already be tomorrow.
 *
 * WHAT EACH NUMBER MEANS — the definitions are the contract, so they live
 * next to the queries rather than in a slide deck:
 *
 *   time to note        recording_started -> note_attached within one scribe
 *                       session; median and p90 over sessions that attached
 *   same-day closure    of notes attached, the share approved the same
 *                       clinic-local calendar day
 *   AI acceptance       mean and median share of the AI draft's tokens
 *                       surviving into the approved note (browser-computed;
 *                       only the ratio is ever stored)
 *   rejections          notes explicitly rejected / notes drafted. Explicit
 *                       rejection only — a silent fix shows up in acceptance,
 *                       not here, and the report says so rather than implying
 *                       every correction is counted
 *   failed sessions     recording or transcription failures / recordings
 *                       started
 *   retention           clinicians with any event this week, and of last
 *                       week's active clinicians, the share active again
 */
import pg from 'pg';
import { readFileSync, statSync } from 'node:fs';
import { pilotWorkflowSummary } from '../src/clinical/pilot-workflow-summary.js';
import { capturePilotMetrics, parseMetricScope, type PilotMetricReport } from '../src/release/pilot-metrics.js';

const url = process.env.DATABASE_ADMIN_URL;
if (!url) {
  console.error('pilot-report: DATABASE_ADMIN_URL is required (aggregation is the operator\'s job)');
  process.exit(2);
}
import { PILOT_ACCEPTANCE } from '../src/release/pilot-acceptance.js';

if (process.argv.length > 2) {
  const args = process.argv.slice(2);
  if (args.length !== 3 || args[0] !== '--json' || args[1] !== '--scope' || !args[2]) {
    console.error('Usage: pilot:report [--json --scope <synthetic-cohort.json>]');
    process.exit(2);
  }
  const scopedClient = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5_000 });
  let report: PilotMetricReport | undefined;
  let failed = false;
  try {
    const size = statSync(args[2]).size;
    if (size < 1 || size > 64 * 1024) throw new Error('Scope file size limit');
    const scope = parseMetricScope(JSON.parse(readFileSync(args[2], 'utf8')));
    await scopedClient.connect();
    await scopedClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    report = await capturePilotMetrics(scopedClient, scope);
    await scopedClient.query('COMMIT');
  } catch {
    failed = true;
    console.error('Could not export scoped synthetic metrics. Check the scope file and read-only database access; no input or credentials were logged.');
  }
  try { await scopedClient.end(); }
  catch { failed = true; console.error('Could not close the metric export connection. No qualification result was emitted.'); }
  if (failed || !report) process.exit(2);
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

const TZ = process.env.PILOT_TZ ?? 'America/Toronto';

// Checked here rather than in config.ts, because this script never imports it
// — it takes a connection string and exits before any of the server's own
// wiring loads. A validation somewhere the only reader does not run is not
// coverage, it just looks like it. An unrecognised zone otherwise surfaces as
// a RangeError thrown by Intl from somewhere in the middle of a report, which
// names neither this variable nor the value it was given.
try {
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ });
} catch {
  console.error(`PILOT_TZ is not an IANA time zone: ${TZ}. Try America/Toronto.`);
  process.exit(2);
}

const client = new pg.Client({ connectionString: url });
await client.connect();

interface WeekRow {
  week: string;
  sessions_attached: string | null;
  median_minutes: string | null;
  p90_minutes: string | null;
  notes_attached: string | null;
  same_day_closed: string | null;
  approvals: string | null;
  mean_acceptance: string | null;
  median_acceptance: string | null;
  drafted: string | null;
  rejected: string | null;
  recordings: string | null;
  failures: string | null;
  active_clinicians: string | null;
  retained_clinicians: string | null;
  prior_active: string | null;
}

const { rows } = await client.query<WeekRow>(
  `
  WITH events AS (
    SELECT *, date_trunc('week', created_at AT TIME ZONE $1) AS week
      FROM public.pilot_metric_events
  ),
  session_times AS (
    SELECT s.week,
           extract(epoch FROM (a.created_at - s.created_at)) / 60 AS minutes
      FROM events s
      JOIN events a
        ON a.session_id = s.session_id
       AND a.event = 'note_attached'
     WHERE s.event = 'recording_started'
       -- One row per session even if recording was restarted: earliest start.
       AND s.created_at = (
         SELECT min(e.created_at) FROM events e
          WHERE e.session_id = s.session_id AND e.event = 'recording_started'
       )
  ),
  closure AS (
    SELECT att.week,
           att.note_id,
           bool_or(
             ap.created_at IS NOT NULL
             AND (ap.created_at AT TIME ZONE $1)::date = (att.created_at AT TIME ZONE $1)::date
           ) AS same_day
      FROM events att
      LEFT JOIN events ap
        ON ap.note_id = att.note_id AND ap.event = 'note_approved'
     WHERE att.event = 'note_attached' AND att.note_id IS NOT NULL
     GROUP BY att.week, att.note_id, att.created_at
  ),
  weekly AS (SELECT DISTINCT week, physician_id FROM events)
  SELECT to_char(w.week, 'IYYY-"W"IW') AS week,
         (SELECT count(*) FROM session_times t WHERE t.week = w.week) AS sessions_attached,
         (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)::numeric, 1)
            FROM session_times t WHERE t.week = w.week) AS median_minutes,
         (SELECT round(percentile_cont(0.9) WITHIN GROUP (ORDER BY minutes)::numeric, 1)
            FROM session_times t WHERE t.week = w.week) AS p90_minutes,
         (SELECT count(*) FROM closure c WHERE c.week = w.week) AS notes_attached,
         (SELECT count(*) FROM closure c WHERE c.week = w.week AND c.same_day) AS same_day_closed,
         (SELECT count(*) FROM events e WHERE e.week = w.week AND e.event = 'note_approved' AND e.retained_ratio IS NOT NULL) AS approvals,
         (SELECT round(avg(retained_ratio) * 100, 1) FROM events e
           WHERE e.week = w.week AND e.event = 'note_approved' AND e.retained_ratio IS NOT NULL) AS mean_acceptance,
         (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY retained_ratio)::numeric * 100, 1)
            FROM events e WHERE e.week = w.week AND e.event = 'note_approved' AND e.retained_ratio IS NOT NULL) AS median_acceptance,
         (SELECT count(*) FROM events e WHERE e.week = w.week AND e.event = 'note_drafted') AS drafted,
         (SELECT count(*) FROM events e WHERE e.week = w.week AND e.event = 'note_rejected') AS rejected,
         (SELECT count(*) FROM events e WHERE e.week = w.week AND e.event = 'recording_started') AS recordings,
         (SELECT count(*) FROM events e WHERE e.week = w.week AND e.event IN ('recording_failed', 'transcription_failed')) AS failures,
         (SELECT count(DISTINCT physician_id) FROM weekly x WHERE x.week = w.week) AS active_clinicians,
         (SELECT count(DISTINCT p.physician_id) FROM weekly p
           WHERE p.week = w.week - interval '7 days'
             AND EXISTS (SELECT 1 FROM weekly c WHERE c.week = w.week AND c.physician_id = p.physician_id)) AS retained_clinicians,
         (SELECT count(DISTINCT p.physician_id) FROM weekly p WHERE p.week = w.week - interval '7 days') AS prior_active
    FROM (SELECT DISTINCT week FROM events) w
   ORDER BY w.week`,
  [TZ],
);

const { rows: handoffRows } = await client.query<{ opened: string; confirmed: string }>(
  `SELECT count(*)::text AS opened,
          count(*) FILTER (
            WHERE status = 'export_confirmed'
              AND confirmed_at IS NOT NULL
              AND (confirmed_at AT TIME ZONE $1)::date
                = (created_at AT TIME ZONE $1)::date
          )::text AS confirmed
     FROM public.emr_handoffs`,
  [TZ],
);

const { rows: reviewRows } = await client.query(
  `WITH approvals AS (
     SELECT DISTINCT ON (physician_id,note_id) * FROM public.pilot_metric_events
     WHERE event='note_approved' AND note_id IS NOT NULL ORDER BY physician_id,note_id,created_at
   ) SELECT to_char(date_trunc('week', a.created_at AT TIME ZONE $1),'IYYY-"W"IW') AS week,
     count(*) FILTER (WHERE a.duration_ms IS NOT NULL) AS measured_notes,
     round((percentile_cont(0.5) WITHIN GROUP (ORDER BY a.duration_ms) / 60000)::numeric,2) AS active_review_minutes,
     percentile_cont(0.5) WITHIN GROUP (ORDER BY a.duration_sessions) AS median_review_visits,
     round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (a.created_at - attached.at))) / 60)::numeric,2) AS attach_to_sign_minutes,
     count(*) FILTER (WHERE (a.edited_sections & 1)>0) AS subjective,
     count(*) FILTER (WHERE (a.edited_sections & 2)>0) AS objective,
     count(*) FILTER (WHERE (a.edited_sections & 4)>0) AS assessment,
     count(*) FILTER (WHERE (a.edited_sections & 8)>0) AS plan,
     count(*) FILTER (WHERE (a.edited_sections & 16)>0) AS other
   FROM approvals a LEFT JOIN LATERAL (
     SELECT min(created_at) AS at FROM public.pilot_metric_events e
     WHERE e.physician_id=a.physician_id AND e.note_id=a.note_id AND e.event='note_attached' AND e.created_at<=a.created_at
   ) attached ON true GROUP BY week ORDER BY week`, [TZ],
);
// What clinicians reported from the scribe and note screens
// (server/migrations/0030_problem_reports.sql). Counts by kind, and the
// references to follow up on: the operator asks the clinician about the note,
// and the clinician opens it. Nothing here is clinical text — the table has
// no column that could hold any.
const { rows: problemRows } = await client.query<{
  week: string;
  problem_kind: string;
  reports: string;
  clinicians: string;
}>(
  `SELECT to_char(date_trunc('week', created_at AT TIME ZONE $1), 'IYYY-"W"IW') AS week,
          problem_kind, count(*) AS reports, count(DISTINCT physician_id) AS clinicians
     FROM public.pilot_metric_events
    WHERE event = 'problem_reported'
    GROUP BY 1, 2
    ORDER BY 1, count(*) DESC, 2`,
  [TZ],
);
const { rows: recentProblems } = await client.query<{
  reported: string;
  physician_id: string;
  problem_kind: string;
  problem_screen: string;
  note_id: string | null;
  session_id: string | null;
}>(
  `SELECT to_char(created_at AT TIME ZONE $1, 'YYYY-MM-DD HH24:MI') AS reported,
          physician_id, problem_kind, problem_screen, note_id, session_id
     FROM public.pilot_metric_events
    WHERE event = 'problem_reported'
    ORDER BY created_at DESC
    LIMIT 20`,
  [TZ],
);
const workflowSummary=await pilotWorkflowSummary(client,TZ);
await client.end();

console.log('Workflow reliability: failed attempts, not unique encounters; a later successful retry does not erase a failure. Browser download completion is not measurable here.');
for(const row of workflowSummary.failures)console.log(`  ${row.week} ${row.event}: ${row.attempts}`);
console.log('Retained recording records by current state: discarded means explicitly discarded; expired means retention expiry; an open recording is not proof of abandonment. Purged rows are not counted.');
for(const row of workflowSummary.recordings)console.log(`  ${row.status}: ${row.count}`);
console.log('Unfinished work now (snapshot, not a historical abandonment rate):');
for(const row of workflowSummary.unfinished)console.log(`  ${row.workflow}: ${row.count}`);
console.log('Daily workflow snapshot across active charts (overlapping counts, not a unique-task total or a complete EMR workload):');
for(const row of workflowSummary.daily)console.log(`  ${row.workflow}: ${row.count}`);
console.log('Recorded daily workflow events by week (includes drafts and repeated edits, not clinical completion or time saved):');
for(const row of workflowSummary.dailyActivity)console.log(`  ${row.week} ${row.kind}: ${row.events}`);

if (rows.length === 0) {
  console.log('pilot-report: no events recorded yet.');
  process.exit(0);
}

const pct = (n: string | null, d: string | null) =>
  d && Number(d) > 0 ? `${Math.round((Number(n ?? 0) / Number(d)) * 100)}%` : '—';

const gate = (ok: boolean | null) => (ok === null ? '' : ok ? '  PASS' : '  FAIL');

console.log(`Pilot metrics by ISO week (clinic timezone ${TZ})`);
console.log(
  `Acceptance bar: median ≤ ${PILOT_ACCEPTANCE.documentationTimeMedianMinutes} min, ` +
    `p90 ≤ ${PILOT_ACCEPTANCE.documentationTimeP90Minutes} min, ` +
    `explicit corrections ≤ ${Math.round(PILOT_ACCEPTANCE.criticalCorrectionRateMax * 100)}%, ` +
    `AI acceptance ≥ ${Math.round(PILOT_ACCEPTANCE.aiAcceptanceMeanMin * 100)}%, ` +
    `session failures ≤ ${Math.round(PILOT_ACCEPTANCE.sessionFailureRateMax * 100)}%, ` +
    `clinician retention ≥ ${Math.round(PILOT_ACCEPTANCE.clinicianRetentionMin * 100)}%, ` +
    `EMR export confirmed ≥ ${Math.round(PILOT_ACCEPTANCE.exportConfirmedRateMin * 100)}%.\n`,
);

for (const r of rows) {
  const median = r.median_minutes === null ? null : Number(r.median_minutes);
  const p90 = r.p90_minutes === null ? null : Number(r.p90_minutes);
  const correctionRate =
    Number(r.drafted) > 0 ? Number(r.rejected) / Number(r.drafted) : null;
  const acceptance =
    r.mean_acceptance === null ? null : Number(r.mean_acceptance) / 100;
  const failRate =
    Number(r.recordings) > 0 ? Number(r.failures) / Number(r.recordings) : null;
  const retention =
    Number(r.prior_active) > 0 ? Number(r.retained_clinicians) / Number(r.prior_active) : null;

  console.log(`${r.week}`);
  console.log(
    `  time to note        median ${r.median_minutes ?? '—'} min, p90 ${r.p90_minutes ?? '—'} min over ${r.sessions_attached} attached session(s)` +
      gate(
        median === null || p90 === null
          ? null
          : median <= PILOT_ACCEPTANCE.documentationTimeMedianMinutes &&
            p90 <= PILOT_ACCEPTANCE.documentationTimeP90Minutes,
      ),
  );
  console.log(`  same-day closure    ${pct(r.same_day_closed, r.notes_attached)} of ${r.notes_attached} note(s) attached`);
  console.log(
    `  AI acceptance       mean ${r.mean_acceptance ?? '—'}%, median ${r.median_acceptance ?? '—'}% over ${r.approvals} approval(s)` +
      gate(acceptance === null ? null : acceptance >= PILOT_ACCEPTANCE.aiAcceptanceMeanMin),
  );
  console.log(
    `  rejections          ${r.rejected} of ${r.drafted} drafted (explicit rejections only)` +
      gate(correctionRate === null ? null : correctionRate <= PILOT_ACCEPTANCE.criticalCorrectionRateMax),
  );
  console.log(
    `  failed sessions     ${r.failures} failure(s) over ${r.recordings} recording(s) started (${pct(r.failures, r.recordings)})` +
      gate(failRate === null ? null : failRate <= PILOT_ACCEPTANCE.sessionFailureRateMax),
  );
  console.log(
    `  active clinicians   ${r.active_clinicians}; week-over-week retention ${pct(r.retained_clinicians, r.prior_active)} of ${r.prior_active ?? 0}` +
      gate(retention === null ? null : retention >= PILOT_ACCEPTANCE.clinicianRetentionMin),
  );
  console.log('');
}

const opened = Number(handoffRows[0]?.opened ?? 0);
const confirmed = Number(handoffRows[0]?.confirmed ?? 0);
const exportRate = opened > 0 ? confirmed / opened : null;
console.log(
  `EMR handoff (same clinic day)  ${confirmed} of ${opened} approved notes confirmed in the clinic EMR (${pct(handoffRows[0]?.confirmed ?? '0', handoffRows[0]?.opened ?? '0')})` +
    gate(exportRate === null ? null : exportRate >= PILOT_ACCEPTANCE.exportConfirmedRateMin),
);
console.log('The certified EMR remains the system of record; this is handoff completion, not EMR acceptance.');
console.log('Review burden: idle-excluded active time merged across every review visit before signing (any tab or device, note_review_sessions), deduplicated by wall-clock overlap — not a sum of visit totals. Edits are not necessarily corrections. Unrecognized headings are counted as other.');
for (const row of reviewRows) {
  console.log(`${row.week}: median active review ${row.active_review_minutes ?? '—'} min across a median ${row.median_review_visits ?? '—'} visit(s) per note (${row.measured_notes} note(s) measured); median attach-to-sign elapsed ${row.attach_to_sign_minutes ?? '—'} min; notes edited by section: S ${row.subjective}, O ${row.objective}, A ${row.assessment}, P ${row.plan}, other ${row.other}`);
}

console.log('');
console.log('Problems reported by clinicians (kind chosen from a fixed list; no free text is collected)');
if (problemRows.length === 0) console.log('  none');
let problemWeek = '';
for (const row of problemRows) {
  if (row.week !== problemWeek) {
    problemWeek = row.week;
    console.log(`${row.week}`);
  }
  console.log(`  ${row.problem_kind.padEnd(20)} ${row.reports} report(s) from ${row.clinicians} clinician(s)`);
}
if (recentProblems.length > 0) {
  console.log(`Most recent ${recentProblems.length}, to follow up with the clinician who sent each:`);
  for (const p of recentProblems) {
    const about = p.note_id ? `note ${p.note_id}` : p.session_id ? `scribe session ${p.session_id}` : 'no note yet';
    console.log(`  ${p.reported}  ${p.problem_kind.padEnd(20)} on ${p.problem_screen.padEnd(6)} ${about}  clinician ${p.physician_id}`);
  }
}
