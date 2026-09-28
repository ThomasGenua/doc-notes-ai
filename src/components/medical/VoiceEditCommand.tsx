import { useEffect, useState } from 'react';
import { useVoiceDictation } from '@/hooks/useVoiceDictation';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { isActiveEncounter } from '@/lib/recordingState';
import { Button } from '@/components/ui/button';

/** No command is executed here. Only explicit capture into the instruction box. */
export function VoiceEditCommand({ patientId, onText, onBusy }: { patientId: string; onText: (text: string) => void; onBusy: (busy: boolean) => void }) {
  const ui = useUiTranslation();
  const [consented, setConsented] = useState(false);
  const voice = useVoiceDictation({ patientId, aiConsent: consented, authoritative: 'server', browserPreview: false });
  const active = isActiveEncounter(voice.recordingState);
  const busy = active || voice.isTranscribing;
  const { transcript, clearTranscript } = voice;
  useEffect(() => { onBusy(busy); return () => onBusy(false); }, [busy, onBusy]);
  useEffect(() => {
    if (!transcript) return;
    onText(transcript);
    clearTranscript();
  }, [transcript, clearTranscript, onText]);
  return <div className="space-y-2 rounded border p-2">
    <p className="text-xs">{ui('Clinician command mode only. Record an editing instruction, then review it before requesting a revision. No note is signed or sent.')}</p>
    <label className="flex gap-2 text-xs"><input type="checkbox" checked={consented} disabled={busy} onChange={e => setConsented(e.target.checked)} />{ui('Consent covers sending this command to the configured transcription service.')}</label>
    <Button type="button" size="sm" variant="outline" disabled={!consented || voice.isTranscribing}
      onClick={() => active ? voice.stopListening() : voice.startListening()}>{ui(active ? 'Stop command recording' : 'Record editing command')}</Button>
    {voice.isTranscribing && <p role="status">{ui('Transcribing command…')}</p>}
    {voice.error && <p role="alert" className="text-xs text-destructive">{voice.error}</p>}
    {voice.canRetryTranscription && <Button size="sm" variant="outline" disabled={busy} onClick={voice.retryTranscription}>{ui('Retry transcription')}</Button>}
  </div>;
}
