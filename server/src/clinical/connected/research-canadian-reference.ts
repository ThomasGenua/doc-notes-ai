/** Metadata and clinician notes only; no fetch, source-text import or clinical inference. */
export interface CanadianReference {
  kind:'canada-ca-manual';
  url:string;
  title:string;
  sourceRevision:string;
  sourceDate:string;
  accessedOn:string;
  locator:string;
  applicability:string;
  assessment:string;
}
export const canadianReferenceRevision='Clinician-entered Canada.ca reference';
export const canadianReferenceEntries=[
  {title:'Canadian Immunization Guide',url:'https://www.canada.ca/en/public-health/services/canadian-immunization-guide.html'},
  {title:'National Advisory Committee on Immunization (NACI): Statements and publications',url:'https://www.canada.ca/en/public-health/services/immunization/national-advisory-committee-on-immunization-naci.html'},
  {title:'MedEffect Canada',url:'https://www.canada.ca/en/health-canada/services/drugs-health-products/medeffect-canada.html'},
] as const;
export const canadianEntryLinksCheckedOn='2026-11-04';
export function canadianPublisher(value:string):string|null {
  try {
    const url=new URL(value);
    if(url.href!==value||url.protocol!=='https:'||url.hostname!=='www.canada.ca'||url.username||url.password||url.port||url.search||url.hash)return null;
    if(/^\/(?:en\/health-canada|fr\/sante-canada)\/services\/[a-z0-9/-]+\.html$/.test(url.pathname))return 'Health Canada';
    if(/^\/(?:en\/public-health|fr\/sante-publique)\/services\/[a-z0-9/-]+\.html$/.test(url.pathname))return 'Public Health Agency of Canada';
    return null;
  }catch{return null;}
}
function day(value:string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number(value.slice(0,4))>=1900&&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`))&&new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)===value;
}
export function validCanadianReference(value:CanadianReference,today:string) {
  return value.kind==='canada-ca-manual'&&value.url.length<=1000&&!!canadianPublisher(value.url)&&
    ([['title',300],['sourceRevision',180],['locator',500],['applicability',1200],['assessment',2000]] as const).every(([key,max])=>
      value[key]===value[key].trim()&&value[key].length>0&&value[key].length<=max&&
      Array.from(value[key]).every(c=>{const code=c.charCodeAt(0);return code!==127&&(code>=32||code===9||code===10||code===13);}))&&
    day(value.accessedOn)&&value.accessedOn<=today&&
    (!value.sourceDate||(day(value.sourceDate)&&value.sourceDate<=value.accessedOn));
}
export function canadianReferenceText(value:CanadianReference) {
  return [
    'Canadian guidance reference - clinician-entered metadata, not retrieved or independently verified',
    `Publisher inferred from URL: ${canadianPublisher(value.url)??'Unsupported source'}`,
    `Title (clinician-entered): ${value.title}`,
    `Original source: ${value.url}`,
    `Source revision (clinician-entered): ${value.sourceRevision}`,
    `Source publication/update date (clinician-entered): ${value.sourceDate||'Not stated'}`,
    `Clinician-reported access date: ${value.accessedOn}`,
    `Section or recommendation locator (clinician-entered): ${value.locator}`,
    `Canadian/local applicability and gaps (clinician-entered): ${value.applicability}`,
    `Clinician review notes, not source quotations: ${value.assessment}`,
    'No source text was imported. Source existence, revision, current notices and clinical interpretation were not verified by the application.',
    'Manual review required: reopen the original source and check updates, withdrawal and local applicability. No automated recheck or clinical recommendation is available.',
  ].join('\n\n');
}
