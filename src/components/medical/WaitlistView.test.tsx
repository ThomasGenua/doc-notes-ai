// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,within,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {WaitlistView} from './WaitlistView';
const mocks=vi.hoisted(()=>({auth:{user:{id:'synthetic'}},insert:vi.fn(),ok:vi.fn(),fail:vi.fn()}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>mocks.auth}));
vi.mock('sonner',()=>({toast:{success:mocks.ok,error:mocks.fail}}));
vi.mock('@/lib/api/client',()=>({api:{from:()=>({insert:mocks.insert,select:()=>({eq:()=>({order:async()=>({data:[],error:null})})})})}}));
afterEach(cleanup);
it('keeps failed waitlist input for retry and only announces a confirmed insertion',async()=>{
  mocks.insert.mockResolvedValueOnce({error:{message:'refused'}}).mockResolvedValueOnce({data:null,error:null});
  render(<WaitlistView patients={[]} onScheduleFromWaitlist={()=>{}}/>);
  fireEvent.click(screen.getAllByRole('button',{name:'Add to Waitlist'})[0]);
  const d=within(screen.getByRole('dialog')),field=d.getByPlaceholderText('Patient name') as HTMLInputElement;
  fireEvent.change(field,{target:{value:'Synthetic Name'}});fireEvent.click(d.getByRole('button',{name:'Add to Waitlist'}));
  await waitFor(()=>expect(mocks.fail).toHaveBeenCalled());expect(mocks.ok).not.toHaveBeenCalled();expect(field.value).toBe('Synthetic Name');
  fireEvent.click(d.getByRole('button',{name:'Add to Waitlist'}));await waitFor(()=>expect(mocks.ok).toHaveBeenCalledOnce());
});
