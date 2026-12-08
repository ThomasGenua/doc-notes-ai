// @vitest-environment jsdom
import {it,expect,vi} from 'vitest';
import {render,screen,fireEvent} from '@testing-library/react';
import {TemplateTimingTrial} from './TemplateTimingTrial';
const {generate}=vi.hoisted(()=>({generate:vi.fn()}));
vi.mock('@/lib/generateStylePreview',()=>({generateStylePreview:generate}));
it('measures both completed edits of one fictional encounter without sending the edited text',async()=>{
  generate.mockResolvedValue('Fictional draft'); render(<TemplateTimingTrial usualTemplates={[]} pack={{id:'test',name:'Follow-up',version:2,content:{noteSections:['Plan']}}}/>);
  fireEvent.click(screen.getByText('Compare template editing time'));
  fireEvent.click(screen.getByRole('button',{name:'Generate paired previews'}));
  for(let i=0;i<2;i++){
    fireEvent.click(await screen.findByRole('button',{name:'Start timed review'}));
    fireEvent.change(screen.getByLabelText('Edit the fictional draft'),{target:{value:'My reviewed fictional draft'}});
    fireEvent.change(screen.getByLabelText('Important corrections made'),{target:{value:String(i)}});
    fireEvent.click(screen.getByRole('button',{name:'Finish this review'}));
  }
  expect(screen.getByRole('button',{name:'Download paired result'})).toBeTruthy();
  expect(generate).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(generate.mock.calls)).not.toContain('My reviewed fictional draft');
});
