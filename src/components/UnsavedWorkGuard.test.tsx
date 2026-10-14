// @vitest-environment jsdom
import { afterEach,it,expect,vi } from 'vitest';
import { act,cleanup,fireEvent,render,screen,waitFor } from '@testing-library/react';
import { createMemoryRouter,RouterProvider,Outlet,Link } from 'react-router-dom';
import { UnsavedWorkGuard } from './UnsavedWorkGuard';
import { unsavedWork } from '@/lib/unsavedWork';
vi.mock('@/hooks/useUiTranslation',()=>({useUiTranslation:()=> (text:string)=>text}));
afterEach(()=>{cleanup();unsavedWork.abandon();});
function setup(){
  const router=createMemoryRouter([{element:<><UnsavedWorkGuard/><Outlet/></>,children:[
    {path:'/editor',element:<Link to="/next">Leave editor</Link>},
    {path:'/next',element:<p>Next screen</p>},
  ]}],{initialEntries:['/next','/editor'],initialIndex:1});
  render(<RouterProvider router={router}/>);return router;
}
it('keeps browser-back navigation blocked after a failed save and permits a confirmed retry',async()=>{
  let dirty=true,success=false;
  const save=vi.fn(async()=>{if(success)dirty=false;return success;});
  unsavedWork.register({dirty:()=>dirty,save,discard:async()=>{dirty=false;}});
  const router=setup();await act(async()=>{await router.navigate(-1);});
  await screen.findByRole('alertdialog');
  fireEvent.click(screen.getByRole('button',{name:'Save and leave'}));
  await screen.findByRole('alert');expect(router.state.location.pathname).toBe('/editor');expect(save).toHaveBeenCalledTimes(1);
  success=true;fireEvent.click(screen.getByRole('button',{name:'Save and leave'}));
  await screen.findByText('Next screen');expect(save).toHaveBeenCalledTimes(2);
});
it('Stay cancels a link without losing the editor and discard permits a later attempt',async()=>{
  let dirty=true;const discard=vi.fn(async()=>{dirty=false;});
  unsavedWork.register({dirty:()=>dirty,save:async()=>false,discard});const router=setup();
  fireEvent.click(screen.getByText('Leave editor'));await screen.findByRole('alertdialog');
  fireEvent.click(screen.getByRole('button',{name:'Stay'}));await waitFor(()=>expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(router.state.location.pathname).toBe('/editor');expect(dirty).toBe(true);
  fireEvent.click(screen.getByText('Leave editor'));await screen.findByRole('alertdialog');
  fireEvent.click(screen.getByRole('button',{name:'Discard unsaved changes'}));
  await screen.findByText('Next screen');expect(discard).toHaveBeenCalledOnce();
});
