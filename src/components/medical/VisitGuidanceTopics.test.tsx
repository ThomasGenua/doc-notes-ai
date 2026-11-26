// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {AskCanadianGuidance} from './AskCanadianGuidance';
import {editorialPacket} from '@/lib/guidanceEditorial';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/hooks/useGuidanceRegister',()=>({useGuidanceRegister:()=>null}));
afterEach(()=>{cleanup();post.mockReset();});
it('uses only the clinic ID for ranking; selecting a packet or asking an unsupported question cannot release a clinical answer',async()=>{
  post.mockImplementation(async(path:string)=>({data:path.endsWith('practices')?[{id:'p',name:'Synthetic clinic'}]:
    {canStart:false,items:[{topic:'breast-screening',prioritized:true},{topic:'sleep',prioritized:false}]}}));
  render(<AskCanadianGuidance standalone={false} visit/>);expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Ask this visit: Ontario guidance'));await screen.findByText('Breast screening');
  fireEvent.click(screen.getByText('Breast screening'));const question=editorialPacket('breast-screening')!.questions[0];
  fireEvent.click(screen.getByText(question));expect((screen.getByLabelText('Your general question') as HTMLInputElement).value).toBe(question);
  fireEvent.click(screen.getByText('Look up question'));await screen.findByText(/No approved source answers this exact question/);
  fireEvent.change(screen.getByLabelText('Your general question'),{target:{value:'breast screening in our clinic'}});
  expect(await screen.findByText(/Related clinic questions/)).toBeTruthy();expect(screen.queryByText('Exact supporting passage')).toBeNull();
  fireEvent.change(screen.getByLabelText('Your general question'),{target:{value:'Synthetic unrelated private wording'}});
  fireEvent.click(screen.getByText('Look up question'));await screen.findByText(/No approved source answers this exact question/);
  await waitFor(()=>expect(post.mock.calls.map(([,body])=>body)).toEqual([{}, {practiceId:'p'}]));
  expect(screen.queryByText('Exact supporting passage')).toBeNull();
});
