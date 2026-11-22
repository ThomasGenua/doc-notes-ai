// @vitest-environment jsdom
import {useState} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {SpeakerCorrectionReview} from './SpeakerCorrectionReview';
import {correctedTurns,sameSpeakerFork,type SpeakerFork} from '@/lib/speakerCorrection';
afterEach(cleanup);
const original='Patient reported this.\nIndependently edited paragraph.', turns=[{speaker:'patient' as const,text:'I saw this.'}];
it('applies only the exact saved correction, allowing storage normalization but not stale edits',()=>{
  const saved:SpeakerFork={edited:'Reviewed wording',changes:[{speaker:'other',participant:'Caregiver',index:0}]};
  expect(sameSpeakerFork(saved,{changes:[{index:0,participant:'Caregiver ',speaker:'other'}],edited:'Reviewed wording'})).toBe(true);
  expect(sameSpeakerFork(saved,{...saved,edited:'One more edit'})).toBe(false);
  expect(sameSpeakerFork(saved,{...saved,changes:[{index:0,speaker:'patient'}]})).toBe(false);
  expect(sameSpeakerFork(null,saved)).toBe(false);
});
it('keeps unrelated text, never applies a generated suggestion, and resets review on any new edit',async()=>{
  const apply=vi.fn(),suggest=vi.fn(async()=> 'Alternate AI wording'),cancel=vi.fn();
  function Fixture(){const [fork,set]=useState<SpeakerFork>({changes:[]});return <SpeakerCorrectionReview original={original} turns={turns} fork={fork} onChange={set} disabled={false} onSuggest={suggest} onCancel={cancel} onApply={()=>apply(fork.edited,correctedTurns(turns,fork.changes))}/>;}
  render(<Fixture/>);fireEvent.change(screen.getByLabelText('Speaker for turn 1'),{target:{value:'other'}});
  fireEvent.click(screen.getByText('Generate a comparison only'));await screen.findByDisplayValue('Alternate AI wording');
  expect((screen.getByLabelText('Revised note for review') as HTMLTextAreaElement).value).toBe(original);
  const revised=original.replace('Patient','Daughter');fireEvent.change(screen.getByLabelText('Revised note for review'),{target:{value:revised}});
  expect((screen.getByLabelText('Original edited note (read only)') as HTMLTextAreaElement).value).toBe(original);
  fireEvent.click(screen.getByText('Compare corrected version'));fireEvent.click(screen.getByText('I checked the speaker changes and this exact revised note.'));
  fireEvent.change(screen.getByLabelText('Revised note for review'),{target:{value:revised+'!'}});
  expect((screen.getByText('Apply reviewed correction') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('Compare corrected version'));fireEvent.click(screen.getByText('I checked the speaker changes and this exact revised note.'));fireEvent.click(screen.getByText('Apply reviewed correction'));
  expect(apply.mock.calls[0][0]).toBe(revised+'!');expect(apply.mock.calls[0][1][0].speaker).toBe('other');expect(turns[0].speaker).toBe('patient');
});
