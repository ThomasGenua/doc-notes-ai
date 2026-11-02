// @vitest-environment jsdom
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PdfDraft, PdfTemplate } from '@/lib/pdfForms';
import { unsavedWork } from '@/lib/unsavedWork';
const mocks=vi.hoisted(()=>({post:vi.fn(),export:vi.fn(),download:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:mocks.post}));
vi.mock('@/lib/pdfFile',()=>({downloadBase64:mocks.download}));
vi.mock('@/lib/pilotMetrics',()=>({emitPilotMetric:vi.fn()}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:{id:'synthetic-clinician'}})}));
vi.mock('./ConnectedSourcePicker',()=>({ConnectedSourcePicker:()=>null}));
vi.mock('./FormRenewalComparison',()=>({FormRenewalComparison:()=>null}));
vi.mock('./PdfPagePreview',()=>({PdfPagePreview:({onReady}:{onReady:(value:boolean)=>void})=>{
  useEffect(()=>{onReady(true);return()=>onReady(false);},[onReady]);return <p>Synthetic rendered preview</p>;
}}));
import { PdfFormEditor } from './PdfFormEditor';
const template={id:'template-a',name:'Synthetic form',fields:[{name:'reason',label:'Reason',answerKind:'judgment',type:'text',required:true}]} as PdfTemplate;
const initial={id:'draft-a',patient_id:'patient-a',template_id:'template-a',answers:{reason:'Synthetic answer'},reviewed:['reason'],version:1,state:'draft'} as PdfDraft;
const copy={pdfBase64:'synthetic-reviewed-copy',fileName:'reviewed-original-form.pdf'};
beforeEach(()=>{
  mocks.download.mockReset();mocks.export.mockReset().mockResolvedValue({data:copy,error:null});
  mocks.post.mockReset().mockImplementation(async(path:string,body:Record<string,unknown>)=>{
    if(path.endsWith('/export'))return mocks.export(body);
    if(path.endsWith('/preview'))return {data:{pdfBase64:'synthetic-preview',fileName:'preview.pdf'},error:null};
    if(path.endsWith('/save-draft'))return {data:{item:{...initial,...body,version:Number(body.version)+1}},error:null};
    if(path.endsWith('/open-draft'))return {data:{item:initial,versions:[],historyBefore:null},error:null};
    throw new Error(`Unexpected test request: ${path}`);
  });
});
afterEach(()=>{unsavedWork.abandon();cleanup();vi.useRealTimers();});
function editor(){return render(<PdfFormEditor patientId="patient-a" template={template} initial={initial} onDirty={()=>{}} onClose={()=>{}}/>);}
async function approve(){
  fireEvent.click(screen.getByRole('button',{name:'Preview layout in this app'}));
  await screen.findByText('Synthetic rendered preview');
  const approval=screen.getByRole('checkbox',{name:/I reviewed every field/});
  await waitFor(()=>expect((approval as HTMLInputElement).disabled).toBe(false));fireEvent.click(approval);
  return screen.getByRole('button',{name:'Export reviewed original-layout PDF'});
}

it('shows preparation, prevents duplicate export clicks and downloads the same archived bytes without another request',async()=>{
  let resolve!:(value:unknown)=>void;mocks.export.mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
  editor();const button=await approve();fireEvent.click(button);fireEvent.click(button);
  expect(screen.getByText('Preparing reviewed PDF…')).toBeTruthy();expect(mocks.export).toHaveBeenCalledTimes(1);
  await act(async()=>resolve({data:copy,error:null}));
  expect(mocks.download).toHaveBeenCalledWith(copy.fileName,copy.pdfBase64);
  fireEvent.click(screen.getByRole('button',{name:'Download the same archived PDF again'}));
  expect(mocks.download).toHaveBeenCalledTimes(2);expect(mocks.export).toHaveBeenCalledTimes(1);
});

it('honors Retry-After without automatic resubmission and explicitly retries the same reviewed copy',async()=>{
  vi.useFakeTimers({toFake:['Date','setInterval','clearInterval']});
  mocks.export.mockResolvedValueOnce({data:null,error:{status:429,message:'Rate limited',retryAfterSeconds:2}});
  editor();fireEvent.click(await approve());
  const retry=await screen.findByRole('button',{name:'Retry PDF export'});
  expect((retry as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('Please wait 2 seconds before retrying.')).toBeTruthy();
  expect((screen.getByLabelText('Answer') as HTMLTextAreaElement).value).toBe('Synthetic answer');
  expect((screen.getByRole('checkbox',{name:/I reviewed every field/}) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'View saved versions'}));
  await waitFor(()=>expect(mocks.post).toHaveBeenCalledWith('/clinical/connected/pdf/open-draft',expect.anything()));
  expect((retry as HTMLButtonElement).disabled).toBe(true);
  await act(async()=>vi.advanceTimersByTime(2000));
  expect((retry as HTMLButtonElement).disabled).toBe(false);expect(mocks.export).toHaveBeenCalledTimes(1);
  fireEvent.click(retry);await waitFor(()=>expect(mocks.download).toHaveBeenCalledTimes(1));
  expect(mocks.export.mock.calls[1]![0]).toEqual(mocks.export.mock.calls[0]![0]);
});

it('keeps the export identity after an unconfirmed transport response',async()=>{
  mocks.export.mockRejectedValueOnce(new Error('Synthetic connection loss'));
  editor();fireEvent.click(await approve());
  fireEvent.click(await screen.findByRole('button',{name:'Retry PDF export'}));
  await waitFor(()=>expect(mocks.download).toHaveBeenCalledTimes(1));
  expect(mocks.export.mock.calls[1]![0]).toEqual(mocks.export.mock.calls[0]![0]);
});

it('retains the archived copy when the browser cannot start a download',async()=>{
  mocks.download.mockImplementationOnce(()=>{throw new Error('Synthetic browser block');});
  editor();fireEvent.click(await approve());
  await screen.findByText('Reviewed PDF archived. The browser download could not be started. Download the same archived PDF again.');
  fireEvent.click(screen.getByRole('button',{name:'Download the same archived PDF again'}));
  expect(mocks.export).toHaveBeenCalledTimes(1);expect(mocks.download).toHaveBeenCalledTimes(2);
});

it('requires fresh preview and approval and a new copy identity after changing answers',async()=>{
  mocks.export.mockResolvedValueOnce({data:null,error:{message:'Synthetic outage'}});
  editor();fireEvent.click(await approve());await screen.findByRole('button',{name:'Retry PDF export'});
  fireEvent.change(screen.getByLabelText('Answer'),{target:{value:'Revised synthetic answer'}});
  expect((screen.getByRole('button',{name:'Export reviewed original-layout PDF'}) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('checkbox',{name:/I reviewed every field/}) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed this answer/}));
  fireEvent.click(await approve());await waitFor(()=>expect(mocks.download).toHaveBeenCalledTimes(1));
  expect(mocks.export.mock.calls[1]![0].id).not.toBe(mocks.export.mock.calls[0]![0].id);
});

it('does not download an old chart response after the editor unmounts',async()=>{
  let resolve!:(value:unknown)=>void;mocks.export.mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
  const view=editor();fireEvent.click(await approve());view.unmount();
  await act(async()=>resolve({data:copy,error:null}));expect(mocks.download).not.toHaveBeenCalled();
});
