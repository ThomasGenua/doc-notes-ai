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
