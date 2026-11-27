// @vitest-environment jsdom
import {useRef} from 'react';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {RefillReview} from './RefillReview';
import {ResultCallback} from './ResultCallback';
import {SelectionEvidence} from './SelectionEvidence';
import {VisitScanReview} from './VisitScanReview';
import {visitEvidenceTopics} from '@/lib/visitEvidenceTopic';
import {OpenChartNoteContext} from '@/lib/openChartNoteContext';

const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/hooks/useGuidanceRegister',()=>({useGuidanceRegister:()=>null}));
vi.mock('@/hooks/useVoiceDictation',()=>({useVoiceDictation:()=>({recordingState:'ready',isTranscribing:false,transcript:'',error:null})}));
vi.mock('./PdfPagePreview',async()=>{
  const {useEffect,useRef}=await import('react');
  return {PdfPagePreview:({page,onPageCount,onReady}:{page:number;onPageCount:(n:number)=>void;onReady:(v:boolean)=>void})=>{
    const rendered=useRef({onPageCount,onReady});rendered.current={onPageCount,onReady};
    useEffect(()=>{rendered.current.onPageCount(2);rendered.current.onReady(true);},[page]);
    return <span>Original PDF page {page}</span>;
  }};
});

const patient={id:'p',first_name:'Synthetic',last_name:'Review',date_of_birth:'1980-01-01'};
const refill={patient,stamp:'source-v1',version:0,closed:false,form:null,limited:false,
  request:{label:'Pharmacy request',content:'Pharmacy asks for different directions.',date:'2026-04-02'},
  medications:[{id:'rx',medication_name:'Chart medication',dosage:'5 units',frequency:'daily',status:'active'}],
  chart:{allergies:[],current_medications:[]},labs:[{id:'lab',test_name:'Fixture result',value:'12',unit:'units',date:'2026-03-02'}],visits:[]};
const prepared={patient,title:'Synthetic reviewed lab',reviewed:true,resultCurrent:true,sourceHash:'result-v1',patientIdentityHash:'chart-v1',work:null,history:[]};
const ok=(data:unknown)=>({data,error:null});
const paths=()=>post.mock.calls.map(([path])=>path);
const button=(name:string|RegExp)=>screen.getByRole('button',{name});
const input=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
beforeEach(()=>{post.mockReset();});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

