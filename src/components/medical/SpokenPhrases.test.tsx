// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {ScribePhrases} from './ScribePhrases';
import {spokenPhrase} from '@/lib/scribePhrases';
const {post,start,stop,capture}=vi.hoisted(()=>({post:vi.fn(),start:vi.fn(async()=>{}),stop:vi.fn(),capture:{text:''}}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/hooks/useVoiceDictation',()=>({useVoiceDictation:()=>({recordingState:'ready',transcript:capture.text,clearTranscript:()=>{capture.text='';},startListening:start,stopListening:stop})}));
const phrase={id:'a',shortcut:'.rq',spokenTrigger:'referral question',body:'Please review {{reason}}.',version:3};
afterEach(()=>{cleanup();vi.clearAllMocks();capture.text='';});
it('requires one exact, opt-in command even when different aliases sound the same',()=>{
  expect(spokenPhrase('Insert referral question.',[phrase])).toBe(phrase);
  expect(spokenPhrase('Do not insert referral question',[phrase])).toBeNull();
  expect(spokenPhrase('insert referral question now',[phrase])).toBeNull();
  expect(spokenPhrase('insert referral question',[phrase,{...phrase,id:'b',spokenTrigger:null,shortcut:'.referral_question'}])).toBeNull();
  expect(spokenPhrase('插入复诊。',[{...phrase,spokenTrigger:'复诊'}])?.id).toBe('a');
});
it('previews the completed phrase, rechecks the exact version, and never inserts on speech alone',async()=>{
  post.mockResolvedValue({data:[phrase]});const add=vi.fn();render(<ScribePhrases onInsert={add}/>);
  fireEvent.click(screen.getByText('Reusable phrases'));await screen.findByText('.rq');fireEvent.click(screen.getByText('Spoken shortcuts'));
  const hold=screen.getByRole('button',{name:/Hold to speak/}) as HTMLButtonElement;expect(hold.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.keyDown(hold,{key:' '});fireEvent.keyUp(hold,{key:' '});expect(start).toHaveBeenCalledOnce();expect(stop).toHaveBeenCalled();
  await waitFor(()=>expect((screen.getByLabelText('Or type the same insertion command') as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(screen.getByLabelText('Or type the same insertion command'),{target:{value:'Insert referral question.'}});fireEvent.click(screen.getByText('Preview shortcut'));
  const insert=screen.getByRole('button',{name:'Confirm and insert phrase'}) as HTMLButtonElement;
  expect(insert.disabled).toBe(true);fireEvent.change(screen.getByLabelText('reason'),{target:{value:'synthetic question'}});
  expect(screen.getByText('Please review synthetic question.')).toBeTruthy();expect(add).not.toHaveBeenCalled();
  post.mockResolvedValueOnce({data:[{...phrase,version:4}]});fireEvent.click(insert);await screen.findByRole('alert');expect(add).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Preview shortcut'));fireEvent.change(screen.getByLabelText('reason'),{target:{value:'example'}});post.mockResolvedValue({data:[{...phrase,version:4}]});
  fireEvent.click(screen.getByText('Confirm and insert phrase'));await waitFor(()=>expect(add).toHaveBeenCalledWith('.rq','Please review example.'));
});
it('previews a returned microphone command after release and rejects a moved insertion point',async()=>{
  post.mockResolvedValue({data:[phrase]});const insert=vi.fn(),point={text:'Existing note',cursor:3};
  const node=()=> <ScribePhrases onInsert={insert} anchor={()=>({...point})}/>;
  const view=render(node());fireEvent.click(screen.getByText('Reusable phrases'));await screen.findByText('.rq');
  fireEvent.click(screen.getByText('Spoken shortcuts'));fireEvent.click(screen.getByRole('checkbox'));
  const hold=screen.getByRole('button',{name:/Hold to speak/});fireEvent.keyDown(hold,{key:' '});fireEvent.keyUp(hold,{key:' '});
  capture.text='Insert referral question.';view.rerender(node());await screen.findByText('Command heard',{exact:false});
  fireEvent.change(screen.getByLabelText('reason'),{target:{value:'example'}});expect(insert).not.toHaveBeenCalled();
  point.cursor=7;fireEvent.click(screen.getByText('Confirm and insert phrase'));await screen.findByText(/insertion point changed/);
  expect(insert).not.toHaveBeenCalled();
});
