import type {StudyComparison,ComparisonCells} from '../../server/src/clinical/connected/research-comparison-model';
import type {EvidenceSource} from './researchWorkbench';
export type Comparisons=Record<string,ComparisonCells>;
export const comparisonLabels={population:'Population',design:'Study design',intervention:'Intervention and comparator',outcomes:'Outcomes',harms:'Harms',limitations:'Limitations',certainty:'Source-reported certainty and the outcome it applies to'} as const;
export function comparisonRows(sources:EvidenceSource[],values:Comparisons):StudyComparison[]{
  if(!sources.some(s=>Object.values(values[s.pmid]??{}).some(c=>c.value||c.quote)))return [];
  return sources.map(({pmid,title,url,hash})=>({pmid,title,url,hash,cells:Object.fromEntries(Object.entries(values[pmid]??{}).filter(([,cell])=>cell.value||cell.quote).map(([key,cell])=>[key,{value:cell.value.trim(),quote:cell.quote.trim()}]))}));
}
export function comparisonValid(sources:EvidenceSource[],rows:StudyComparison[]){
  return rows.every(row=>{const source=sources.find(s=>s.pmid===row.pmid&&s.hash===row.hash);return !!source&&Object.values(row.cells).every(c=>!!c.value.trim()&&!!c.quote.trim()&&source.abstract.includes(c.quote)&&source.abstract.indexOf(c.quote)===source.abstract.lastIndexOf(c.quote));});
}
