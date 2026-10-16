import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Executor } from '../db.js';

export const candidateSchema = z.string().regex(/^[a-f0-9]{40}$/);
export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const timestampSchema = z.string().datetime({ offset: true });
export const scopeIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const windowSchema = z.object({
  from: timestampSchema, to: timestampSchema, timeZone: z.string().min(1).max(100),
}).strict().refine(value => {
  try { new Intl.DateTimeFormat('en-CA', { timeZone: value.timeZone }); }
  catch { return false; }
  return Date.parse(value.from) < Date.parse(value.to);
}, 'Invalid capture window or timezone');

export const pilotMetricScopeSchema = z.object({
  schemaVersion: z.literal(1), dataClass: z.literal('synthetic'),
  candidate: candidateSchema, environmentId: scopeIdSchema, cohortId: scopeIdSchema,
  window: windowSchema,
  physicianIds: z.array(z.string().uuid()).min(1).max(100)
    .refine(ids => new Set(ids).size === ids.length, 'Duplicate cohort members'),
}).strict();
export type PilotMetricScope = z.infer<typeof pilotMetricScopeSchema>;

export const pilotMetricReportSchema = z.object({
  schemaVersion: z.literal(1), kind: z.literal('pilot-metrics'), dataClass: z.literal('synthetic'),
  candidate: candidateSchema, environmentId: scopeIdSchema, cohortId: scopeIdSchema,
  capturedAt: timestampSchema, window: windowSchema, scopeHash: digestSchema,
  physicianCount: count.min(1).max(100),
  counts: z.object({
    sessionsAttached: count, completedEncounters: count, recordingsStarted: count, failures: count,
    drafted: count, rejected: count, approvedNotes: count, measuredApprovals: count,
    exportConfirmed: count, activeClinicians: count,
  }).strict(),
  values: z.object({
    medianDocumentationMinutes: z.number().finite().min(0).nullable(),
    p90DocumentationMinutes: z.number().finite().min(0).nullable(),
    meanAiAcceptanceRatio: z.number().min(0).max(1).nullable(),
  }).strict(),
  retention: z.literal('later_partner_expansion_gate'),
}).strict().superRefine((report, context) => {
  const c = report.counts, v = report.values;
  if (c.exportConfirmed > c.approvedNotes || c.measuredApprovals > c.approvedNotes
    || c.completedEncounters > c.sessionsAttached || c.completedEncounters > c.approvedNotes
    || c.sessionsAttached > c.recordingsStarted
    || c.activeClinicians > report.physicianCount
    || (c.sessionsAttached === 0) !== (v.medianDocumentationMinutes === null)
    || (c.sessionsAttached === 0) !== (v.p90DocumentationMinutes === null)
    || (c.measuredApprovals === 0) !== (v.meanAiAcceptanceRatio === null)
    || (v.medianDocumentationMinutes !== null && v.p90DocumentationMinutes !== null
      && v.p90DocumentationMinutes < v.medianDocumentationMinutes)
    || Date.parse(report.window.to) > Date.parse(report.capturedAt)) {
    context.addIssue({ code: 'custom', message: 'Inconsistent metric denominators or capture window' });
  }
});
export type PilotMetricReport = z.infer<typeof pilotMetricReportSchema>;

export function parseMetricScope(input: unknown, now = Date.now()): PilotMetricScope {
  const scope = pilotMetricScopeSchema.parse(input);
  if (Date.parse(scope.window.to) > now) throw new Error('Capture window has not ended');
  return scope;
}

interface MetricRow {
  sessions_attached: string; completed_encounters: string; recordings_started: string; failures: string;
  drafted: string; rejected: string; approved_notes: string; measured_approvals: string;
  export_confirmed: string; active_clinicians: string;
  median_minutes: number | null; p90_minutes: number | null; mean_acceptance: number | null;
}