describe('everyday clinician actions',()=>{
  it('compares the original refill with chart and monitoring; editing invalidates confirmation',async()=>{
    post.mockResolvedValueOnce(ok(refill)).mockResolvedValueOnce(ok({version:1}));
    render(<RefillReview patientId="p" sourceId="s" kind="document"/>);
    fireEvent.click(button(/use this document as a refill request/i));
    await screen.findByText(refill.request.content);
    expect(screen.getByText(/Chart medication · 5 units/)).toBeTruthy();
    expect(screen.getByText(/2026-03-02 · Fixture result: 12/)).toBeTruthy();
    const attestation=screen.getByLabelText(/I checked the patient/);
    fireEvent.click(attestation);input('Discrepancies, reason and next action','Check reported directions.');
    expect((button('Save refill review') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(attestation);fireEvent.click(button('Save refill review'));
    await screen.findByText(/No prescription was issued or sent/);
    expect(post.mock.calls[1][1]).toMatchObject({patientId:'p',sourceId:'s',stamp:'source-v1',confirmed:true,form:{reason:'Check reported directions.'}});
    expect(paths().filter(p=>!p.includes('refill-review'))).toEqual([]);
  });
  it('does not render a late refill response from a different chart',async()=>{
    let resolve!:(v:unknown)=>void;post.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
    const v=render(<RefillReview patientId="p" sourceId="s" kind="portal"/>);fireEvent.click(button(/review this refill request/i));
    v.rerender(<RefillReview patientId="other" sourceId="other-request" kind="portal"/>);
    await act(async()=>{resolve(ok(refill));});
    expect(screen.queryByText(refill.request.content)).toBeNull();
  });
  it('records no-answer without a note, task or outgoing call',async()=>{
    post.mockImplementation(async(path:string)=>ok(path.endsWith('/callback')?{noteId:null,taskId:null}:prepared));
    render(<ResultCallback id="r" patientId="p"/>);fireEvent.click(button('Call about this result'));
    await screen.findByLabelText('Actual call outcome');input('Actual call outcome','attempted');input('Contact time','2026-03-02T11:00');
    expect(screen.queryByLabelText('Telephone note recap')).toBeNull();
    fireEvent.click(screen.getByLabelText(/I verified the patient, the actual/));fireEvent.click(button('Log attempt only'));
    await screen.findByText(/Attempt logged. No telephone note was created/);
    const writes=post.mock.calls.filter(([p])=>p.endsWith('/callback'));
    expect(writes).toHaveLength(1);expect(writes[0][1]).toMatchObject({disposition:'attempted',outcome:'No answer; patient not reached.',followUpOn:null,occurredAt:'2026-03-02T16:00:00.000Z'});
    expect(writes[0][1]).not.toHaveProperty('taskTitle');expect(paths().some(p=>p.endsWith('/start'))).toBe(false);
  });
  it('requires a reviewed recap and a due date for an optional task; the saved draft opens for signing',async()=>{
    let saved=false;const openNote=vi.fn();
    post.mockImplementation(async(path:string)=>{if(path.endsWith('/callback')){saved=true;return ok({noteId:'n',taskId:'t'});}
      return ok({...prepared,history:saved?[{id:'e',details:{action:'callback',outcome:'Discussed with patient.',occurredAt:'2026-03-02',noteId:'n'}}]:[]});});
    render(<OpenChartNoteContext.Provider value={openNote}><ResultCallback id="r" patientId="p"/></OpenChartNoteContext.Provider>);
    fireEvent.click(button('Call about this result'));await screen.findByLabelText('Actual call outcome');
    input('Actual call outcome','reached');input('Contact time','2026-03-02T11:00');input('Telephone note recap','Discussed with patient.');
    input('Follow-up task for me (optional)','Return call');fireEvent.click(screen.getByLabelText(/I verified the patient, the actual/));
    expect((button('Save unsigned telephone note') as HTMLButtonElement).disabled).toBe(true);
    input('Follow-up due','2026-03-09');fireEvent.click(screen.getByLabelText(/I verified the patient, the actual/));fireEvent.click(button('Save unsigned telephone note'));
    await screen.findByText(/Telephone note saved as an unsigned draft/);fireEvent.click(button('Open telephone note'));expect(openNote).toHaveBeenCalledWith('n',true);
    expect(post.mock.calls.find(([p])=>p.endsWith('/callback'))?.[1]).toMatchObject({disposition:'reached',taskTitle:'Return call',followUpOn:'2026-03-09'});
  });
  it('fills only public topic wording, never the selected chart text, and does not submit it',async()=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    const privateSelection='Synthetic Person 416-555-0100: declining kidney function.';
    function Editor(){const ref=useRef<HTMLTextAreaElement>(null);return <><textarea aria-label="Note" ref={ref} defaultValue={privateSelection}/><SelectionEvidence editor={ref}/></>;}
    render(<Editor/>);const area=screen.getByLabelText('Note') as HTMLTextAreaElement;area.setSelectionRange(0,privateSelection.length);
    await import('./AskCanadianGuidance'); // load the real lazy chunk before measuring interaction, even on a cold worker
    fireEvent.click(button('Ask evidence about highlighted text'));
    await act(async()=>{await vi.dynamicImportSettled();});
    const question=await screen.findByLabelText('Your general question') as HTMLInputElement;
    expect(question.value).toMatch(/kidney/i);expect(question.value).not.toMatch(/Synthetic|416|declining/);
    expect(area.value).toBe(privateSelection);expect(post).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
    expect(visitEvidenceTopics('Synthetic Person 416-555-0100')).toEqual([]);
    expect(visitEvidenceTopics('kidney'.repeat(401))).toEqual([]);
  });
  it('keeps a photo local until confirmation and attaches only checked lines after rechecking the chart',async()=>{
    const attach=vi.fn(()=>true);post.mockImplementation(async(path:string)=>ok(path.endsWith('/prepare')?{patient,identityHash:'hash'}:
      path.endsWith('/extract')?{patientId:'p',pages:[{page:1,text:'Verified wording\nUnselected wording'}]}:{patientId:'p'}));
    render(<VisitScanReview patientId="p" candidate={null} disabled={false} onAttach={attach}/>);
    fireEvent.click(button('Review a scan or phone photo'));const choose=await screen.findByLabelText('Choose a scan or photo');
    const file=new File([Uint8Array.from([137,80,78,71,13,10,26,10,0,0])],'synthetic.png',{type:'image/png'});
    fireEvent.change(choose,{target:{files:[file]}});fireEvent.load(await screen.findByAltText('Original scan'));
    expect(paths()).toEqual(['/clinical/connected/visit-scan/prepare']);expect((button('Read scan on clinic server') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/I verified the patient and every page/));fireEvent.click(button('Read scan on clinic server'));
    const line=await screen.findByLabelText('Verified wording');expect((line as HTMLInputElement).checked).toBe(false);fireEvent.click(line);
    fireEvent.click(screen.getByLabelText(/I checked the selected wording/));fireEvent.click(button('Attach selected lines to this visit'));
    await waitFor(()=>expect(attach).toHaveBeenCalledTimes(1));expect(attach).toHaveBeenCalledWith({kind:'document',label:'Reviewed scan: synthetic.png · p. 1',excerpt:'Verified wording'});
    expect(paths().at(-1)).toBe('/clinical/connected/visit-scan/verify');
  });
  it('does not offer to send a multi-page PDF until all original pages have been viewed',async()=>{
    post.mockResolvedValue(ok({patient,identityHash:'hash'}));
    render(<VisitScanReview patientId="p" candidate={new File(['%PDF-1.7'], 'synthetic.pdf',{type:'application/pdf'})} disabled={false} onAttach={vi.fn()}/>);
    fireEvent.click(button('Review a scan or phone photo'));await screen.findByText('Original PDF page 1');
    const consent=screen.getByLabelText(/I verified the patient and every page/) as HTMLInputElement;expect(consent.disabled).toBe(true);
    input('Page','2');await screen.findByText('Original PDF page 2');expect(consent.disabled).toBe(false);
    expect(paths()).toEqual(['/clinical/connected/visit-scan/prepare']);
  });
});
