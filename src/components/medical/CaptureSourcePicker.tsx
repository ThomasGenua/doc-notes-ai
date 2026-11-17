import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { CaptureMode, CaptureLevels } from '@/lib/captureSources';
import type { VisitModality } from '@/lib/virtualVisit';
import { useEffect, useRef, useState } from 'react';

export function CaptureSourcePicker({ mode, onChange, disabled, recording, levels, confirmed, onConfirm, visit = null }: {
  mode: CaptureMode; onChange: (mode: CaptureMode) => void;
  disabled: boolean; recording: boolean; levels?: CaptureLevels;
  confirmed: boolean; onConfirm: (confirmed: boolean) => void;
  /** The kind of visit being documented, when it is a virtual one. */
  visit?: VisitModality | null;
}) {
  const ui = useUiTranslation();
  const lastSound = useRef({ microphone: 0, call: 0 });
  const [quiet, setQuiet] = useState({ microphone: false, call: false });
  useEffect(() => {
    lastSound.current = { microphone: Date.now(), call: Date.now() };
    setQuiet({ microphone: false, call: false });
    if (!recording || mode !== 'telehealth') return;
    const timer = setInterval(() => setQuiet({
      microphone: Date.now() - lastSound.current.microphone >= 15_000,
      call: Date.now() - lastSound.current.call >= 15_000,
    }), 1000);
    return () => clearInterval(timer);
  }, [recording, mode]);
  useEffect(() => {
    if ((levels?.microphone ?? 0) > 0.02) lastSound.current.microphone = Date.now();
    if ((levels?.call ?? 0) > 0.02) lastSound.current.call = Date.now();
  }, [levels]);
  return <section className="space-y-2 rounded-lg border p-3" aria-label={ui('Encounter audio source')}>
    <label className="flex flex-wrap items-center gap-3 text-sm font-medium">
      {ui('Recording source')}
      <select aria-label={ui('Recording source')} value={mode} disabled={disabled} onChange={e => onChange(e.target.value as CaptureMode)}
        className="w-full min-w-0 max-w-full rounded border bg-background p-2 sm:w-auto">
        <option value="microphone">{ui('Microphone — in person, or a desk phone on speaker')}</option>
        <option value="telehealth">{ui('Microphone and call audio — a video or phone call on this computer')}</option>
      </select>
    </label>
    {/* A phone visit is on a desk phone as often as on the computer, and only
        the clinician knows which, so the screen says how each is heard. */}
    {visit === 'phone' && <p className="text-xs text-muted-foreground">{ui('Phone visit. On a desk phone, put the call on speaker and use the microphone. For a call on this computer, choose microphone and call audio.')}</p>}
    {mode === 'telehealth' && <>
      <p className="text-xs text-muted-foreground">{ui('Use headphones. Select the call tab and enable Share audio when prompted. Desktop capture may include other computer sounds: close unrelated calls and mute notifications. Only audio is processed, not video.')}</p>
      <p className="text-xs text-muted-foreground">{ui('Confirm everyone has agreed to AI recording. A video-visit consent alone is not recording consent. Call sharing must be selected again after a pause.')}</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={disabled}
        onChange={event => onConfirm(event.target.checked)} />{ui('I have confirmed AI-recording consent with all call participants.')}</label>
      <div className="flex flex-wrap gap-4 text-xs" aria-live="off">
        <label>{ui('Microphone')} <meter aria-label={ui('Microphone audio level')} min={0} max={1} value={recording ? levels?.microphone ?? 0 : 0} /></label>
        <label>{ui('Call audio')} <meter aria-label={ui('Call audio level')} min={0} max={1} value={recording ? levels?.call ?? 0 : 0} /></label>
      </div>
      {recording && <p role="status" className="text-xs">{ui('Recording microphone and shared audio. Confirm both meters move when each person speaks; a flat meter can mean silence or missing audio.')}</p>}
      {recording && (quiet.microphone || quiet.call) && <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">
        {ui(quiet.microphone && quiet.call
          ? 'No recent sound detected from either source. This can be normal silence; verify the source when that person speaks. Recording has not automatically paused.'
          : quiet.call
            ? 'No recent sound detected from call audio. This can be normal silence; verify the source when that person speaks. Recording has not automatically paused.'
            : 'No recent sound detected from the microphone. This can be normal silence; verify the source when that person speaks. Recording has not automatically paused.')}
      </p>}
    </>}
  </section>;
}
