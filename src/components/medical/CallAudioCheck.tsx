import { useState } from 'react';
import { useCallAudioTest } from '@/hooks/useCallAudioTest';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import type { CaptureMode } from '@/lib/captureSources';

export function CallAudioCheck({ deviceId, enabled, mode = 'telehealth' }: { deviceId: string | null; enabled: boolean; mode?: CaptureMode }) {
  const ui = useUiTranslation(), [allowed, setAllowed] = useState(false);
  const test = useCallAudioTest(deviceId, enabled && allowed, mode);
  const heading = mode === 'telehealth' ? ui('Check both audio sources') : ui('Check your microphone');
  return <section aria-label={heading} className="space-y-2 rounded border p-3 text-sm">
    <h3>{heading}</h3>
    <p>{mode === 'telehealth' ? ui('This 30-second check measures sound locally. Nothing is saved, uploaded or transcribed. Share the call tab with audio, speak, and ask the other person to speak. Sharing must be selected again for recording.') : ui('Speak into the selected microphone. This 30-second check only measures sound locally; nothing is recorded, uploaded or transcribed.')}</p>
    <label className="flex gap-2"><input type="checkbox" checked={allowed} disabled={!enabled || test.active || test.pending} onChange={event => setAllowed(event.target.checked)} />{ui('Everyone present agrees to this local audio check. This is not consent to AI recording.')}</label>
    <div className="flex gap-4">
      <label>{ui('Microphone')} <meter aria-label={ui('Test microphone level')} min={0} max={1} value={test.levels.microphone} /> {ui(test.heard.microphone ? 'Sound detected' : 'No sound detected yet')}</label>
      {mode === 'telehealth' && <label>{ui('Call audio')} <meter aria-label={ui('Test call level')} min={0} max={1} value={test.levels.call} /> {ui(test.heard.call ? 'Sound detected' : 'No sound detected yet')}</label>}
    </div>
    <p>{ui('A flat meter can mean silence or the wrong source. Sound detected does not verify speaker identity or transcription accuracy.')}</p>
    {test.active || test.pending
      ? <Button type="button" variant="outline" onClick={test.stop}>{ui('Stop audio check')}</Button>
      : <Button type="button" variant="outline" disabled={!enabled || !allowed} onClick={() => void test.start()}>{mode === 'telehealth' ? ui('Test both audio sources') : ui('Test microphone')}</Button>}
    {test.error && <p role="alert">{ui('The audio check stopped or could not start. Check permissions, the microphone, and Share audio, then retry.')}</p>}
  </section>;
}
