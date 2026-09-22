import { isOverdueDate, isTodayDate, clinicTodayDate } from './followUpDates';

export interface ClinicalCommitment {
  id: string;
  title: string;
  patient_id: string | null;
  patient_name: string | null;
  source_note_id: string | null;
  due_date: string | null;
  status: string;
  priority: string;
}

export type CommitmentFilter = 'all' | 'overdue' | 'today' | 'undated';
export function filterCommitments(rows: readonly ClinicalCommitment[], filter: CommitmentFilter, today = clinicTodayDate()) {
  return rows.filter(row => !['completed', 'cancelled'].includes(row.status)).filter(row => {
    if (filter === 'overdue') return row.due_date !== null && isOverdueDate(row.due_date, today);
    if (filter === 'today') return row.due_date !== null && isTodayDate(row.due_date, today);
    if (filter === 'undated') return row.due_date === null;
    return true;
  }).sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.id.localeCompare(b.id));
}

/**
 * What a stored priority is called on screen.
 *
 * A vocabulary map, not `ui(row.priority)`: the catalog is for interface copy,
 * and a column value goes through an explicit table so an unanticipated value
 * is shown as itself and no stored text is ever handed to the translator.
 */
export const PRIORITY_LABELS: Readonly<Record<string, string>> = {
  low: 'Low priority',
  medium: 'Medium priority',
  high: 'High priority',
  urgent: 'Urgent',
};

export function priorityLabel(priority: string): string {
  return PRIORITY_LABELS[priority] ?? priority;
}
