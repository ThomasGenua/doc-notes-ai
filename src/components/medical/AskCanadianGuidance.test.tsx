// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { AskCanadianGuidance } from './AskCanadianGuidance';
import { ResearchWorkbench } from './ResearchWorkbench';
import * as guidance from '@/lib/canadianGuidance';
import { guidanceTopics, type GuidanceTopic } from '@/lib/canadianGuidanceCatalog';
import { ontarioPathways } from '@/lib/ontarioBedside';
import { clinicTodayDate } from '@/lib/followUpDates';
vi.mock('@/hooks/useUnsavedWork', () => ({useUnsavedWork: vi.fn()}));
beforeEach(()=>{vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('offline fixture')));});

const adult = guidanceTopics[0];
const field = () => screen.getByRole('textbox', {name: 'Your general question'});
function ask(text: string) {
  fireEvent.change(field(), {target: {value: text}});
  fireEvent.click(screen.getByRole('button', {name: 'Look up question'}));
}
function openPanel(standalone = false) {
  const view = render(<AskCanadianGuidance standalone={standalone}/>);
  fireEvent.click(screen.getByText('Ask Canadian Guidance'));
  return view;
}

it('filters the in-visit shelf locally and opens the exact Ontario source in one selection',async()=>{
  const network=vi.fn().mockRejectedValue(new Error('offline fixture'));vi.stubGlobal('fetch',network);
  const path=ontarioPathways.find(p=>p.question.includes('family history'))!;
  render(<AskCanadianGuidance standalone={false} visit/>);fireEvent.click(screen.getByText('Ask this visit: Ontario guidance'));
  const shelf=await screen.findByRole('searchbox',{name:'Find a bedside question'});
  fireEvent.change(shelf,{target:{value:'Synthetic private wording'}});
  expect(screen.getByText(/No matching listed question/)).toBeTruthy();
  fireEvent.change(shelf,{target:{value:'Ontario colorectal family'}});
  fireEvent.click(screen.getByRole('button',{name:path.question}));
  expect((await screen.findByRole('link',{name:path.label})).getAttribute('href')).toBe(path.url);
  expect(screen.getByText('Official Ontario pathway · source link only')).toBeTruthy();
  expect(screen.queryByText('Show this to my patient')).toBeNull();
  expect(JSON.stringify(network.mock.calls)).not.toMatch(/Synthetic private wording|Ontario colorectal family/);
  for(const [url,options] of network.mock.calls){
    if(String(url).endsWith('/guidance-demand/practices'))expect(JSON.parse(options.body)).toEqual({});
    else {expect(String(url)).toMatch(/\/public\/guidance-register$/);expect(options.body).toBeUndefined();}
  }
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

// A lookup return value alone must never unlock a clinical answer. Exercise
// the real register parser, lease and content digest even in display fixtures.
async function publishTestRelease(topic:GuidanceTopic,reviewedOn=clinicTodayDate(),expiresOn='2099-01-01'){
  vi.stubGlobal('crypto',webcrypto);
  const release={topicId:topic.id,sha256:await guidance.guidanceDigest(topic),reviewRecord:'release-1',reviewedOn,expiresOn};
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({schema:1,revision:'1',issuedAt:new Date().toISOString(),releases:[release]})})));
}

