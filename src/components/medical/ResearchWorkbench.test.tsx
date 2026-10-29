// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
vi.mock('@/hooks/useUnsavedWork',()=>({useUnsavedWork:vi.fn()}));
import {ResearchWorkbench} from './ResearchWorkbench';
afterEach(cleanup);
it('does not expose an outbound search until the exact clinician query is confirmed',()=>{
  render(<ResearchWorkbench scope="p:n"/>);fireEvent.click(screen.getByText('Research question and appraisal'));
  expect(screen.queryByRole('link',{name:'Open PubMed search'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Population or condition'),{target:{value:'Adults'}});fireEvent.change(screen.getByLabelText('Intervention or exposure'),{target:{value:'Exercise'}});
  fireEvent.click(screen.getByRole('checkbox',{name:'I reviewed this exact query and it contains no patient-identifying information. Send it to PubMed.'}));expect(screen.getByRole('link',{name:'Open PubMed search'}).getAttribute('href')).toContain('pubmed.ncbi.nlm.nih.gov');
  fireEvent.change(screen.getByLabelText('Intervention or exposure'),{target:{value:'Sleep'}});expect(screen.queryByRole('link',{name:'Open PubMed search'})).toBeNull();
});
it('does not carry a question into another visit',()=>{const view=render(<ResearchWorkbench scope="p:n"/>);fireEvent.click(screen.getByText('Research question and appraisal'));fireEvent.change(screen.getByLabelText('Population or condition'),{target:{value:'General question'}});view.rerender(<ResearchWorkbench scope="p:other"/>);fireEvent.click(screen.getByText('Research question and appraisal'));expect((screen.getByLabelText('Population or condition') as HTMLInputElement).value).toBe('');});
