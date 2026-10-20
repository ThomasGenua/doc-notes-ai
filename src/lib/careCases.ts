export type CareKind = 'discharge' | 'renewal' | 'condition' | 'referral';
export type CareSourceKind = 'note' | 'document' | 'lab' | 'prescription' | 'referral';
export const careLabels: Record<CareKind, string> = {
  discharge: 'Discharge follow-up', renewal: 'Renewal review', condition: 'Condition history', referral: 'Referral preparation',
};
export const renewalDecisions = [['pending','Awaiting review'],['clarification','Needs clarification'],['appointment','Needs appointment'],['declined','Declined with reason'],['prepared','Prepared for external prescribing — not issued']] as const;
export const careCategories = [['medication','Medication change to review'],['investigation','Pending investigation'],['appointment','Appointment or referral'],['question','Unresolved question'],['requirement','Destination requirement'],['observation','Clinical observation']] as const;
export const careDecisions = [['pending','Pending review'],['accept','Accepted — action outstanding'],['reject','Rejected with reason'],['done','Done — actual outcome recorded'],['not_required','Not required — reason recorded']] as const;
export interface CareSource {
  id: string; kind: CareSourceKind; label: string; hash: string; content: string; date: string | null;
  measurement?: { name: string; value: string; unit: string | null; range: string | null };
}
export interface CareItem {
  id: string; category: 'medication' | 'investigation' | 'appointment' | 'question' | 'requirement' | 'observation';
  text: string; sourceId: string | null; quote: string;
  decision: 'pending' | 'accept' | 'reject' | 'done' | 'not_required';
  responsible: string; dueOn: string | null; outcome: string;
}
export interface CarePayload {
  sources: Pick<CareSource, 'id' | 'kind' | 'hash'>[];
  notes: string;
  details: { date: string | null; medication: string; dose: string; pharmacy: string; destination: string;
    requirementSource: string; verifiedOn: string | null; decision: 'pending' | 'clarification' | 'appointment' | 'declined' | 'prepared'; decisionReason: string };
  items: CareItem[];
}
export const emptyCarePayload = (): CarePayload => ({
  sources: [], notes: '', items: [],
  details: { date: null, medication: '', dose: '', pharmacy: '', destination: '', requirementSource: '', verifiedOn: null, decision: 'pending', decisionReason: '' },
});
/** No model or clinical conclusions: a visibly unapproved, source-labelled worksheet. */
export function careWorksheet(title: string, payload: CarePayload, sources: CareSource[]) {
  return ['UNAPPROVED REVIEW WORKSHEET — not a prescription, referral transmission or signed note', title,
    `Recorded date: ${payload.details.date ?? 'Not recorded'}`, payload.notes,
    ...payload.items.filter(i => i.decision !== 'reject').map(item => {
      const source = sources.find(s => s.id === item.sourceId);
      return [`${item.category}: ${item.text}`, `Status: ${item.decision}; responsibility: ${item.responsible || 'Not assigned'}; due: ${item.dueOn ?? 'Not set'}`,
        source ? `Source: ${source.label}; record date: ${source.date ?? 'Not recorded'}; ID: ${source.id}\nExact passage: ${item.quote}` : 'Clinician-entered; no source corroboration claimed.',
        item.outcome ? `Recorded outcome: ${item.outcome}` : ''].filter(Boolean).join('\n');
    })].filter(Boolean).join('\n\n');
}
/** Never convert units or join unlike reference ranges; a grouping is not clinical validation. */
export function measurementGroups(sources: CareSource[]) {
  const groups = new Map<string, CareSource[]>();
  for (const source of sources) {
    const m = source.measurement;
    if (!m || !m.unit || !/^-?\d+(?:\.\d+)?$/.test(m.value.trim()) || !source.date) continue;
    const key = JSON.stringify([m.name, m.unit, m.range]);
    groups.set(key, [...(groups.get(key) ?? []), source]);
  }
  return [...groups.values()].filter(group => group.length > 1).map(group => group.sort((a, b) => a.date!.localeCompare(b.date!)));
}
