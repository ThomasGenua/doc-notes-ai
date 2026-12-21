import { it } from 'node:test';
import assert from 'node:assert/strict';
import { SPECIALTY_STARTERS } from './specialty-starters.js';

it('offers five draft review pathways without filling in clinical answers or clinic approval', () => {
  const starters = new Map(SPECIALTY_STARTERS.map(row => [row.specialty, row]));
  for (const specialty of ['Primary care', 'Cardiology', 'Psychiatry', 'Pediatrics', 'Emergency medicine']) {
    const starter = starters.get(specialty);
    assert.ok(starter);
    assert.equal(starter.status, 'draft');
    assert.equal(starter.clinicApprovalReference, '');
    assert.ok(starter.noteSections.length >= 5);
    assert.match(starter.instructions, /not monitored for emergencies/);
    assert.deepEqual(starter.questions.map(q => q.key), ['q1', 'q2', 'q3']);
    assert.ok(starter.questions.every(q => q.label.endsWith('?') && !('answer' in q)));
  }
  assert.match(starters.get('Pediatrics')!.noteSections.join(' '), /attribution/);
  assert.match(starters.get('Emergency medicine')!.noteSections.join(' '), /pending/);
});
