export type CoverageListing = { din: string; effective: string; status: 'limited-use'|'listed'|'non-benefit'|'not-found'|'outdated'; name?: string; strength?: string; form?: string; criteriaGroup?: string|null;identitySource?:'Health Canada DPD' };
export type CoverageChart = { patientId: string; physicianId: string; label: string };
export type PriorRx = { id: string; medication_name: string; dosage: string; frequency: string; duration:string|null; recorded_on:string; hash:string };
export type CoveragePath = ''|'lu'|'eap';
export type CoverageFields = { product: string; indication: string; criterion: string; reasonCode: string; history: string; rationale: string };
// A corrected presentation or LU category can change within one effective edition.
export const worksheetProductKey=(v:CoverageListing)=>JSON.stringify([v.din,v.effective,v.status,v.name??'',v.strength??'',v.form??'',v.criteriaGroup??'',v.identitySource??'']);

export function initialCoverageFields(listing: CoverageListing): CoverageFields {
  return {product: [listing.name, listing.strength, listing.form].filter(Boolean).join(' · '), indication:'', criterion:'', reasonCode:'', history:'', rationale:''};
}
export function canPrepareLu(listing: CoverageListing) {
  return listing.status === 'limited-use' && /^\d{9}$/.test(listing.criteriaGroup??'');
}
export function coverageGaps(path: CoveragePath, listing: CoverageListing, f: CoverageFields, reviewed: boolean, ui: (message: string) => string = message => message) {
  const gaps: string[] = [];
  if (!path || (path==='lu' && !canPrepareLu(listing))) gaps.push(ui('Choose an available paperwork pathway.'));
  if (!f.product.trim()) gaps.push(ui('Verify the requested product, strength and form.'));
  if (!f.indication.trim()) gaps.push(ui('Enter the documented indication.'));
  if (!reviewed || !f.criterion.trim()) gaps.push(ui('Review and identify the applicable Ministry criteria.'));
  if (path==='lu' && !/^\d{3}$/.test(f.reasonCode.trim())) gaps.push(ui('Enter the verified three-digit Reason for Use code.'));
  if (path==='eap' && !f.history.trim()) gaps.push(ui('Describe prior therapy and documented outcomes, or state what is unknown.'));
  if (!f.rationale.trim()) gaps.push(ui('Enter the documented rationale and identify outstanding evidence.'));
  return gaps;
}
export function coverageDraft(path: Exclude<CoveragePath,''>, listing: CoverageListing, f: CoverageFields, prior: PriorRx[], chartLabel?: string) {
  const rows = [
    chartLabel && 'Chart: '+chartLabel,
    'Requested product: '+f.product.trim()+' (identifier '+listing.din+')',
    'Formulary snapshot: '+listing.effective+' · '+listing.status,
    listing.identitySource&&'Product presentation source: '+listing.identitySource,
    'Documented indication: '+f.indication.trim(),
    'Ministry criteria reviewed: '+f.criterion.trim(),
    path==='lu' && 'Clinician-entered Reason for Use code: '+f.reasonCode.trim(),
    ...prior.map(r=>'Chart prescription recorded '+r.recorded_on+' (not proof of use or response): '+[r.medication_name,r.dosage,r.frequency,r.duration].filter(Boolean).join(' · ')),
    f.history.trim() && 'Documented therapy history, dates and outcomes: '+f.history.trim(),
    'Clinician rationale / outstanding information: '+f.rationale.trim(),
  ];
  return rows.filter(Boolean).join('\n');
}
export function coverageCopy(path: Exclude<CoveragePath,''>, body: string) {
  return (path==='lu'?'Limited Use criteria worksheet':'Exceptional Access preparation worksheet')+' — DRAFT, NOT SUBMITTED\n'+body.trim();
}
