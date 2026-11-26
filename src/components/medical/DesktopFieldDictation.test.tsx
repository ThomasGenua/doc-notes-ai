// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {DesktopFieldDictation} from './DesktopFieldDictation';
const {bridge,voice}=vi.hoisted(()=>({
  bridge:{capabilities:vi.fn(),armField:vi.fn(),cancelField:vi.fn(),onFieldResult:vi.fn()},
  voice:{startListening:vi.fn(),stopListening:vi.fn(),clearTranscript:vi.fn(),recordingState:'ready',transcript:'',error:null,isTranscribing:false},
}));
vi.mock('@/lib/desktop',()=>({desktopBridge:()=>bridge}));
vi.mock('@/hooks/useVoiceDictation',()=>({useVoiceDictation:()=>voice}));
const busy=vi.fn(),props={patientId:'synthetic-patient',deviceId:null,language:'en',onBusy:busy};
beforeEach(()=>{vi.clearAllMocks();bridge.capabilities.mockResolvedValue({fieldDictation:true,platform:'win32'});
  bridge.armField.mockResolvedValue(true);bridge.cancelField.mockResolvedValue(undefined);bridge.onFieldResult.mockReturnValue(()=>{});});
afterEach(cleanup);
it('only arms the exact reviewed text; an edit invalidates confirmation and unmount cancels the native session',async()=>{
  const r=render(<DesktopFieldDictation {...props}/>);fireEvent.click(await screen.findByText('Dictate to an empty desktop field (development)'));
  const input=await screen.findByLabelText('Review field text'),button=screen.getByRole('button',{name:'Select destination field'}) as HTMLButtonElement;
  fireEvent.change(input,{target:{value:'Initial synthetic words'}});fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(input,{target:{value:'Reviewed synthetic words'}});expect(button.disabled).toBe(true);expect(bridge.armField).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(button);const req=bridge.armField.mock.calls[0][0];
  expect(req).toEqual({id:expect.any(String),text:'Reviewed synthetic words',reviewed:true,patientId:props.patientId});expect(voice.startListening).not.toHaveBeenCalled();
  act(()=>bridge.onFieldResult.mock.calls[0][0]({id:'other',reason:'inserted'}));expect((input as HTMLTextAreaElement).value).toBe('Reviewed synthetic words');
  r.unmount();expect(bridge.cancelField).toHaveBeenCalledWith(req.id);
});
it('offers no field transfer without the development capability',async()=>{
  bridge.capabilities.mockResolvedValue({fieldDictation:false,platform:'win32'});render(<DesktopFieldDictation {...props}/>);
  await waitFor(()=>expect(bridge.capabilities).toHaveBeenCalled());expect(screen.queryByText(/Dictate to an empty/)).toBeNull();
  expect(voice.startListening).not.toHaveBeenCalled();expect(bridge.armField).not.toHaveBeenCalled();
});
it('keeps the reviewed text for manual copy when the target is refused',async()=>{
  render(<DesktopFieldDictation {...props}/>);fireEvent.click(await screen.findByText('Dictate to an empty desktop field (development)'));
  const input=await screen.findByLabelText('Review field text');
  fireEvent.change(input,{target:{value:'Synthetic refused words'}});fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button',{name:'Select destination field'}));
  const req=bridge.armField.mock.calls[0][0];
  act(()=>bridge.onFieldResult.mock.calls[0][0]({id:req.id,reason:'target-refused'}));
  expect((input as HTMLTextAreaElement).value).toBe('Synthetic refused words');
  expect(await screen.findByText(/not a permitted dictation target/)).toBeTruthy();
});
