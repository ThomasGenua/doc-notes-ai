import {emptyDecisionMemory,type CarePayload,type CareSource} from './careCases';
export interface DecisionSuggestion {choice:string;rationale:string|null;alternatives:string|null;patientPreference:string|null;revisitWhen:string|null}
export interface QuestionSuggestion {referralQuote:string;reportQuote:string|null}
export interface DiscrepancySuggestion {topic:string;left:{sourceId:string;quote:string};right:{sourceId:string;quote:string}}
export interface CareSuggestions {decisions?:DecisionSuggestion[];questions?:QuestionSuggestion[];discrepancies?:DiscrepancySuggestion[]}
export function applyDiscrepancySuggestion(payload:CarePayload,row:DiscrepancySuggestion):CarePayload|null{
  const rows=payload.discrepancies;if(!rows||rows.length>=20||row.left.sourceId===row.right.sourceId||![row.left,row.right].every(side=>payload.sources.some(s=>s.id===side.sourceId)))return null;
  const key=(r:DiscrepancySuggestion)=>[`${r.left.sourceId}:${r.left.quote}`,`${r.right.sourceId}:${r.right.quote}`].sort().join('|');
  if(rows.some(d=>key(d)===key(row)))return null;
  return {...payload,discrepancies:[...rows,{...row,id:crypto.randomUUID(),left:{...row.left,context:'uncertain',eventOn:null},right:{...row.right,context:'uncertain',eventOn:null},status:'pending',resolution:'',followupItemId:null}]};
}
export function canPrefillDecision(payload:CarePayload){
  const m=payload.decisionMemory;return !m||![m.choice,m.rationale,m.alternatives,m.patientPreference,m.revisitWhen,m.quote].some(v=>v.trim());
}
export function applyDecisionSuggestion(payload:CarePayload,row:DecisionSuggestion,source:CareSource):CarePayload|null{
  if(!canPrefillDecision(payload)||!payload.sources.some(s=>s.id===source.id&&s.hash===source.hash))return null;
  return {...payload,decisionMemory:{...emptyDecisionMemory(),choice:row.choice,rationale:row.rationale??'',alternatives:row.alternatives??'',patientPreference:row.patientPreference??'',revisitWhen:row.revisitWhen??'',sourceId:source.id,quote:row.choice}};
}
export function applyQuestionSuggestion(payload:CarePayload,row:QuestionSuggestion,referralId:string,reportId:string):CarePayload|null{
  const review=payload.consultation;
  if(!review||review.referralId!==referralId||review.reportId!==reportId||review.questions.length>=20||review.questions.some(q=>q.referralQuote===row.referralQuote))return null;
  return {...payload,consultation:{...review,questions:[...review.questions,{id:crypto.randomUUID(),question:row.referralQuote,referralQuote:row.referralQuote,reportQuote:row.reportQuote??'',coverage:'pending',assessment:'',followupItemId:null}]}};
}
