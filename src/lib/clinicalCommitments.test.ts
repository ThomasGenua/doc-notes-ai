import { describe, expect, it } from 'vitest';
import { filterCommitments, type ClinicalCommitment, priorityLabel, PRIORITY_LABELS } from './clinicalCommitments';
const row = (id: string, due_date: string | null, status = 'pending'): ClinicalCommitment => ({ id, due_date, status, title: id, patient_id: null, patient_name: null, source_note_id: null, priority: 'medium' });
describe('clinical commitment queue', () => {
  const rows = [row('future', '2026-09-20'), row('today', '2026-09-19'), row('overdue', '2026-09-18'), row('undated', null), row('done', '2026-09-18', 'completed'), row('cancelled', null, 'cancelled')];
  it('sorts open tasks by calendar date without treating today as overdue', () => {
    expect(filterCommitments(rows, 'all', '2026-09-19').map(r => r.id)).toEqual(['overdue', 'today', 'future', 'undated']);
    expect(filterCommitments(rows, 'overdue', '2026-09-19').map(r => r.id)).toEqual(['overdue']);
    expect(filterCommitments(rows, 'today', '2026-09-19').map(r => r.id)).toEqual(['today']);
    expect(filterCommitments(rows, 'undated', '2026-09-19').map(r => r.id)).toEqual(['undated']);
  });
});

describe('priority vocabulary', () => {
  it('names a stored priority through a table and has each name in the catalog', async () => {
    const { UI_MESSAGES } = await import('./uiMessages');
    expect(priorityLabel('high')).toBe('High priority');
    expect(priorityLabel('whatever')).toBe('whatever');
    for (const label of Object.values(PRIORITY_LABELS)) {
      expect(Object.prototype.hasOwnProperty.call(UI_MESSAGES, label), label).toBe(true);
    }
  });
});
