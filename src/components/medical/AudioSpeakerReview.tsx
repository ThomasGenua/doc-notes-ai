import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { AudioSpeakerRole, ListeningIndex } from '@/lib/audioReviewIndex';

const ROLES: Record<AudioSpeakerRole, string> = { clinician: 'Clinician', patient: 'Patient', caregiver: 'Caregiver', interpreter: 'Interpreter', other: 'Other' };
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Voice identities are local to each provider request; roles require a clinician's explicit selection. */
export function AudioSpeakerReview({ index, onAssign, onSeek, disabled }: {
  index: ListeningIndex;
  onAssign: (speakerId: string, role: AudioSpeakerRole | null) => Promise<void>;
  onSeek?: (start: number, end: number) => void;
  disabled?: boolean;
}) {
  const ui = useUiTranslation();
  const [selected, setSelected] = useState(0);
  const [saving, setSaving] = useState(false);
  const segments = index.segments.filter(segment => segment.provider?.some(span => span.speakerId));
  if (index.speakerSource !== 'audio-provider' || !segments.length) return null;
  const segment = segments[Math.min(selected, segments.length - 1)]!;
  const speakers = [...new Set(segment.provider?.flatMap(span => span.speakerId ? [span.speakerId] : []) ?? [])];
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
            setSaving(true);
            void onAssign(speakerId, role).finally(() => setSaving(false));
          }}>
          <option value="">{ui('Unassigned')}</option>
          {Object.entries(ROLES).map(([role, label]) => <option key={role} value={role}>{ui(label)}</option>)}
        </select>
      </label>)}
    </div>
    <ol className="max-h-80 overflow-auto space-y-3">
      {segment.provider?.filter(span => span.speakerId).map((span, i) => <li key={i} className="space-y-1">
        <p className="font-medium">{ui('Voice {voice}', { voice: span.speakerId!.split(':')[1] ?? span.speakerId! })} · {span.speakerId && index.speakerRoles?.[span.speakerId] ? ui(ROLES[index.speakerRoles[span.speakerId]!]) : ui('Unassigned')} · {clock(span.start)}–{clock(span.end)}</p>
        <p translate="no" className="text-sm whitespace-pre-wrap">{span.text}</p>
        {onSeek && <Button type="button" size="sm" variant="outline" onClick={() => onSeek(span.start, span.end)}>{ui('Listen to this passage')}</Button>}
      </li>)}
    </ol>
    {saving && <p role="status">{ui('Saving speaker role…')}</p>}
    <p className="text-muted-foreground">{ui('These review turns do not replace the saved transcript or alter the clinical note.')}</p>
  </details>;
}
