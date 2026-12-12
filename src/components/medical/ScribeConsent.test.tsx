// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
const api=vi.hoisted(()=>({boundary:vi.fn(),record:vi.fn()}));
vi.mock('@/lib/api/client',()=>({fetchAiBoundary:api.boundary,recordPatientAiConsent:api.record}));
import { ScribeConsent } from './ScribeConsent';
const boundary={consentKind:'cross-border',consentNoticeVersion:'v1',consentNotice:'Synthetic current notice',residesInCanada:false};
beforeEach(()=>{api.boundary.mockReset().mockResolvedValue({data:boundary,error:null});api.record.mockReset().mockResolvedValue({data:{id:'event'},error:null});});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();});
function Harness(){
  const [consented,setConsented]=useState(false);
  return <><ScribeConsent patientId="patient-a" consented={consented} onConsented={setConsented}/><button disabled={!consented}>Generate test note</button></>;
}
async function checkbox(){const box=screen.getByRole('checkbox');await waitFor(()=>expect((box as HTMLInputElement).disabled).toBe(false));return box;}

it('shows the server routing instructions when a US provider is unavailable', async()=>{
  const issue='US practice chat is blocked (unset). Review US_PHI_CHAT_PROVIDER and US_PHI_ALLOWED_PROVIDERS.';
  api.boundary.mockResolvedValue({data:{...boundary,consentKind:'us-practice',routingIssues:[issue]},error:null});
  render(<Harness/>);
  expect(await screen.findByText(issue)).toBeTruthy();
});
it('keeps processing blocked until consent is acknowledged, and deduplicates clicks',async()=>{
  let resolve!:(value:unknown)=>void;api.record.mockImplementation(()=>new Promise(done=>{resolve=done;}));
  render(<Harness/>);const box=await checkbox();fireEvent.click(box);
  expect(screen.getByText('Saving consent…')).toBeTruthy();
  expect((screen.getByRole('button',{name:'Generate test note'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(box);expect(api.record).toHaveBeenCalledTimes(1);
  await act(async()=>resolve({data:{id:'event'},error:null}));
  expect(screen.getByText('Consent saved for this patient.')).toBeTruthy();
  expect((screen.getByRole('button',{name:'Generate test note'}) as HTMLButtonElement).disabled).toBe(false);
});

it('preserves the block after an interrupted save until explicitly reconfirmed',async()=>{
  api.record.mockResolvedValueOnce({data:null,error:{message:'Network unavailable'}});
  render(<Harness/>);fireEvent.click(await checkbox());
  expect((await screen.findByRole('alert')).textContent).toContain('Consent save not confirmed');
  expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
  expect((screen.getByRole('button',{name:'Generate test note'}) as HTMLButtonElement).disabled).toBe(true);
  expect(api.record).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'Confirm consent and retry'}));
  await screen.findByText('Consent saved for this patient.');
  expect(api.record.mock.calls).toEqual([['patient-a','granted',boundary],['patient-a','granted',boundary]]);
});

it('can reload an unavailable notice but does not grant consent on retry',async()=>{
  api.boundary.mockRejectedValueOnce(new Error('Synthetic outage'));
  render(<Harness/>);await screen.findByRole('alert');
  expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Retry processing notice'}));
  await checkbox();expect(api.record).not.toHaveBeenCalled();
  expect((screen.getByRole('button',{name:'Generate test note'}) as HTMLButtonElement).disabled).toBe(true);
});

it('requires a new notice and explicit confirmation after a notice-version conflict',async()=>{
  api.record.mockResolvedValueOnce({data:null,error:{status:409,message:'Notice changed'}});
  render(<Harness/>);fireEvent.click(await checkbox());
  await screen.findByText('The processing notice changed. Reload it and confirm consent again.');
  expect(screen.queryByRole('button',{name:'Confirm consent and retry'})).toBeNull();
  const next={...boundary,consentNoticeVersion:'v2',consentNotice:'Synthetic updated notice'};
  api.boundary.mockResolvedValueOnce({data:next,error:null});
  fireEvent.click(screen.getByRole('button',{name:'Retry processing notice'}));
  await checkbox();expect(api.record).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('checkbox'));await screen.findByText('Consent saved for this patient.');
  expect(api.record).toHaveBeenLastCalledWith('patient-a','granted',next);
});

