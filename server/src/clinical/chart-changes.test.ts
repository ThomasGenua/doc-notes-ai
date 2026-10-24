import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareMedications, compareProblems, compareResults, compareTasks,
  type ComparisonWindow, type PrescriptionRow, type ProblemRow, type LabRow, type TaskRow,
} from './chart-changes.js';

const WINDOW: ComparisonWindow = {
  from: '2026-03-01T00:00:00.000Z',
  to: '2026-06-01T00:00:00.000Z',
  fromEncounterId: 'appt-march',
};
const FIRST_VISIT: ComparisonWindow = { from: null, to: '2026-06-01T00:00:00.000Z', fromEncounterId: null };

const d = (s: string) => new Date(s);

const rx = (over: Partial<PrescriptionRow> = {}): PrescriptionRow => ({
  id: 'rx-1', medication_name: 'Metformin', dosage: '500 mg', frequency: 'twice daily',
  status: 'active', created_at: d('2026-04-01'), expiration_date: null,
  ...over,
});

describe('medications: absence is never a stop', () => {
  it('reports a start recorded inside the window', () => {
    const changes = compareMedications([rx()], WINDOW);
    assert.equal(changes[0]?.kind, 'medication-started');
    assert.match(changes[0]!.summary, /Metformin 500 mg prescribed/);
  });

  it('reports a stop only when a row records one', () => {
    const changes = compareMedications([rx({ status: 'discontinued' })], WINDOW);
    assert.equal(changes[0]?.kind, 'medication-stopped');
    // "recorded as" rather than "stopped": the row says so, which is not the
    // same as knowing the patient stopped taking it.
    assert.match(changes[0]!.summary, /recorded as discontinued/);
  });

  it('says plainly that the record does not date the stop', () => {
    // prescriptions has no updated_at, so there is no date for a status
    // change. Dating it from created_at would date the stop to the
    // prescribing, which is a confident-looking wrong answer.
    const changes = compareMedications([rx({ status: 'discontinued' })], WINDOW);
    assert.match(changes[0]!.summary, /the record does not say when/);
    assert.equal(changes[0]!.sources[0]!.clinicalDate, null);
  });

  it('does not treat an expiry as a discontinuation', () => {
    // A lapsed repeat is not a decision to stop.
    const changes = compareMedications(
      [rx({ expiration_date: d('2026-04-10'), created_at: d('2026-01-01') })],
      WINDOW,
    );
    assert.deepEqual(changes, []);
  });

  it('produces nothing at all for a drug that merely stopped being mentioned', () => {
    // The single most dangerous inference available here. A repeat
    // prescription nobody mentioned this time is the ordinary case.
    assert.deepEqual(compareMedications([rx({ created_at: d('2026-01-01') })], WINDOW), []);
  });

  it('does not treat a prescription outside the window as new', () => {
    assert.deepEqual(compareMedications([rx({ created_at: d('2026-02-01') })], WINDOW), []);
  });

  it('shows two live doses as a conflict instead of choosing', () => {
    const changes = compareMedications(
      [rx({ id: 'a', dosage: '500 mg' }), rx({ id: 'b', dosage: '850 mg' })],
      WINDOW,
    );
    const conflict = changes.find((c) => c.kind === 'conflict');
    assert.ok(conflict, 'expected a conflict');
    assert.equal(conflict!.conflict, true);
    assert.equal(conflict!.sources.length, 2);
    assert.match(conflict!.summary, /more than one dose with no stop recorded/);
  });

  it('does not call it a conflict when one of them is stopped', () => {
    const changes = compareMedications(
      [rx({ id: 'a', dosage: '500 mg', status: 'discontinued' }), rx({ id: 'b', dosage: '850 mg' })],
      WINDOW,
    );
    assert.equal(changes.filter((c) => c.kind === 'conflict').length, 0);
  });
});

describe('problems', () => {
  const problem = (over: Partial<ProblemRow> = {}): ProblemRow => ({
    id: 'p-1', problem_name: 'Type 2 diabetes', status: 'active',
    onset_date: d('2026-03-15'), resolution_date: null,
    created_at: d('2026-03-20'), updated_at: null, ...over,
  });

  it('reports a problem added inside the window', () => {
    const changes = compareProblems([problem()], WINDOW);
    assert.equal(changes[0]?.kind, 'problem-added');
  });

  it('reports a resolution the record actually dates', () => {
    const changes = compareProblems(
      [problem({ created_at: d('2026-01-01'), resolution_date: d('2026-04-01'), status: 'resolved' })],
      WINDOW,
    );
    assert.equal(changes[0]?.kind, 'problem-status-changed');
    assert.match(changes[0]!.summary, /recorded as resolved on 2026-04-01/);
    assert.equal(changes[0]!.sources[0]!.clinicalDate, '2026-04-01T00:00:00.000Z');
  });

  it('does not read an ordinary edit as a clinical change', () => {
    // A typo fix or a severity change touches updated_at. Only
    // resolution_date is evidence that a problem ended.
    assert.deepEqual(
      compareProblems([problem({ created_at: d('2026-01-01'), updated_at: d('2026-04-01') })], WINDOW),
      [],
    );
  });

  it('carries the onset date and the recorded date separately', () => {
    const [change] = compareProblems([problem()], WINDOW);
    assert.equal(change!.sources[0]!.clinicalDate, '2026-03-15T00:00:00.000Z');
    assert.equal(change!.sources[0]!.recordedAt, '2026-03-20T00:00:00.000Z');
  });
});