// All events and handoffs are joined through the same physician/window scope.
// An approval with no handoff remains in the denominator rather than disappearing.
export const SCOPED_METRICS_SQL = `
WITH events AS (
  SELECT * FROM public.pilot_metric_events
   WHERE physician_id = ANY($1::uuid[]) AND created_at >= $2::timestamptz AND created_at < $3::timestamptz
), starts AS (
  SELECT physician_id, session_id, min(created_at) AS started_at FROM events
   WHERE event = 'recording_started' AND session_id IS NOT NULL GROUP BY physician_id, session_id
), times AS (
  SELECT extract(epoch FROM (attached.at - s.started_at)) / 60 AS minutes FROM starts s
  JOIN LATERAL (
    SELECT min(created_at) AS at FROM events e WHERE e.physician_id = s.physician_id
      AND e.session_id = s.session_id AND e.event = 'note_attached' AND e.created_at >= s.started_at
  ) attached ON attached.at IS NOT NULL
), approvals AS (
  SELECT DISTINCT ON (physician_id, note_id) physician_id, note_id, created_at, retained_ratio
    FROM events WHERE event = 'note_approved' AND note_id IS NOT NULL
   ORDER BY physician_id, note_id, created_at
)
SELECT (SELECT count(*) FROM times)::text AS sessions_attached,
  (SELECT count(DISTINCT (att.physician_id, att.session_id)) FROM events att
    JOIN starts s ON s.physician_id = att.physician_id AND s.session_id = att.session_id
    JOIN approvals a ON a.physician_id = att.physician_id AND a.note_id = att.note_id
    WHERE att.event = 'note_attached' AND att.created_at >= s.started_at AND a.created_at >= att.created_at
  )::text AS completed_encounters,
  (SELECT count(*) FROM events WHERE event = 'recording_started')::text AS recordings_started,
  (SELECT count(*) FROM events WHERE event IN ('recording_failed', 'transcription_failed'))::text AS failures,
  (SELECT count(*) FROM events WHERE event = 'note_drafted')::text AS drafted,
  (SELECT count(*) FROM events WHERE event = 'note_rejected')::text AS rejected,
  (SELECT count(*) FROM approvals)::text AS approved_notes,
  (SELECT count(*) FROM approvals WHERE retained_ratio IS NOT NULL)::text AS measured_approvals,
  (SELECT count(*) FROM approvals a WHERE EXISTS (
    SELECT 1 FROM public.emr_handoffs h WHERE h.physician_id = a.physician_id AND h.note_id = a.note_id
      AND h.status = 'export_confirmed' AND h.confirmed_at >= a.created_at AND h.confirmed_at < $3::timestamptz
      AND (h.confirmed_at AT TIME ZONE $4)::date = (a.created_at AT TIME ZONE $4)::date
  ))::text AS export_confirmed,
  (SELECT count(DISTINCT physician_id) FROM events)::text AS active_clinicians,
  (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes) FROM times) AS median_minutes,
  (SELECT percentile_cont(0.9) WITHIN GROUP (ORDER BY minutes) FROM times) AS p90_minutes,
  (SELECT avg(retained_ratio)::double precision FROM approvals) AS mean_acceptance`;

export async function capturePilotMetrics(
  tx: Executor, input: unknown, now = Date.now(),
): Promise<PilotMetricReport> {
  const scope = parseMetricScope(input, now);
  const { rows } = await tx.query<MetricRow>(SCOPED_METRICS_SQL, [
    scope.physicianIds, scope.window.from, scope.window.to, scope.window.timeZone,
  ]);
  const row = rows[0];
  if (!row) throw new Error('No aggregate row returned');
  return pilotMetricReportSchema.parse({
    schemaVersion: 1, kind: 'pilot-metrics', dataClass: 'synthetic',
    candidate: scope.candidate, environmentId: scope.environmentId, cohortId: scope.cohortId,
    capturedAt: new Date(now).toISOString(), window: scope.window,
    scopeHash: createHash('sha256').update(JSON.stringify({
      ...scope, physicianIds: [...scope.physicianIds].sort(),
    })).digest('hex'),
    physicianCount: scope.physicianIds.length,
    counts: {
      sessionsAttached: Number(row.sessions_attached), completedEncounters: Number(row.completed_encounters),
      recordingsStarted: Number(row.recordings_started),
      failures: Number(row.failures), drafted: Number(row.drafted), rejected: Number(row.rejected),
      approvedNotes: Number(row.approved_notes), measuredApprovals: Number(row.measured_approvals),
      exportConfirmed: Number(row.export_confirmed), activeClinicians: Number(row.active_clinicians),
    },
    values: {
      medianDocumentationMinutes: row.median_minutes, p90DocumentationMinutes: row.p90_minutes,
      meanAiAcceptanceRatio: row.mean_acceptance,
    },
    retention: 'later_partner_expansion_gate',
  });
}
