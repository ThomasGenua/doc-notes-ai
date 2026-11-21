// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {AskCanadianGuidance} from './AskCanadianGuidance';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/hooks/useGuidanceRegister',()=>({useGuidanceRegister:()=>null}));
afterEach(()=>{cleanup();post.mockReset();});
async function miss(s:string){render(<AskCanadianGuidance standalone/>);fireEvent.click(screen.getByText('Ask Canadian Guidance'));
  fireEvent.change(screen.getByLabelText('Your general question'),{target:{value:s}});fireEvent.click(screen.getByText('Look up question'));
  return screen.findByText('We need this topic');}
it('offers scoped related questions, not an answer, and requires a new exact lookup',async()=>{
  await miss('How much bedtime rest for older adults with a sleep disorder?');
  const choices=screen.getAllByText('Choose this exact question');expect(choices.length).toBe(2);
  expect(screen.getByText(/not ages 65/)).toBeTruthy();expect(screen.getByText(/not infants/)).toBeTruthy();
  fireEvent.click(choices[0]);expect(screen.queryByText('Checking sources…')).toBeNull();
  expect((screen.getByLabelText('Your general question') as HTMLInputElement).value).toContain('18–64');
  expect(post).not.toHaveBeenCalled();
});
it('never transmits an unmatched question or makes a topic request implicitly',async()=>{
  await miss('Unrelated synthetic wording with private details');expect(screen.queryByText('Choose this exact question')).toBeNull();expect(post).not.toHaveBeenCalled();
});
it('records and removes a chosen category without sending typed text or chart identifiers',async()=>{
  post.mockImplementation(async(url:string)=>({data:url.endsWith('/practices')?[{id:'p',name:'Test clinic'}]:url.endsWith('/request')?[{topic:'blood-pressure',mine:true,total:1}]:[],error:null}));
  fireEvent.click(await miss('Unrelated synthetic wording with private details'));
  const select=await screen.findByLabelText('Topic to request');fireEvent.change(select,{target:{value:'blood-pressure'}});
  fireEvent.click(screen.getByText('Request selected topic'));await screen.findByText('Requested topics in this clinic');
  fireEvent.click(screen.getByText('Remove my request'));await screen.findByText('Request selected topic');
  expect(post.mock.calls.map(c=>c[1])).toEqual([{}, {practiceId:'p'}, {practiceId:'p',topic:'blood-pressure',confirmed:true},{practiceId:'p',topic:'blood-pressure',confirmed:true}]);
});