describe('results are dated by when the test happened', () => {
  const lab = (over: Partial<LabRow> = {}): LabRow => ({
    id: 'lab-1', test_name: 'HbA1c', value: '58', unit: 'mmol/mol', is_abnormal: true,
    test_date: d('2026-04-20'), created_at: d('2026-04-22'), ...over,
  });

  it('includes a test performed inside the window', () => {
    const changes = compareResults([lab()], WINDOW);
    assert.equal(changes[0]?.kind, 'result-new');
    assert.match(changes[0]!.summary, /HbA1c: 58 mmol\/mol \(flagged abnormal\)/);
  });

  it('excludes an old test uploaded recently', () => {
    // A result uploaded today from a test six weeks before the window is not
    // new information about this period.
    assert.deepEqual(
      compareResults([lab({ test_date: d('2026-01-05'), created_at: d('2026-05-30') })], WINDOW),
      [],
    );
  });

  it('keeps both dates so the brief can show the difference', () => {
    const [change] = compareResults([lab()], WINDOW);
    assert.equal(change!.sources[0]!.clinicalDate, '2026-04-20T00:00:00.000Z');
    assert.equal(change!.sources[0]!.recordedAt, '2026-04-22T00:00:00.000Z');
  });
});

describe('problem resolution dates', () => {
  it('prints a resolution date given as a calendar-day string', () => {
    const [change] = compareProblems(
      [{
        id: 'p-1', problem_name: 'Otitis media', status: 'resolved', onset_date: '2026-01-01',
        resolution_date: '2026-04-10', created_at: d('2026-01-02'), updated_at: null,
      }],
      { from: '2026-04-01T00:00:00.000Z', to: '2026-06-01T00:00:00.000Z', fromEncounterId: null },
    );
    assert.match(change!.summary, /recorded as resolved on 2026-04-10$/);
  });
});

describe('outstanding actions', () => {
  const task = (over: Partial<TaskRow> = {}): TaskRow => ({
    id: 't-1', title: 'Chase dietitian referral', status: 'pending',
    due_date: null, created_at: d('2026-04-01'), ...over,
  });
  const now = d('2026-06-01');

  it('lists an open task', () => {
    const changes = compareTasks([task()], now);
    assert.equal(changes[0]?.kind, 'action-outstanding');
  });

  it('says completion is not documented when there is no due date', () => {
    assert.match(compareTasks([task()], now)[0]!.summary, /completion not documented/);
  });

  it('calls a task overdue only against a real due date', () => {
    // Calling it late without one would invent an obligation the record does
    // not carry.
    assert.match(compareTasks([task({ due_date: d('2026-05-01') })], now)[0]!.summary, /overdue/);
    assert.doesNotMatch(compareTasks([task()], now)[0]!.summary, /overdue/);
  });

  it('does not call a future due date overdue', () => {
    assert.doesNotMatch(compareTasks([task({ due_date: d('2026-07-01') })], now)[0]!.summary, /overdue/);
  });

  it('omits a completed task', () => {
    assert.deepEqual(compareTasks([task({ status: 'completed' })], now), []);
  });

  // DATE columns reach here as 'YYYY-MM-DD' strings (db.ts), not Dates.
  it('reads a due date that arrives as a calendar-day string', () => {
    const [change] = compareTasks([task({ due_date: '2026-05-01' })], now);
    assert.match(change!.summary, /due 2026-05-01, overdue/);
  });

  it('does not call a task overdue on the day it is due, at the clinic', () => {
    // 2026-06-02 02:00Z is still the evening of June 1st in Toronto.
    const evening = new Date('2026-06-02T02:00:00Z');
    assert.doesNotMatch(compareTasks([task({ due_date: '2026-06-01' })], evening, 'America/Toronto')[0]!.summary, /overdue/);
    assert.match(compareTasks([task({ due_date: '2026-06-01' })], evening, 'UTC')[0]!.summary, /overdue/);
    // The next morning it is late.
    const nextMorning = new Date('2026-06-02T14:00:00Z');
    assert.match(compareTasks([task({ due_date: '2026-06-01' })], nextMorning, 'America/Toronto')[0]!.summary, /overdue/);
  });
});

describe('a first visit', () => {
  it('treats everything on the chart as in scope', () => {
    const changes = compareMedications([rx({ created_at: d('2020-01-01') })], FIRST_VISIT);
    assert.equal(changes.length, 1);
  });
});
