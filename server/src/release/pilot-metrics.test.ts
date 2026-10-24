import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';
import { capturePilotMetrics, parseMetricScope, type PilotMetricScope } from './pilot-metrics.js';
import { evaluatePilotMetrics } from './pilot-readiness.js';

const now = Date.parse('2026-02-02T12:00:00Z');
function scope(): PilotMetricScope {
  return {
    schemaVersion: 1, dataClass: 'synthetic', candidate: 'a'.repeat(40),
    environmentId: 'synthetic-only', cohortId: 'fixture-cohort',
    window: { from: '2026-02-01T12:00:00Z', to: '2026-02-02T12:00:00Z', timeZone: 'America/Toronto' },
    physicianIds: [randomUUID()],
  };
}
test('metric capture requires an explicit unique synthetic cohort and a completed valid window', () => {
  for (const change of [
    (value: PilotMetricScope) => { value.physicianIds = []; },
    (value: PilotMetricScope) => { value.physicianIds.push(value.physicianIds[0]!); },
    (value: PilotMetricScope) => { value.window.timeZone = 'not-a-time-zone'; },
    (value: PilotMetricScope) => { value.window.from = value.window.to; },
    (value: PilotMetricScope) => { value.window.to = '2999-01-01T00:00:00Z'; },
    (value: PilotMetricScope) => { value.candidate = 'main'; },
  ]) {
    const value = scope(); change(value);
    assert.throws(() => parseMetricScope(value, now));
  }
  assert.throws(() => parseMetricScope({ ...scope(), dataClass: 'production' }, now));
});

test('scoped SQL measures only the selected cohort/window, preserving missing handoffs and local-day boundaries', {
  skip: !process.env.DATABASE_ADMIN_URL,
}, async () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL!;
  const database = `pilot_metrics_${randomBytes(8).toString('hex')}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  let client: pg.Client | undefined, created = false;
  await admin.connect();
  try {
    // A new database owned by this test, not application tables or an inherited fixture.
    await admin.query(`CREATE DATABASE "${database}"`);
    created = true;
    const url = new URL(adminUrl); url.pathname = `/${database}`;
    client = new pg.Client({ connectionString: url.href });
    await client.connect();
    await client.query(`
      CREATE TABLE public.pilot_metric_events (
        physician_id uuid, session_id uuid, note_id uuid, event text, created_at timestamptz, retained_ratio double precision
      );
      CREATE TABLE public.emr_handoffs (
        physician_id uuid, note_id uuid, status text, confirmed_at timestamptz
      )`);
    const selected = scope(), physician = selected.physicianIds[0]!;
    const notes: string[] = [];
    for (let index = 0; index < 10; index++) {
      const session = randomUUID(), note = randomUUID(); notes.push(note);
      for (const [event, timestamp, ratio] of [
        ['recording_started', '2026-02-01T12:00:00Z', null],
        ['note_drafted', '2026-02-01T12:01:00Z', null],
        ['note_attached', '2026-02-01T12:02:00Z', null],
        ['note_approved', '2026-02-01T12:03:00Z', 0.8],
      ]) await client.query('INSERT INTO public.pilot_metric_events VALUES ($1,$2,$3,$4,$5,$6)',
        [physician, session, note, event, timestamp, ratio]);
      await client.query('INSERT INTO public.emr_handoffs VALUES ($1,$2,$3,$4)',
        [physician, note, 'export_confirmed', '2026-02-01T12:04:00Z']);
      await client.query('INSERT INTO public.pilot_metric_events VALUES ($1,$2,$3,$4,$5,$6)',
        [randomUUID(), session, note, 'recording_failed', '2026-02-01T12:00:00Z', null]);
    }
    await client.query('INSERT INTO public.pilot_metric_events VALUES ($1,$2,$3,$4,$5,$6)',
      [physician, randomUUID(), null, 'recording_failed', selected.window.to, null]);
    let report = await capturePilotMetrics(client, selected, now);
    assert.equal(report.counts.completedEncounters, 10);
    assert.equal(report.counts.failures, 0);
    assert.equal(report.values.medianDocumentationMinutes, 2);
    assert.ok(evaluatePilotMetrics(report).every(row => row.status === 'passed'));
    assert.ok(!JSON.stringify(report).includes(physician));
    for (const id of notes) assert.ok(!JSON.stringify(report).includes(id));

    await client.query("DELETE FROM public.emr_handoffs WHERE note_id=$1", [notes[0]]);
    report = await capturePilotMetrics(client, selected, now);
    assert.equal(report.counts.approvedNotes, 10);
    assert.equal(report.counts.exportConfirmed, 9);
    assert.equal(evaluatePilotMetrics(report).find(row => row.id === 'same-day-emr-handoff')?.status, 'failed');

    await client.query("UPDATE public.pilot_metric_events SET created_at='2026-02-02T02:30:00Z' WHERE note_id=$1 AND event='note_approved'", [notes[1]]);
    await client.query("UPDATE public.emr_handoffs SET confirmed_at='2026-02-02T03:00:00Z' WHERE note_id=$1", [notes[1]]);
    report = await capturePilotMetrics(client, selected, now);
    assert.equal(report.counts.exportConfirmed, 9);
    await client.query("UPDATE public.emr_handoffs SET confirmed_at='2026-02-02T05:30:00Z' WHERE note_id=$1", [notes[1]]);
    report = await capturePilotMetrics(client, selected, now);
    assert.equal(report.counts.exportConfirmed, 8);

    const empty = await capturePilotMetrics(client, { ...selected, physicianIds: [randomUUID()] }, now);
    assert.equal(empty.counts.completedEncounters, 0);
    assert.equal(empty.values.meanAiAcceptanceRatio, null);
    assert.ok(evaluatePilotMetrics(empty).every(row => row.status === 'blocked'));
  } finally {
    if (client) await client.end();
    if (created) await admin.query(`DROP DATABASE "${database}"`);
    await admin.end();
  }
});
