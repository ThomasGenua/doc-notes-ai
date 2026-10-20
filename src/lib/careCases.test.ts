import { describe, it, expect } from 'vitest';
import { careWorksheet, emptyCarePayload, measurementGroups, type CareSource } from './careCases';
describe('care workspace presentation', () => {
  it('keeps every case empty until the clinician supplies facts and decisions', () => {
    const payload = emptyCarePayload();
    expect(payload.sources).toEqual([]); expect(payload.items).toEqual([]); expect(payload.details.decision).toBe('pending');
    expect(careWorksheet('Synthetic review', payload, [])).toContain('UNAPPROVED');
  });
  it('labels clinician statements and exact passages without adding clinical conclusions', () => {
    const payload = emptyCarePayload();
    payload.items.push({ id: 'one', category: 'question', text: 'Confirm the recorded plan.', sourceId: null, quote: '', decision: 'accept', responsible: 'Clinician', dueOn: null, outcome: '' });
    const text = careWorksheet('Follow-up', payload, []);
    expect(text).toContain('Clinician-entered; no source corroboration claimed.'); expect(text).toContain('not a prescription');
  });
  it('does not silently convert, interpret or combine unlike measurements', () => {
    const source = (id: string, unit: string, value: string, range = '0–20'): CareSource => ({ id, kind: 'lab', label: 'Synthetic test', hash: 'h', date: `2026-01-0${id}`, content: '', measurement: { name: 'Test', unit, value, range } });
    const groups = measurementGroups([source('2', 'A', '12'), source('1', 'A', '10'), source('3', 'B', '12'), source('4', 'A', '>20'), source('5', 'A', '15', '0–30')]);
    expect(groups).toHaveLength(1); expect(groups[0].map(s => s.id)).toEqual(['1', '2']);
  });
});
