import { CheckCircle2, ChevronsRight, Save, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface Props {
  patientName: string | null;
  /** Unfilled "***" blanks; signing is blocked while any are left. */
  blanks: number;
  wordCount: number;
  onSign: () => void;
  /** In the review queue: sign, then open the next note waiting. */
  onSignNext?: () => void;
  onGoToBlank: () => void;
  onSave: () => void;
}

/**
 * Always-visible bar at the bottom of an unsigned note, so signing is one
 * click away wherever the doctor has scrolled. It opens the same read-back and
 * attestation dialog as every other sign button; it never signs by itself.
 */
export function NoteSignBar({ patientName, blanks, wordCount, onSign, onSignNext, onGoToBlank, onSave }: Props) {
  const ui = useUiTranslation();
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <div
      className="sticky bottom-2 z-20 border border-border bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85 rounded-xl shadow-card px-4 py-3"
      role="region"
      aria-label={ui('Sign this note')}
    >
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-medium text-foreground truncate">
            {patientName ? ui('Note for {name}', { name: patientName }) : ui('No patient linked yet')}
          </p>
          {blanks > 0 ? (
            <button type="button" onClick={onGoToBlank} className="flex items-center gap-1.5 text-destructive hover:underline text-left">
              <TriangleAlert className="w-3.5 h-3.5 shrink-0" />
              {ui(blanks === 1 ? '1 blank (***) to fill before signing' : '{count} blanks (***) to fill before signing', { count: blanks })}
            </button>
          ) : (
            <p className="text-muted-foreground">
              {ui('{words} words', { words: wordCount })}
              <span className="hidden md:inline"> · {ui('{keys} to sign', { keys: isMac ? '⌘ Enter' : 'Ctrl Enter' })}</span>
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onSave} className="gap-2 min-h-10">
            <Save className="w-4 h-4" />{ui('Save')}
          </Button>
          {onSignNext && (
            <Button type="button" variant="outline" size="sm" onClick={onSignNext} className="gap-2 min-h-10">
              <ChevronsRight className="w-4 h-4" />{ui('Sign & next')}
            </Button>
          )}
          <Button type="button" size="sm" onClick={onSign} className="gap-2 min-h-10">
            <CheckCircle2 className="w-4 h-4" />{ui('Review & sign')}
          </Button>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{ui('Save keeps an unsigned draft. Signing locks the note; it does not file it in your EMR.')}</p>
    </div>
  );
}
