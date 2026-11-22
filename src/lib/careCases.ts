import type {EapFollowup} from './api/database.types';
export type CareKind = 'discharge' | 'renewal' | 'condition' | 'referral' | 'decision' | 'consultation' | 'discrepancy' | 'response' | 'eap';
export type CareSourceKind = 'note' | 'document' | 'lab' | 'prescription' | 'referral' | 'checkin';
export const careLabels: Record<CareKind, string> = {
  discharge: 'Discharge follow-up', renewal: 'Renewal review', condition: 'Condition history', referral: 'Referral preparation',
  decision: 'Clinical decision memory', consultation: 'Specialist-answer review',
  discrepancy:'Cross-record discrepancies',response:'Treatment response review',
  eap:'Ontario drug coverage follow-up',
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
  eap?:EapFollowup|null;
  discrepancies?:Discrepancy[]|null;
  treatmentResponse?:TreatmentResponse|null;
  decisionMemory?: DecisionMemory | null;
  consultation?: ConsultationReview | null;
  sources: Pick<CareSource, 'id' | 'kind' | 'hash'>[];
  notes: string;
  details: { date: string | null; medication: string; dose: string; pharmacy: string; destination: string;
    requirementSource: string; verifiedOn: string | null; decision: 'pending' | 'clarification' | 'appointment' | 'declined' | 'prepared'; decisionReason: string };
  items: CareItem[];
}
export interface ReviewPassage {sourceId:string;quote:string;context:'current-record'|'historical'|'planned'|'reported'|'uncertain';eventOn:string|null}
export interface Discrepancy {id:string;topic:string;left:ReviewPassage;right:ReviewPassage;status:'pending'|'clarified'|'unresolved';resolution:string;followupItemId:string|null}
export interface TreatmentObservation {id:string;on:string;sourceId:string;quote:string;kind:'symptom'|'measurement'|'adverse-event'|'adherence'|'other';reporter:'patient'|'caregiver'|'clinician'|'document'|'unknown';label:string;value:string;unit:string;interpretation:string}
export interface TreatmentResponse {change:string;startedOn:string;sourceId:string;quote:string;question:string;observations:TreatmentObservation[];conclusion:string;missingFollowup:string}
export const emptyTreatmentResponse=():TreatmentResponse=>({change:'',startedOn:'',sourceId:'',quote:'',question:'',observations:[],conclusion:'',missingFollowup:''});
export interface DecisionMemory {
  choice: string; rationale: string; alternatives: string; patientPreference: string; revisitWhen: string;
  sourceId: string | null; quote: string;
}
export interface ConsultationQuestion {
  id: string; question: string; referralQuote: string;
  coverage: 'pending' | 'answered' | 'partial' | 'not_located'; reportQuote: string;
  assessment: string; followupItemId: string | null;
}
export interface ConsultationReview { referralId: string; reportId: string; questions: ConsultationQuestion[] }
export const emptyDecisionMemory = (): DecisionMemory => ({choice:'',rationale:'',alternatives:'',patientPreference:'',revisitWhen:'',sourceId:null,quote:''});
export const answerCoverage = [['pending','Pending review'],['answered','Answered — clinician assessed'],['partial','Partially answered'],['not_located','Answer not located in this report']] as const;
export function refreshCareSource(payload: CarePayload, source: CareSource): CarePayload {
  return { ...payload, sources: [...payload.sources.filter(s => !(s.id === source.id && s.kind === source.kind)), {id:source.id,kind:source.kind,hash:source.hash}],
    discrepancies:payload.discrepancies?.map(d=>[d.left.sourceId,d.right.sourceId].includes(source.id)?{...d,status:'pending',resolution:''}:d),
    treatmentResponse:payload.treatmentResponse?{...payload.treatmentResponse,conclusion:''}:payload.treatmentResponse,
    items: payload.items.map(i => i.sourceId === source.id ? {...i,decision:'pending',outcome:''} : i),
    consultation: payload.consultation && [payload.consultation.referralId,payload.consultation.reportId].includes(source.id)
      ? {...payload.consultation,questions:payload.consultation.questions.map(q=>({...q,coverage:'pending',assessment:''}))} : payload.consultation,
  };
}
export const emptyCarePayload = (): CarePayload => ({
  sources: [], notes: '', items: [],
  details: { date: null, medication: '', dose: '', pharmacy: '', destination: '', requirementSource: '', verifiedOn: null, decision: 'pending', decisionReason: '' },
});
/** No model or clinical conclusions: a visibly unapproved, source-labelled worksheet. */
export function careWorksheet(title: string, payload: CarePayload, sources: CareSource[]) {
  return ['UNAPPROVED REVIEW WORKSHEET — not a prescription, referral transmission or signed note', title,
    `Recorded date: ${payload.details.date ?? 'Not recorded'}`, payload.notes,
    ...(payload.discrepancies?.map(d=>`DISCREPANCY: ${d.topic}\nLeft: ${d.left.sourceId} (${d.left.context}; event ${d.left.eventOn??'unknown'})\n${d.left.quote}\nRight: ${d.right.sourceId} (${d.right.context}; event ${d.right.eventOn??'unknown'})\n${d.right.quote}\nReview: ${d.status}\nAssessment: ${d.resolution||'Pending'}\nFollow-up item: ${d.followupItemId??'Not linked'}`)??[]),
    ...(payload.treatmentResponse?[`TREATMENT RESPONSE — temporal observations, not proof of causation\n${JSON.stringify(payload.treatmentResponse,null,2)}`]:[]),
    ...(payload.decisionMemory ? [
      'CLINICIAN-RECORDED DECISION — not model-inferred reasoning',
      `Decision: ${payload.decisionMemory.choice}`, `Rationale: ${payload.decisionMemory.rationale}`,
      `Alternatives discussed: ${payload.decisionMemory.alternatives}`, `Patient preference as recorded: ${payload.decisionMemory.patientPreference}`,
      `Revisit criteria: ${payload.decisionMemory.revisitWhen}`,
      payload.decisionMemory.sourceId ? `Supporting source: ${payload.decisionMemory.sourceId}\nPassage: ${payload.decisionMemory.quote}` : 'Clinician-entered; no source corroboration claimed.',
    ] : []),
    ...(payload.consultation ? [
      'CONSULTATION REVIEW — not referral closure, prescribing or proof of care',
      `Referral source: ${payload.consultation.referralId}; report source: ${payload.consultation.reportId}`,
      ...payload.consultation.questions.map(q=>`Question: ${q.question}\nReferral passage: ${q.referralQuote}\nClinician-assessed coverage: ${q.coverage}\nReport passage: ${q.reportQuote||'None recorded'}\nAssessment: ${q.assessment||'Pending'}\nFollow-up item: ${q.followupItemId||'Not linked'}`),
    ] : []),
    ...payload.items.filter(i => i.decision !== 'reject').map(item => {
      const source = sources.find(s => s.id === item.sourceId);
      return [`${item.category}: ${item.text}`, `Status: ${item.decision}; responsibility: ${item.responsible || 'Not assigned'}; due: ${item.dueOn ?? 'Not set'}`,
        source ? `Source: ${source.label}; record date: ${source.date ?? 'Not recorded'}; ID: ${source.id}\nExact passage: ${item.quote}` : item.sourceId ? `Recorded source ID: ${item.sourceId}; not verified in this historical display.\nRecorded passage: ${item.quote}` : 'Clinician-entered; no source corroboration claimed.',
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