it('withholds an unsigned answer inside Note Review, even with the development flag', async () => {
  vi.stubEnv('VITE_CANADIAN_GUIDANCE_REVIEW_PREVIEW', '1');
  render(<ResearchWorkbench region="CA" province="ON" scope="synthetic-patient:synthetic-note"/>);
  fireEvent.click(screen.getByText('Research question and appraisal'));
  fireEvent.click(screen.getByText('Ask Canadian Guidance'));
  expect(screen.queryByLabelText(/Preview unvalidated/)).toBeNull();
  expect((field() as HTMLInputElement).value).toBe('');
  fireEvent.click(screen.getByRole('button', {name: adult.question}));
  expect(screen.queryByText(/No current clinical sign-off/)).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Look up question'}));
  await screen.findByText(/No current clinical sign-off/);
  const link = screen.getByRole('link', {name: adult.findings[0].title});
  expect(link.getAttribute('href')).toBe(adult.findings[0].url);
  expect(link.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(screen.queryByText(adult.findings[0].passage)).toBeNull();
  expect(screen.getByText('2020-10-15')).toBeTruthy();
  expect(screen.getByText('Source update: Not stated in this snapshot')).toBeTruthy();
});

it('keeps question text out of requests and storage, and clears the result on an edit or note change', async () => {
  const network = vi.fn(), write = vi.spyOn(Storage.prototype, 'setItem');
  vi.stubGlobal('fetch', network);
  const view = render(<ResearchWorkbench region="CA" province="ON" scope="synthetic-a:note-a"/>);
  fireEvent.click(screen.getByText('Research question and appraisal'));
  fireEvent.click(screen.getByText('Ask Canadian Guidance'));
  ask('A synthetic question outside this collection?');
  await screen.findByText(/No approved source answers/);
  expect(screen.queryByRole('link', {name: adult.findings[0].title})).toBeNull();
  fireEvent.change(field(), {target: {value: adult.question}});
  expect(screen.queryByText(/No approved source answers/)).toBeNull();
  view.rerender(<ResearchWorkbench region="CA" province="ON" scope="synthetic-b:note-b"/>);
  fireEvent.click(screen.getByText('Research question and appraisal'));
  fireEvent.click(screen.getByText('Ask Canadian Guidance'));
  expect((field() as HTMLInputElement).value).toBe('');
  for(const [url,options] of network.mock.calls) {
    expect(String(url)).toMatch(/\/public\/guidance-register$/);
    expect(options).toMatchObject({method:'GET',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'});
    expect(options.body).toBeUndefined();expect(options.headers).toBeUndefined();
  }
  expect(write).not.toHaveBeenCalled();
});

it('previews only after explicit opt-in in the standalone development workspace', async () => {
  vi.stubEnv('VITE_CANADIAN_GUIDANCE_REVIEW_PREVIEW', '1');
  openPanel(true);
  const toggle = screen.getByLabelText(/Preview unvalidated/);
  fireEvent.click(toggle);
  ask(adult.question);
  await screen.findByText(/Reviewer preview only/);
  expect(screen.getByText(adult.findings[0].passage).tagName).toBe('BLOCKQUOTE');
  expect(screen.getByText(adult.findings[0].summary)).toBeTruthy();
  expect(screen.getByRole('link', {name: 'CC BY 4.0'}).getAttribute('href')).toBe(guidance.GUIDANCE_LICENCE_URL);
  expect(screen.getByText(/Only one source is included/)).toBeTruthy();
  fireEvent.click(toggle);
  expect(screen.queryByText(adult.findings[0].passage)).toBeNull();
  vi.stubEnv('DEV', false);
  cleanup(); openPanel(true);
  expect(screen.queryByLabelText(/Preview unvalidated/)).toBeNull();
});

it('shows each supporting passage and explicitly recorded differences without blending them', async () => {
  const fixture: GuidanceTopic = {...adult, question: 'Compare two sample editions?',
    differences: {note: 'Edition B uses a different label.', sourceUrls: ['https://doi.org/10.9999/A', 'https://doi.org/10.9999/B']},
    findings: ['A','B'].map(label => ({...adult.findings[0], url: 'https://doi.org/10.9999/' + label,
      summary: 'Summary ' + label, passage: 'Sample excerpt ' + label, title: 'Test edition ' + label}))};
  await publishTestRelease(fixture);
  const lookup=guidance.lookupGuidance;
  vi.spyOn(guidance,'lookupGuidance').mockImplementation((q,day,options)=>lookup(q,day,{...options,topics:[fixture]}));
  openPanel(); ask(fixture.question);
  await screen.findByText(fixture.differences.note);
  for (const f of fixture.findings) {
    expect(screen.getByText(f.passage).getAttribute('cite')).toBe(f.url);
    expect(screen.getByRole('link', {name: f.title}).getAttribute('href')).toBe(f.url);
  }
  expect(screen.queryByText(/Only one source/)).toBeNull();
  expect(screen.getByText(/Ontario clinical review:/)).toBeTruthy();
});

it('does not reveal a late answer after the question changes', async () => {
  let settle!: (result: guidance.GuidanceResult) => void;
  vi.spyOn(guidance, 'lookupGuidance').mockImplementation(() => new Promise(resolve => {settle = resolve;}));
  openPanel(); ask(adult.question);
  fireEvent.change(field(), {target: {value: 'A different question?'}});
  await act(async () => settle({kind: 'withheld', references: [adult.findings[0]]}));
  expect(screen.queryByText(/No current clinical sign-off/)).toBeNull();
  expect(screen.queryByRole('link', {name: adult.findings[0].title})).toBeNull();
});

it('clears an answer when the clinic day rolls over in a suspended tab', async () => {
  vi.useFakeTimers({toFake: ['Date']});
  vi.setSystemTime(new Date('2026-11-19T04:59:58Z')); // Still Nov 18 in Toronto.
  await publishTestRelease(adult,'2026-11-18','2026-11-19');
  openPanel(); ask(adult.question);
  await screen.findByText(/Ontario clinical review:/);
  vi.setSystemTime(new Date('2026-11-19T05:00:01Z'));
  fireEvent.focus(window);
  expect(screen.queryByText(/Ontario clinical review:/)).toBeNull();
  expect(screen.queryByText(adult.findings[0].passage)).toBeNull();
});

it('shows an unavailable state, not a stale answer, on an unexpected lookup failure', async () => {
  vi.spyOn(guidance, 'lookupGuidance').mockRejectedValue(new Error('Synthetic failure'));
  openPanel(); ask(adult.question);
  await screen.findByText('The source check failed. No answer is shown.');
  expect(screen.queryByText(adult.findings[0].summary)).toBeNull();
});

it('rechecks the whole register and removes a withdrawn answer from an open tab; an older revision cannot restore it',async()=>{
  vi.stubGlobal('crypto',webcrypto);
  const release={topicId:adult.id,sha256:await guidance.guidanceDigest(adult),reviewRecord:'release-1',reviewedOn:'2025-01-01',expiresOn:'2099-01-01'};
  let revision='1', releases=[release];
  const network=vi.fn(async()=>({ok:true,json:async()=>({schema:1,revision,issuedAt:new Date().toISOString(),releases})}));
  vi.stubGlobal('fetch',network);openPanel();ask(adult.question);
  await screen.findByText(/Ontario clinical review:/);
  revision='2';releases=[];fireEvent.focus(window);
  await screen.findByText(/No current clinical sign-off/);
  expect(screen.queryByText(adult.findings[0].passage)).toBeNull();
  revision='1';releases=[release];const count=network.mock.calls.length;fireEvent.focus(window);
  await waitFor(()=>expect(network.mock.calls.length).toBeGreaterThan(count));
  expect(screen.queryByText(adult.findings[0].passage)).toBeNull();
  expect(screen.getByRole('link',{name:adult.findings[0].title})).toBeTruthy();
});
