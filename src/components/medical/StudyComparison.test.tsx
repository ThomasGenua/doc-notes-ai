// @vitest-environment jsdom
import {afterEach,expect,it} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {StudyComparisonTable} from './StudyComparison';
import {comparisonRows,comparisonValid} from '@/lib/studyComparison';
import {comparisonText} from '../../../server/src/clinical/connected/research-comparison-model';
import type {EvidenceSource} from '@/lib/researchWorkbench';
const source:EvidenceSource={pmid:'123',title:'Synthetic source',journal:'Synthetic',date:'2025',authors:[],publicationTypes:[],abstract:'Twenty synthetic participants. No treatment conclusion.',notices:[],url:'https://pubmed.ncbi.nlm.nih.gov/123/',hash:'a'.repeat(64)};
afterEach(cleanup);
it('shows outcome-specific certainty only when recorded, with the same source excerpt as the saved snapshot',()=>{
  const quote='Low certainty for participation.',s={...source,abstract:quote};
  const rows=comparisonRows([s],{'123':{certainty:{value:'Participation outcome: low, as reported by the authors.',quote}}});
  expect(comparisonValid([s],rows)).toBe(true);
  expect(comparisonText(rows)).toContain('certainty: Participation outcome: low, as reported by the authors.');
  render(<StudyComparisonTable rows={rows}/>);
  expect(screen.getByText('Source-reported certainty and the outcome it applies to')).toBeTruthy();
  expect(screen.getByText(quote)).toBeTruthy();
});
it('requires exact unambiguous excerpts for every entered observation',()=>{
  const rows=comparisonRows([source],{'123':{population:{value:' Twenty participants. ',quote:' Twenty synthetic participants. '}}});expect(comparisonValid([source],rows)).toBe(true);
  expect(rows[0].cells.population?.value).toBe('Twenty participants.');expect(comparisonValid([{...source,abstract:source.abstract+source.abstract}],rows)).toBe(false);expect(comparisonValid([{...source,hash:'b'.repeat(64)}],rows)).toBe(false);
  for(const cell of [{value:'Observation',quote:''},{value:'',quote:'Twenty synthetic participants.'},{value:'Observation',quote:'Invented excerpt'}])expect(comparisonValid([source],comparisonRows([source],{'123':{population:cell}}))).toBe(false);
});
it('keeps missing outcomes unknown, excludes unselected sources and preserves exact saved comparison text',()=>{
  const rows=comparisonRows([source],{'123':{population:{value:'Twenty participants.',quote:'Twenty synthetic participants.'}},'999':{outcomes:{value:'Do not save',quote:'No source'}}});
  expect(rows).toHaveLength(1);expect(comparisonText(rows)).toContain('outcomes: Not reported in this comparison — not evidence of absence');expect(comparisonText(rows)).not.toContain('Do not save');
  render(<StudyComparisonTable rows={rows}/>);expect(screen.getByRole('table').textContent).toContain('Twenty participants.');expect(screen.getAllByText('Not reported in this comparison')).toHaveLength(5);
});
