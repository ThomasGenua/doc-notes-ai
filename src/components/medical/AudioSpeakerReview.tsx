import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { AudioSpeakerRole, ListeningIndex } from '@/lib/audioReviewIndex';

const ROLES: AudioSpeakerRole[] = ['clinician', 'patient', 'caregiver', 'interpreter', 'other'];
// Each label written out, so the catalog check can see it.
function roleLabel(role: AudioSpeakerRole, ui: (source: string) => string): string {
  switch (role) {
    case 'clinician': return ui('Clinician');
    case 'patient': return ui('Patient');
    case 'caregiver': return ui('Caregiver');
    case 'interpreter': return ui('Interpreter');
    case 'other': return ui('Other');
  }
}
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Voice identities are local to each provider request; roles require a clinician's explicit selection. */
export function AudioSpeakerReview({ index, onAssign, onSeek, onReview, disabled }: {
  index: ListeningIndex;
  onAssign: (speakerId: string, role: AudioSpeakerRole | null) => Promise<void>;
  onSeek?: (start: number, end: number) => void;
  disabled?: boolean;
  onReview?: (action: 'link' | 'unlink' | 'undo', speakerIds: string[], role?: AudioSpeakerRole | null) => Promise<void>;
}) {
  const ui = useUiTranslation();
  const [selected, setSelected] = useState(0);
  const [saving, setSaving] = useState(false);
  const [selectedVoices, setSelectedVoices] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false), [reviewError, setReviewError] = useState(false);
  const [linkRole, setLinkRole] = useState('keep');
  const segments = index.segments.filter(segment => segment.provider?.some(span => span.speakerId));
  if (index.speakerSource !== 'audio-provider' || !segments.length) return null;
  const segment = segments[Math.min(selected, segments.length - 1)]!;
  const speakers = [...new Set(segment.provider?.flatMap(span => span.speakerId ? [span.speakerId] : []) ?? [])];
  const allSpeakers = [...new Set(segments.flatMap(part => part.provider?.flatMap(span => span.speakerId ? [span.speakerId] : []) ?? []))];
  const change = async (action: 'link' | 'unlink' | 'undo') => {
    if (!onReview || saving || disabled) return;
    setSaving(true); setReviewError(false);
    try {
      await onReview(action, selectedVoices, linkRole === 'keep' ? undefined : linkRole === 'clear' ? null : linkRole as AudioSpeakerRole);
      setSelectedVoices([]); setConfirmed(false);
    } catch { setReviewError(true); }
    finally { setSaving(false); }
  };
  return <details className="rounded border p-3 text-xs space-y-2">
    <summary className="cursor-pointer font-medium">{ui('Audio speaker review')}</summary>
    <p className="text-muted-foreground">{ui('Voices were separated from the audio by the provider. Assign roles after listening. Speaker labels reset for each minute; matching labels in different minutes do not identify the same person.')}</p>
    <label className="block">{ui('Recording segment')}
      <select className="ml-2 rounded border bg-background p-1" value={Math.min(selected, segments.length - 1)} onChange={event => setSelected(Number(event.target.value))}>
        {segments.map((part, i) => <option key={part.index} value={i}>{clock(part.start)}–{clock(part.end)}</option>)}
      </select>
    </label>
    <div className="flex flex-wrap gap-3">
      {speakers.map(speakerId => <label key={speakerId}>{ui('Voice {voice}', { voice: speakerId.split(':')[1] ?? speakerId })}
        <select aria-label={ui('Role for voice {voice}', { voice: speakerId })} className="ml-2 rounded border bg-background p-1" disabled={disabled || saving}
          value={index.speakerRoles?.[speakerId] ?? ''} onChange={event => {
            const role = (event.target.value || null) as AudioSpeakerRole | null;
            setSaving(true); setReviewError(false);
            void onAssign(speakerId, role).catch(() => setReviewError(true)).finally(() => setSaving(false));
          }}>
          <option value="">{ui('Unassigned')}</option>
          {ROLES.map(role => <option key={role} value={role}>{roleLabel(role, ui)}</option>)}
        </select>
      </label>)}
    </div>
    <ol className="max-h-80 overflow-auto space-y-3">
      {segment.provider?.filter(span => span.speakerId).map((span, i) => <li key={i} className="space-y-1">
        <p className="font-medium">{ui('Voice {voice}', { voice: span.speakerId!.split(':')[1] ?? span.speakerId! })} · {span.speakerId && index.speakerRoles?.[span.speakerId] ? roleLabel(index.speakerRoles[span.speakerId]!, ui) : ui('Unassigned')} · {clock(span.start)}–{clock(span.end)}</p>
        <p translate="no" className="text-sm whitespace-pre-wrap">{span.text}</p>
        {onSeek && <Button type="button" size="sm" variant="outline" onClick={() => onSeek(span.start, span.end)}>{ui('Listen to this passage')}</Button>}
      </li>)}
    </ol>
    {saving && <p role="status">{ui('Saving speaker role…')}</p>}
    {reviewError && <p role="alert">{ui('Speaker change was not confirmed. Reload or retry before continuing.')}</p>}
    {onReview && <details className="border rounded p-2 space-y-2">
      <summary className="cursor-pointer">{ui('Link reviewed voices across minutes')}</summary>
      <p>{ui('Select voices you listened to and confirmed are the same participant. Matching provider labels alone are not evidence. Selecting a linked voice includes its existing group. These links apply only to this recording index.')}</p>
      <div className="max-h-60 overflow-auto space-y-2">{allSpeakers.map(id => {
        const span = segments.flatMap(part => part.provider ?? []).find(turn => turn.speakerId === id)!;
        const linked = Object.keys(index.speakerLinks ?? {}).filter(other => other !== id && index.speakerLinks?.[other] === index.speakerLinks?.[id]);
        return <div key={id}>
          <label><input type="checkbox" checked={selectedVoices.includes(id)} disabled={saving || disabled} onChange={event => {
            setSelectedVoices(current => event.target.checked ? [...current, id] : current.filter(item => item !== id)); setConfirmed(false);
          }} /> {clock(span.start)} · {ui('Voice {voice}', { voice: id })}</label>
          {onSeek && <Button type="button" size="sm" variant="ghost" onClick={() => onSeek(span.start, span.end)}>{ui('Listen to this passage')}</Button>}
          {index.speakerLinks?.[id] && <p>{ui('Clinician-linked voices: {voices}', { voices: linked.join(', ') })}</p>}
        </div>;
      })}</div>
      <label>{ui('Role for linked voices')}
        <select className="ml-2 border rounded p-1" value={linkRole} disabled={saving || disabled} onChange={event => setLinkRole(event.target.value)}>
          <option value="keep">{ui('Keep compatible roles')}</option><option value="clear">{ui('Unassigned')}</option>
          <option value="clinician">{ui('Clinician')}</option><option value="patient">{ui('Patient')}</option>
          <option value="caregiver">{ui('Caregiver')}</option><option value="interpreter">{ui('Interpreter')}</option><option value="other">{ui('Other')}</option>
        </select>
      </label>
      <label className="block"><input type="checkbox" checked={confirmed} disabled={saving || disabled} onChange={event => setConfirmed(event.target.checked)} /> {ui('I listened and confirm these voices are the same participant.')}</label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={saving || disabled || !confirmed || selectedVoices.length < 2} onClick={() => void change('link')}>{ui('Link selected voices')}</Button>
        <Button type="button" size="sm" variant="outline" disabled={saving || disabled || !selectedVoices.length} onClick={() => void change('unlink')}>{ui('Unlink selected voices')}</Button>
        <Button type="button" size="sm" variant="outline" disabled={saving || disabled || !index.speakerUndoAvailable} onClick={() => void change('undo')}>{ui('Undo last speaker change')}</Button>
      </div>
    </details>}
    <p className="text-muted-foreground">{ui('These review turns do not replace the saved transcript or alter the clinical note.')}</p>
  </details>;
}
