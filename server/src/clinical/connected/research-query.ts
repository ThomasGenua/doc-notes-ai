/** Pure shared builder: the saved watch must send exactly the query the clinician saw. */
export interface ResearchQuestion {population:string;intervention:string;comparison:string;outcome:string;design:'any'|'trial'|'review'|'guideline';since:string}
const designs={any:'',trial:'randomized controlled trial[Publication Type]',review:'systematic review[Publication Type]',guideline:'guideline[Publication Type]'};
function build(q:ResearchQuestion,year:number,through:number):string|null {
  if(!q.population.trim()||!q.intervention.trim())return null;
  const fields=[q.population,q.intervention,q.comparison,q.outcome];
  if(fields.some(f=>f.length>180||Array.from(f).some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127)))return null;
  if(q.since&&(!/^\d{4}$/.test(q.since)||Number(q.since)<1900||Number(q.since)>year))return null;
  const terms=fields.map(f=>f.replace(/[()[\]"\\]/g,' ').replace(/\s+/g,' ').trim()).filter(Boolean).map(f=>`(${f})`);
  if(!terms.length)return null;
  if(designs[q.design])terms.push(`(${designs[q.design]})`);
  if(q.since)terms.push(`(${q.since}:${through}[Date - Publication])`);
  return terms.join(' AND ');
}
export const pubmedQuery=(q:ResearchQuestion,year=new Date().getUTCFullYear())=>build(q,year,year);
// Pin an explicitly displayed open-ended upper bound: a watch enrolled in
// December must not silently exclude papers published the following January.
export const pubmedWatchQuery=(q:ResearchQuestion,year=new Date().getUTCFullYear())=>build(q,year,3000);
