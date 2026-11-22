// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {OntarioDrugCoverage} from './OntarioDrugCoverage';
const {post}=vi.hoisted(()=>({post:vi.fn()}));vi.mock('@/lib/api/client',()=>({apiPost:post}));
afterEach(()=>{cleanup();post.mockReset();});
it('requires deliberate selection and confirmation of the intended strength, and invalidates the worksheet when the drug changes',async()=>{
  post.mockResolvedValueOnce({data:{items:[{din:'00123456',name:'Sample',strength:'5 mg',form:'Tab'},{din:'00123457',name:'Sample',strength:'10 mg',form:'Tab'}]}})
    .mockResolvedValueOnce({data:{din:'00123457',name:'Sample',status:'listed',effective:'2026-11-01'}});
  render(<OntarioDrugCoverage/>);fireEvent.click(screen.getByText('Ontario drug coverage (ODB)'));
  fireEvent.change(screen.getByLabelText('Drug name only (no patient details)'),{target:{value:'Sample'}});expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Search Ontario names'));fireEvent.click(await screen.findByLabelText(/10 mg/));
  expect(post.mock.calls).toEqual([['/clinical/health-canada-drugs/ontario-products',{query:'Sample',source:'ontario'}]]);
  fireEvent.click(screen.getByText('Confirm exact product and check listing'));await screen.findByText('Prepare coverage paperwork');
  expect(post.mock.calls[1][1]).toEqual({din:'00123457'});
  fireEvent.change(screen.getByLabelText('Product identifier (DIN, PIN or NPN)'),{target:{value:'00999999'}});
  expect(screen.queryByText('Prepare coverage paperwork')).toBeNull();expect(screen.queryByRole('radio')).toBeNull();
});
