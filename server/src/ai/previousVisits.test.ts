import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AI_FUNCTIONS } from './registry.js';
import { MAX_PREVIOUS_VISITS, previousVisitsToPrompt, readPreviousVisits } from './previousVisits.js';

const visit = (date: string, assessment = 'Hypertension, above target.', plan = 'Ramipril 5 mg daily. Recheck in 4 weeks.') => ({ date, assessment, plan });

describe('previous visits as background for a new note', () => {
  it('keeps a date with a bounded assessment and plan, and nothing else that was sent', () => {
    const read = readPreviousVisits([{ ...visit('2026-10-02'), transcript: 'the whole earlier visit', patientName: 'Ada' }]);
    assert.deepEqual(read, [visit('2026-10-02')]);
    const long = readPreviousVisits([visit('2026-10-02', 'a'.repeat(5_000), 'p\n\n  p')]);
    assert.equal(long[0]!.assessment.length, 1_500);
    assert.equal(long[0]!.plan, 'p p');
  });

  it('drops what is malformed instead of refusing the note', () => {
    assert.deepEqual(readPreviousVisits(undefined), []);
    assert.deepEqual(readPreviousVisits('2026-10-02: fine'), []);
    assert.deepEqual(readPreviousVisits([null, 'text', { date: 'last week', assessment: 'x' }, { date: '2026-10-02' }, { date: '2026-10-02', assessment: 7, plan: '  ' }]), []);
    assert.deepEqual(readPreviousVisits([{ date: '2026-10-02', plan: 'Recheck.' }]), [{ date: '2026-10-02', assessment: '', plan: 'Recheck.' }]);
  });

  it('takes at most three', () => {
    const many = ['2026-10-05', '2026-09-05', '2026-08-05', '2026-07-05', '2026-06-05'].map((date) => visit(date));
    assert.equal(readPreviousVisits(many).length, MAX_PREVIOUS_VISITS);
    assert.deepEqual(readPreviousVisits(many).map((v) => v.date), ['2026-10-05', '2026-09-05', '2026-08-05']);
  });

  it('labels them as background and says what they may not be used for', () => {
    const prompt = previousVisitsToPrompt([visit('2026-10-02'), { date: '2026-09-01', assessment: '', plan: 'Start ramipril 2.5 mg.' }]);
    assert.match(prompt, /^Previous visits \(background only, from this patient's signed notes\):\n- 2026-10-02\n {2}Assessment: Hypertension, above target\.\n {2}Plan: Ramipril 5 mg daily\. Recheck in 4 weeks\.\n- 2026-09-01\n {2}Plan: Start ramipril 2\.5 mg\.\n/);
    assert.match(prompt, /Never record anything from them as said, found or decided today\./);
    assert.match(prompt, /If today's transcript does not mention it, it does not belong in today's note\./);
    assert.equal(previousVisitsToPrompt([]), '');
    assert.equal(previousVisitsToPrompt([{ date: 'x' }]), '');
  });

  it('reaches the note prompt before the transcript, and changes nothing when none are sent', () => {
    const spec = AI_FUNCTIONS['voice-to-note']!;
    const base = { transcript: 'Patient: the same dose is fine.', patientId: 'p1' };
    const without = spec.buildUserMessage(base) as string;
    const withVisits = spec.buildUserMessage({ ...base, previousVisits: [visit('2026-10-02')] }) as string;
    assert.doesNotMatch(without, /Previous visits/);
    assert.ok(withVisits.indexOf('Previous visits (background only') < withVisits.indexOf('Transcript:'));
    assert.ok(withVisits.endsWith('Patient: the same dose is fine.'));
    // The earlier visits ride with a chart header too, after it.
    const withChart = spec.buildUserMessage({ ...base, patientContext: { id: 'p1', name: 'Ada', age: 61 }, previousVisits: [visit('2026-10-02')] }) as string;
    assert.ok(withChart.indexOf('Patient Context:') < withChart.indexOf('Previous visits'));
    // And malformed background is the note written without it.
    assert.equal(spec.buildUserMessage({ ...base, previousVisits: 'everything' }), without);
  });
});
