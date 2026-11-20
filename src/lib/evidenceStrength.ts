import type { EvidenceSource } from './researchWorkbench';

// Use MEDLINE publication types, not keywords in a title or a model's guess.
export const evidenceDesigns = {
  synthesis: {pattern:/^(Systematic Review|Meta-Analysis)$/i, label:"Evidence synthesis", check:"Check the included study designs, risk of bias, heterogeneity and whether an outcome-specific certainty assessment was performed."},
  randomized: {pattern:/^Randomized Controlled Trial$/i, label:"Randomized trial", check:"Check allocation, attrition, comparator, precision and whether the outcome matters to the patient."},
  guidance: {pattern:/^(Practice Guideline|Guideline)$/i, label:"Guidance document", check:"Check the issuing body, methods, currency and population; the strength of a recommendation is not the certainty of its evidence."},
  observational: {pattern:/^Observational Study$/i, label:"Observational evidence", check:"Check confounding, selection and how exposures and outcomes were measured."},
  caseReport: {pattern:/^Case Reports$/i, label:"Case report", check:"Check whether the report is hypothesis-generating; it cannot establish a comparative treatment effect."},
} as const;
export const evidenceFieldLabels = {
  population: "Population / setting",
  outcomes: "Outcomes measured",
  results: "Results",
  limitations: "Limitations",
  certainty: "Source-reported certainty",
} as const;
const fields = [
  ['population',['PARTICIPANTS','PATIENTS','POPULATION','SETTING','SETTINGS','STUDY POPULATION']],
  ['outcomes',['OUTCOMES','MAIN OUTCOME MEASURES','MAIN OUTCOMES AND MEASURES','PRIMARY OUTCOME','OUTCOME MEASURES']],
  ['results',['RESULTS','MAIN RESULTS','FINDINGS']],
  ['limitations',['LIMITATIONS','STRENGTHS AND LIMITATIONS']],
  ['certainty',['CERTAINTY OF EVIDENCE','CERTAINTY OF THE EVIDENCE','QUALITY OF EVIDENCE','QUALITY OF THE EVIDENCE']],
] as const;
export function evidenceStrength(source: Pick<EvidenceSource,'abstract'|'publicationTypes'|'notices'>) {
  // MEDLINE continuation lines are folded by the retriever. All-uppercase section headings
  // delimit only editorial cues; a label in prose never authorizes assigning a grade.
  const sections = new Map<string,string[]>();
  const headings = [...source.abstract.matchAll(/(?:^|(?<=[.!?;\n])\s+)([A-Z][A-Z /&-]{1,55}):\s+/g)];
  for(let i=0;i<headings.length;i++){
    const hit=headings[i], value=source.abstract.slice(hit.index!+hit[0].length,headings[i+1]?.index??source.abstract.length).trim();
    if(value)sections.set(hit[1],[...(sections.get(hit[1])??[]),value]);
  }
  // Cochrane-style abstracts commonly put certainty beside an outcome instead of
  // in its own heading. Return the author's words (including any negation), never
  // turn a phrase like "no high-certainty evidence" into a high badge.
  const wording=source.abstract.split(/(?<=[.!?])\s+(?=[A-Z(])|\n+/).map(s=>s.trim()).filter(s=>
    /\b(?:very low|low|moderate|high)[-\s]certainty (?:of (?:the )?)?evidence\b|\b(?:certainty|quality) of (?:the )?evidence (?:was|is) (?:very low|low|moderate|high)\b/i.test(s));
  if(!fields[4][1].some(t=>sections.has(t))&&wording.length)sections.set('CERTAINTY WORDING',wording);
  return {
    designs:(Object.keys(evidenceDesigns) as (keyof typeof evidenceDesigns)[])
      .filter(id=>source.publicationTypes.some(t=>evidenceDesigns[id].pattern.test(t)))
      .map(id=>({id,label:evidenceDesigns[id].label})),
    fields:fields.map(([id,tags])=>({id,label:evidenceFieldLabels[id],excerpts:[...tags,...(id==='certainty'?['CERTAINTY WORDING']:[])].flatMap(t=>(sections.get(t)??[]).map(text=>({heading:t,text})))})),
    flagged:source.notices.length>0 || source.publicationTypes.some(t=>/retract|erratum|expression of concern|corrected and republished/i.test(t)),
  };
}
