// @vitest-environment jsdom
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ClinicTemplateLibrary } from './ClinicTemplateLibrary';
const {post} = vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
it('previews the approved headings and adopts the selected clinic version',async()=>{
  post.mockResolvedValueOnce({data:{items:[]}}).mockResolvedValueOnce({data:{items:[{
    id:'fixture',name:'Follow up',version:3,source:'playbook',author:'Clinic editor',
    content:{noteSections:['Symptoms','Plan'],clinicApprovalReference:'review-7',reviewBy:'2027-01-01'},
  }]}}).mockResolvedValueOnce({data:{adopted:true}});
  const onAdopted=vi.fn();
  render(<ClinicTemplateLibrary physicianId="test" onAdopted={onAdopted}/>);
  fireEvent.click(screen.getByRole('button',{name:'Browse clinic-approved note templates'}));
  fireEvent.click(await screen.findByText('Follow up · v3'));
  expect(screen.getByText(/Symptoms: Cough since Monday/).textContent).toContain('Plan: Follow-up phone call planned.');
  fireEvent.click(screen.getByRole('button',{name:'Add to my templates'}));
  await screen.findByRole('status');
  expect(onAdopted).toHaveBeenCalledOnce();
  expect(post.mock.calls.at(-1)).toEqual(['/clinical/connected/practice-config/adopt-note-template',{id:'fixture',version:3,source:'playbook'}]);
});