it('ignores an old patient save response after switching charts',async()=>{
  let resolve!:(value:unknown)=>void;api.record.mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
  const callback=vi.fn();const view=render(<ScribeConsent patientId="patient-a" consented={false} onConsented={callback}/>);
  fireEvent.click(await checkbox());
  view.rerender(<ScribeConsent patientId="patient-b" consented={false} onConsented={callback}/>);
  await checkbox();await act(async()=>resolve({data:{id:'old-event'},error:null}));
  expect(callback).not.toHaveBeenCalledWith(true,expect.anything());
  expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
  fireEvent.click(screen.getByRole('checkbox'));await screen.findByText('Consent saved for this patient.');
  expect(api.record).toHaveBeenLastCalledWith('patient-b','granted',boundary);
});

it('handles an unexpected rejected save without logging payloads or leaving a pending state',async()=>{
  api.record.mockRejectedValueOnce(new Error('Do not echo sensitive provider details'));
  render(<Harness/>);fireEvent.click(await checkbox());await screen.findByRole('alert');
  expect(screen.queryByText('Saving consent…')).toBeNull();
  expect(screen.queryByText(/sensitive provider details/)).toBeNull();
});

// The boundary cache is the client's, not the component's. These tests use the
// real fetchAiBoundary (via importActual) and stub the network, because the
// defect being pinned is the read itself: several mounts, one request, and a
// 429 that recovers instead of leaving the consent gate closed.
const boundaryResponse=()=>new Response(JSON.stringify({...boundary,gatewayHost:'ai.example.invalid',acknowledged:true,defaultGateway:false,clinicalFunctionsEnabled:false}),{status:200,headers:{'Content-Type':'application/json'}});
const rateLimitedBoundary=(seconds:number)=>new Response(JSON.stringify({error:'Too many requests.',code:'rate_limited',retryAfterSeconds:seconds}),{status:429,headers:{'Content-Type':'application/json','Retry-After':String(seconds)}});
function stubBoundaryFetch(responses:Array<()=>Response>){
  const calls:string[]=[];let next=0;
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
    calls.push(String(input).replace(/^https?:\/\/[^/]+/,''));
    const response=responses[Math.min(next,responses.length-1)]!;next+=1;
    return response();
  }));
  return calls;
}
async function useRealBoundaryClient(){
  const actual=await vi.importActual<typeof import('@/lib/api/client')>('@/lib/api/client');
  actual.resetAiBoundaryCache();
  api.boundary.mockImplementation(actual.fetchAiBoundary);
}

it('issues one boundary request for two mounts in the same session',async()=>{
  const calls=stubBoundaryFetch([boundaryResponse]);
  await useRealBoundaryClient();
  const first=render(<Harness/>);await checkbox();first.unmount();
  render(<Harness/>);await checkbox();
  // Each mount asks, as it must; the client collapses the two asks into one
  // request, which is the property that exhausted the old 30/minute budget.
  expect(api.boundary).toHaveBeenCalledTimes(2);
  expect(calls).toEqual(['/ai/boundary']);
});

it('enables the checkbox when a rate-limited boundary read succeeds on its retry',async()=>{
  vi.useFakeTimers();
  const calls=stubBoundaryFetch([()=>rateLimitedBoundary(1),boundaryResponse]);
  await useRealBoundaryClient();
  render(<Harness/>);
  await act(async()=>{await vi.runAllTimersAsync();});
  expect(calls).toHaveLength(2);
  expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false);
  expect(screen.queryByText(/could not be verified/)).toBeNull();
});

it('keeps the checkbox disabled and says so when the boundary is refused twice',async()=>{
  vi.useFakeTimers();
  const calls=stubBoundaryFetch([()=>rateLimitedBoundary(1)]);
  await useRealBoundaryClient();
  render(<Harness/>);
  await act(async()=>{await vi.runAllTimersAsync();});
  expect(calls).toHaveLength(2);
  expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toContain('could not be verified');
  expect(api.record).not.toHaveBeenCalled();
});

it('binds the recording acknowledgement to the visit before enabling capture', async () => {
  const granted = vi.fn();
  render(<ScribeConsent patientId="p" recordingVisitId="visit-a" consented={false} onConsented={granted}/>);
  expect(screen.getByText('I confirm the patient consented to recording this visit.')).toBeTruthy();
  fireEvent.click(await checkbox());
  await waitFor(()=>expect(granted).toHaveBeenCalledWith(true,'cross-border'));
  expect(api.record).toHaveBeenCalledWith('p','granted',boundary,'visit-a');
});
