import {comparisonText,type StudyComparison} from '../../server/src/clinical/connected/research-comparison-model';
export interface ResearchQuestion {population:string;intervention:string;comparison:string;outcome:string;design:'any'|'trial'|'review'|'guideline';since:string}
export const emptyResearchQuestion=():ResearchQuestion=>({population:'',intervention:'',comparison:'',outcome:'',design:'any',since:''});
const designs={any:'',trial:'randomized controlled trial[Publication Type]',review:'systematic review[Publication Type]',guideline:'guideline[Publication Type]'};
/** No chart context, model output, identifiers or patient names are read here. */
export function pubmedQuery(q:ResearchQuestion,year=new Date().getFullYear()):string|null {
  if(!q.population.trim()||!q.intervention.trim())return null;
  const fields=[q.population,q.intervention,q.comparison,q.outcome];
  if(fields.some(f=>f.length>180||Array.from(f).some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127)))return null;
  if(q.since&&(!/^\d{4}$/.test(q.since)||Number(q.since)<1900||Number(q.since)>year))return null;
  const terms=fields.map(f=>f.replace(/[()[\]"\\]/g,' ').replace(/\s+/g,' ').trim()).filter(Boolean).map(f=>`(${f})`);
  if(!terms.length)return null;
  if(designs[q.design])terms.push(`(${designs[q.design]})`);
  if(q.since)terms.push(`(${q.since}:${year}[Date - Publication])`);
  return terms.join(' AND ');
}
export function pubmedLink(query:string) {return `https://pubmed.ncbi.nlm.nih.gov/?${new URLSearchParams({term:query,sort:'date'})}`;}
export interface Appraisal {source:string;design:string;population:string;benefits:string;harms:string;limitations:string;applicability:string;decision:string}
export const emptyAppraisal=():Appraisal=>({source:'',design:'',population:'',benefits:'',harms:'',limitations:'',applicability:'',decision:''});
export function appraisalWorksheet(query:string|null,a:Appraisal) {
  return ['Research worksheet — clinician-entered, not a recommendation or a chart entry',
    `Search strategy: ${query??'Not prepared'}`,query?`Search link: ${pubmedLink(query)}`:'',
    ...Object.entries(a).map(([key,value])=>`${key}: ${value.trim()||'Not recorded'}`),
    'Source existence, study quality, current guidance and patient applicability require independent review. No source text was retrieved or verified by this worksheet.'].filter(Boolean).join('\n\n');
}
export interface EvidenceSource {pmid:string;title:string;journal:string;date:string;authors:string[];publicationTypes:string[];abstract:string;notices:string[];url:string;hash:string}
export interface EvidenceFinding {pmid:string;quote:string;interpretation:string}
/** One exact snapshot feeds both copy and explicit private saving. Full abstracts and unreviewed findings are not persisted. */
export function evidenceWorksheet(query:string,retrievedAt:string,sources:EvidenceSource[],findings:EvidenceFinding[],applicability:string,assessment:string,comparisons:StudyComparison[]=[]){
  return ['Research appraisal — clinician-reviewed, abstract-only; not a treatment recommendation',`Query: ${query}`,`Retrieved: ${retrievedAt}`,
    ...sources.map(s=>`${s.title}\n${s.journal}; ${s.date}\n${s.url}\nSnapshot: ${s.hash}\nNotices: ${s.notices.join('; ')||'None returned — not independently verified'}`),
    ...findings.filter(f=>sources.some(s=>s.pmid===f.pmid)).map(f=>`PMID ${f.pmid}\nSupporting excerpt: ${f.quote}\nClinician-reviewed interpretation: ${f.interpretation}`),
    comparisonText(comparisons),`Local applicability, conflicts and gaps: ${applicability}`,`Clinician assessment: ${assessment}`,
    'This is not a systematic search. Full text, current guidance and patient applicability require independent review.',
    'Retrieval metadata describes a past snapshot. Saving does not recheck the source or grant clinic approval.'].join('\n\n');
}
