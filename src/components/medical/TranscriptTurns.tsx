import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { SPEAKER_LABELS } from "@/lib/scribe";
import type { TranscriptSpeaker, TranscriptTurn } from "@/types/medical";

interface TranscriptTurnsProps {
  turns: TranscriptTurn[];
  /**
   * Whether to explain that the labels are inferred. Shown wherever a clinician
   * might otherwise read them as a record of who spoke.
   */
  showDisclaimer?: boolean;
  className?: string;
  contentLanguage?: string;
  onSpeakerChange?: (index: number, speaker: TranscriptSpeaker) => void;
  onParticipantChange?: (index: number, participant: string) => void;
}

const SPEAKER_STYLES: Record<TranscriptSpeaker, string> = {
  clinician: "bg-primary/10 text-primary border-primary/20",
  patient: "bg-accent text-accent-foreground border-border",
  other: "bg-muted text-muted-foreground border-border",
  interpreter: "bg-primary/5 text-foreground border-primary/30",
};

/**
 * Renders a diarized transcript as attributed turns.
 *
 * The disclaimer is not decorative. The turns come from a language model
 * reading the transcript, not from separating voices in the audio, so a
 * misattributed line is an expected failure mode rather than a bug. Presenting
 * them without that caveat would invite a clinician to rely on "the patient
 * said X" in a way the data does not support.
 */
export function TranscriptTurns({ turns, showDisclaimer = true, className, contentLanguage, onSpeakerChange, onParticipantChange }: TranscriptTurnsProps) {
  const ui = useUiTranslation();
  if (turns.length === 0) return null;

  return (
    <div className={className}>
      {showDisclaimer && (
        <div className="flex items-start gap-2 mb-3 text-xs text-muted-foreground">
          <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
          <span>{ui("Speakers are inferred from the wording, not from the audio. Check attribution before relying on it.")}</span>
        </div>
      )}
      <div className="space-y-2">
        {turns.map((turn, i) => (
          <div key={i} className="flex gap-3">
            {onSpeakerChange ? <select className="h-fit max-w-32 rounded border bg-background p-1 text-xs"
              aria-label={ui('Speaker for turn {turn}', { turn: i + 1 })} value={turn.speaker}
              onChange={event => {
                const speaker = event.target.value as TranscriptSpeaker;
                if (Object.prototype.hasOwnProperty.call(SPEAKER_LABELS, speaker)) onSpeakerChange(i, speaker);
              }}>
              {Object.entries(SPEAKER_LABELS).map(([code, label]) => <option key={code} value={code}>{ui(label)}</option>)}
            </select> : <>
            <Badge
              variant="outline"
              className={`h-fit shrink-0 text-[10px] font-medium uppercase tracking-wide ${SPEAKER_STYLES[turn.speaker]}`}
            >
              {ui(SPEAKER_LABELS[turn.speaker])}
            </Badge>
            </>}
            <div className="min-w-0 flex-1 space-y-1">
              {onParticipantChange ? <input className="w-full max-w-xs rounded border bg-background p-1 text-xs"
                aria-label={ui('Participant for turn {turn}', { turn: i + 1 })} maxLength={80}
                placeholder={ui('Optional name or relationship, e.g. mother')}
                value={turn.participant ?? ''} onChange={event => onParticipantChange(i, event.target.value.replace(/[\r\n\t]/g, ' '))} />
                : turn.participant && <p className="text-xs font-medium" translate="no">{turn.participant}</p>}
              <p lang={contentLanguage} translate="no" className="text-sm leading-relaxed">{turn.text}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
