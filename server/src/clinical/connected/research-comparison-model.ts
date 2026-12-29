/** Shared, deterministic presentation only. No model inference or patient context. */
export const comparisonFields=['population','design','intervention','outcomes','harms','limitations','certainty','guidance'] as const;
export type ComparisonField=typeof comparisonFields[number];
export type ComparisonCells=Partial<Record<ComparisonField,{value:string;quote:string}>>;
export interface StudyComparison {pmid:string;title:string;url:string;hash:string;cells:ComparisonCells}
export function comparisonText(rows:StudyComparison[]){
  if(!rows.length)return '';
  return ['Study comparison — clinician-entered interpretation of selected abstract excerpts; not full-text review',...rows.map(row=>[
    // Legacy snapshots must keep their exact canonical text when the new optional cell is absent.
    `PMID ${row.pmid}: ${row.title}`,...comparisonFields.filter(field=>!['certainty','guidance'].includes(field)||row.cells[field]).map(field=>{
      const cell=row.cells[field];return cell?.value.trim()?`${field}: ${cell.value}\nSupporting abstract excerpt: ${cell.quote}`:`${field}: Not reported in this comparison — not evidence of absence`;
    }),
  ].join('\n\n'))].join('\n\n');
}
