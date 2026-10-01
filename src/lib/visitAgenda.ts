/** Agenda labels only. They are not diagnoses and they do not carry findings. */
export interface VisitAgenda { id: string; name: string; topics: string[]; }

export const VISIT_AGENDAS: VisitAgenda[] = [
  { id: 'diabetes-follow-up', name: 'Diabetes follow-up', topics: ['Diabetes follow-up', 'Blood pressure review', 'Medication concerns'] },
  { id: 'blood-pressure', name: 'Blood pressure review', topics: ['Blood pressure review', 'Medication concerns'] },
  { id: 'new-symptom', name: 'New symptom', topics: ['New symptom'] },
];

/** The topics the clinician ticked, in order, dropping blanks and duplicates. */
export function selectedAgendaTopics(offered: readonly string[], picked: readonly string[]): string[] {
  const wanted = new Set(picked);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const topic of offered) {
    const label = topic.trim();
    const key = label.toLowerCase();
    if (!label || !wanted.has(topic) || seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out;
}
