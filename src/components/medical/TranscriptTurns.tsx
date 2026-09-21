import { Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
  /** When provided, the doctor can correct inferred speaker roles. */
  onSpeakerChange?: (index: number, speaker: TranscriptSpeaker) => void;
}

const SPEAKER_STYLES: Record<TranscriptSpeaker, string> = {
  clinician: "bg-primary/10 text-primary border-primary/20",
  patient: "bg-accent text-accent-foreground border-border",
  other: "bg-muted text-muted-foreground border-border",
};

const ROLE_OPTIONS: TranscriptSpeaker[] = ["clinician", "patient", "other"];

/**
 * Renders a diarized transcript as attributed turns (Doctor / Patient / Other).
 */
export function TranscriptTurns({ turns, showDisclaimer = true, className, onSpeakerChange }: TranscriptTurnsProps) {
  if (turns.length === 0) return null;

  return (
    <div className={className}>
      {showDisclaimer && (
        <div className="flex items-start gap-2 mb-3 text-xs text-muted-foreground">
          <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
          <span>
            Speakers are inferred from the conversation. Correct a label if it is wrong before relying on it.
          </span>
        </div>
      )}
      <div className="space-y-2">
        {turns.map((turn, i) => (
          <div key={i} className="flex gap-3">
            {onSpeakerChange ? (
              <Select
                value={turn.speaker}
                onValueChange={(value) => onSpeakerChange(i, value as TranscriptSpeaker)}
              >
                <SelectTrigger className={`h-7 w-[7.5rem] shrink-0 text-[10px] font-medium uppercase tracking-wide ${SPEAKER_STYLES[turn.speaker]}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLE_OPTIONS.map((role) => (
                    <SelectItem key={role} value={role}>
                      {SPEAKER_LABELS[role]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Badge
                variant="outline"
                className={`h-fit shrink-0 text-[10px] font-medium uppercase tracking-wide ${SPEAKER_STYLES[turn.speaker]}`}
              >
                {SPEAKER_LABELS[turn.speaker]}
              </Badge>
            )}
            <p className="text-sm leading-relaxed">{turn.text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
