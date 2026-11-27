// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {webcrypto} from 'node:crypto';
import {AskCanadianGuidance} from './AskCanadianGuidance';
import {bedsideCandidates} from '@/lib/ontarioBedside';
import {guidanceDigest} from '@/lib/canadianGuidance';
import {clinicTodayDate} from '@/lib/followUpDates';
const topic=bedsideCandidates.find(t=>t.patientCard)!;
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.unstubAllEnvs();});
function open(){render(<AskCanadianGuidance standalone/>);fireEvent.click(screen.getByText('Ask Canadian Guidance'));
  fireEvent.click(screen.getByRole('button',{name:topic.question}));}
it('withholds patient mode without approval, including in editorial preview',async()=>{
  vi.stubEnv('VITE_CANADIAN_GUIDANCE_REVIEW_PREVIEW','1');vi.stubGlobal('fetch',vi.fn().mockRejectedValue(Error('offline')));
  open();fireEvent.click(screen.getByLabelText(/Preview unvalidated/));fireEvent.click(screen.getByText('Look up question'));
  await screen.findByText(/Reviewer preview only/);expect(screen.queryByText('Show this to my patient')).toBeNull();
});
it('shows only the approved decision card, then covers the chart if approval is withdrawn',async()=>{
  vi.stubGlobal('crypto',webcrypto);
  const r={topicId:topic.id,reviewRecord:'release-1',sha256:await guidanceDigest(topic),reviewedOn:clinicTodayDate(),expiresOn:'2099-01-01'};
  let released=true;vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({schema:1,revision:released?'1':'2',
    issuedAt:new Date().toISOString(),releases:released?[r]:[]})})));
  open();fireEvent.click(screen.getByText('Look up question'));fireEvent.click(await screen.findByText('Show this to my patient'));
  const dialog=within(screen.getByRole('dialog'));expect(dialog.getByText(topic.patientCard!.ask)).toBeTruthy();
  expect(dialog.getByRole('link',{name:topic.findings[0].title}).getAttribute('href')).toBe(topic.findings[0].url);
  expect(dialog.queryByRole('textbox')).toBeNull();released=false;fireEvent.focus(window);
  await waitFor(()=>expect(dialog.queryByText(topic.patientCard!.ask)).toBeNull());expect(dialog.getByText(/no longer available/)).toBeTruthy();
  fireEvent.click(dialog.getByText('Return to clinician view'));expect(screen.queryByRole('dialog')).toBeNull();
});
