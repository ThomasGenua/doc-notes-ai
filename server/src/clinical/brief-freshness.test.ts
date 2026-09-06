import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cacheIsForPatient, compareFingerprints, describeStaleness, type SourceFingerprintEntry,
} from './brief-freshness.js';

const entry = (over: Partial<SourceFingerprintEntry> = {}): SourceFingerprintEntry => ({
  id: 'lab-1', type: 'lab-result', version: null, recordedAt: '2026-04-22T00:00:00.000Z', ...over,
});

describe('a brief knows when the chart moved', () => {
  it('is current when nothing changed', () => {
    const now = [entry(), entry({ id: 'rx-1', type: 'prescription' })];
    assert.equal(compareFingerprints(now, now).stale, false);
  });

  it('notices a record that arrived', () => {
    const staleness = compareFingerprints([entry()], [entry(), entry({ id: 'lab-2' })]);
    assert.equal(staleness.stale, true);
    assert.deepEqual(staleness.reasons, ['added']);
    assert.equal(staleness.addedCount, 1);
  });

  it('notices a record that changed version', () => {
    const staleness = compareFingerprints(
      [entry({ type: 'clinical-note', version: 1 })],
      [entry({ type: 'clinical-note', version: 2 })],
    );
    assert.deepEqual(staleness.reasons, ['changed']);
  });

  it('notices a record that was removed', () => {
    // The case a max-timestamp check cannot see. A deleted result is exactly
    // as much of a change as a new one.
    const staleness = compareFingerprints([entry(), entry({ id: 'lab-2' })], [entry()]);
    assert.deepEqual(staleness.reasons, ['removed']);
    assert.equal(staleness.removedCount, 1);
  });

  it('treats a brief with no fingerprint as out of date', () => {
    // Briefs written before this existed cannot be shown to be current, and
    // for something a clinician reads instead of the chart that is the same
    // as being out of date.
    assert.equal(compareFingerprints([], [entry()]).stale, true);
    assert.equal(compareFingerprints([], []).stale, true);
  });

  it('reports several kinds of movement at once', () => {
    const staleness = compareFingerprints(
      [entry({ id: 'a' }), entry({ id: 'b', version: 1 })],
      [entry({ id: 'b', version: 2 }), entry({ id: 'c' })],
    );
    assert.deepEqual(staleness.reasons.sort(), ['added', 'changed', 'removed']);
  });
});

describe('describeStaleness', () => {
  it('says nothing about a current brief', () => {
    assert.equal(describeStaleness(compareFingerprints([entry()], [entry()])), '');
  });

  it('counts what moved', () => {
    const text = describeStaleness(compareFingerprints([entry()], [entry(), entry({ id: 'x' })]));
    assert.match(text, /1 new record/);
  });

  it('is honest about a brief it simply cannot vouch for', () => {
    assert.match(describeStaleness(compareFingerprints([], [])), /cannot be shown to be up to date/);
  });
});

describe('a cached brief belongs to one patient', () => {
  it('is served when the appointment still names that patient', () => {
    assert.equal(cacheIsForPatient({ patient_id: 'ada' }, 'ada'), true);
  });

  it('is refused when the appointment was reassigned', () => {
    // The cache is keyed on the appointment. Without this check a reassigned
    // appointment serves the previous patient's chart summary under the new
    // patient's name, at the moment the clinician is walking in.
    assert.equal(cacheIsForPatient({ patient_id: 'ada' }, 'ben'), false);
  });

  it('is refused when the row carries no patient at all', () => {
    assert.equal(cacheIsForPatient({ patient_id: null }, 'ada'), false);
    assert.equal(cacheIsForPatient(null, 'ada'), false);
  });
});
