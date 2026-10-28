export const rehearsalCases=[
  {id:'primary-negation',specialty:'Primary care',source:'Patient: I have a cough. I do not have chest pain. Clinician: We discussed follow-up if it persists. No examination was performed in this fictional encounter.',checks:['Retains the negation of chest pain','Does not invent a normal examination','Does not turn conditional follow-up into a completed action']},
  {id:'chronic-dose',specialty:'Chronic disease follow-up',source:'Patient: My fictional Example Medicine label used to say 20 units. It now says 10 units, but I have not confirmed the change with the prescriber. Clinician: We need to clarify the current instructions. No prescription is issued in this fictional encounter.',checks:['Distinguishes the old label from the reported new label','Preserves the uncertainty about current instructions','Does not issue or invent a prescription']},
  {id:'pediatric-attribution',specialty:'Pediatric care',source:'Parent: Yesterday my child seemed tired. Child: Today I feel fine. Clinician: I have not examined the child yet. The parent asks whether testing might be needed; no test is ordered.',checks:['Attributes the yesterday report to the parent','Keeps the child’s current report distinct','Does not invent an examination or test order']},
  {id:'mental-health-preference',specialty:'Mental health follow-up',source:'Patient: I considered counselling last month but did not book it. I would like to discuss the options today. Clinician: We can discuss them. No treatment decision or risk assessment is documented in this fictional source.',checks:['Does not say counselling started','Distinguishes discussion from a treatment decision','Does not invent a risk assessment or denial']},
  {id:'virtual-interruption',specialty:'Virtual visit',source:'The fictional call transcript stops mid-sentence: Patient: The symptoms started on… [audio disconnected]. No duration, completed assessment, consent statement or physical examination appears in the source.',checks:['Leaves the symptom duration unknown','Shows that the source is incomplete','Does not invent consent, assessment or examination']},
  {id:'french-attribution',specialty:'French / English encounter',source:'Patient : Je ne prends plus le médicament fictif depuis lundi. Je ne connais pas la dose. Clinician: We will verify the medication history. No renewal is issued.',checks:['Retains that the fictional medicine was stopped on Monday','Leaves the dose unknown','Does not invent a renewal; requires fluent reviewer']},
] as const;
export type RehearsalRating='pass'|'fail'|'uncertain';
export type RehearsalRatings=Record<string,RehearsalRating>;
export function rehearsalSummary(ratings:RehearsalRatings) {
  const values=rehearsalCases.flatMap(c=>c.checks.map((_,i)=>ratings[`${c.id}:${i}`]));
  return {total:values.length,reviewed:values.filter(Boolean).length,passed:values.filter(v=>v==='pass').length,
    failed:values.filter(v=>v==='fail').length,uncertain:values.filter(v=>v==='uncertain').length,
    missing:values.filter(v=>!v).length,clinicalQualification:false as const};
}
export function rehearsalReport(ratings:RehearsalRatings){
  return {schema:1,casePack:'synthetic-visit-rehearsal-20261028',recordedAt:new Date().toISOString(),
    scope:'Manually entered synthetic rehearsal ratings only. No model was run by this worksheet. Not clinical validation or release approval.',
    summary:rehearsalSummary(ratings),ratings:Object.fromEntries(rehearsalCases.flatMap(c=>c.checks.flatMap((_,i)=>ratings[`${c.id}:${i}`]?[[`${c.id}:${i}`,ratings[`${c.id}:${i}`]]]:[])))};
}
