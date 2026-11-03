import { useState } from "react";
import { Flag, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useAuth } from "@/hooks/useAuth";
import { useDemoMode } from "@/hooks/useDemoMode";
import { useToast } from "@/hooks/use-toast";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { PROBLEM_KINDS, reportProblem, type ProblemKind, type ProblemScreen } from "@/lib/problemReports";
import { SupportDiagnosticReport } from './SupportDiagnosticReport';

interface ReportProblemButtonProps {
  screen: ProblemScreen;
  /** The note the report is about, when there is one. */
  noteId?: string | null;
  /** The scribe session, so the report lines up with that session's metrics. */
  sessionId?: string | null;
}

/**
 * "Report a problem" for pilot clinicians: a kind from a fixed list, sent with
 * this screen and a reference to the note. See src/lib/problemReports.ts for
 * why there is no text box.
 */
export function ReportProblemButton({ screen, noteId = null, sessionId = null }: ReportProblemButtonProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ProblemKind | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Each label a literal ui() call, so the translation gates can see it.
  const label: Record<ProblemKind, string> = {
    draft_invented: ui('The draft says something that was not said'),
    draft_missed: ui('The draft left out something that was said'),
    draft_misplaced: ui('Something is in the wrong section or has the wrong detail'),
    transcription_wrong: ui('The transcript misheard what was said'),
    recording_failed: ui('The recording did not start, stopped, or was lost'),
    too_slow: ui('It worked, but too slowly to use between patients'),
    hard_to_use: ui('A control was confusing or got in the way'),
    other: ui('Something else'),
  };

  // Demo mode has no account to report as, and nothing it shows is real.
  if (isDemoMode || !user) return null;

  const close = (next: boolean) => {
    if (sending) return;
    setOpen(next);
    if (!next) {
      setKind(null);
      setError(null);
    }
  };

  const send = async () => {
    if (!kind || sending) return;
    setSending(true);
    setError(null);
    const { error: failure } = await reportProblem(user.id, { kind, screen, noteId, sessionId });
    setSending(false);
    if (failure) {
      // Kept open with the choice intact, so sending again is one click.
      setError(ui('The report was not sent: {reason}', { reason: failure }));
      return;
    }
    toast({ title: ui('Problem reported'), description: ui('Thank you. The pilot team will follow up with you.') });
    setOpen(false);
    setKind(null);
  };

  return (
    <>
      <Button type="button" variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={() => setOpen(true)}>
        <Flag className="w-3.5 h-3.5" />
        {ui('Report a problem')}
      </Button>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent className="sm:max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{ui('Report a problem')}</DialogTitle>
            <DialogDescription>
              {noteId
                ? ui('Only the kind of problem, this screen and a reference to this note are sent. No patient details, and there is no text box for them.')
                : ui('Only the kind of problem and this screen are sent. No patient details, and there is no text box for them.')}
            </DialogDescription>
          </DialogHeader>
          <RadioGroup
            value={kind ?? ''}
            onValueChange={(value) => setKind(value as ProblemKind)}
            className="gap-2"
            aria-label={ui('What went wrong?')}
          >
            {PROBLEM_KINDS.map((option) => (
              <div key={option} className="flex items-center gap-2">
                <RadioGroupItem value={option} id={`problem-kind-${option}`} />
                <Label htmlFor={`problem-kind-${option}`} className="font-normal cursor-pointer">
                  {label[option]}
                </Label>
              </div>
            ))}
          </RadioGroup>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <SupportDiagnosticReport key={user.id} screen={screen} />
          <DialogFooter>
            <Button variant="outline" onClick={() => close(false)} disabled={sending}>{ui('Cancel')}</Button>
            <Button onClick={() => void send()} disabled={!kind || sending}>
              {sending && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}
              {ui('Send report')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
