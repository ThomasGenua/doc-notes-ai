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
