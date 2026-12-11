import { useAccountCapabilities } from '@/lib/accountCapabilities';
import { useState } from "react";
import { AlertTriangle, Loader2, Sparkles } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api/client";
import { diffLines, diffStat, splitRefusal } from "@/lib/diff";
import { extractSoapNote } from "@/lib/scribe";

/**
 * Steering a finished note with an instruction.
 *
 * The gap this fills: you could regenerate a note from scratch, but you could
 * not tell it what to change. "Shorten the history", "add return precautions",
 * "move the differential into the impression" all meant editing by hand or
 * re-recording.
 *
 * Two things keep it from becoming a way to write fiction into a chart. The
 * transcript goes with the request, so the model revises against the source
 * rather than against its own previous answer — without that, each round drifts
 * further from what was said. And nothing is applied until a clinician has read
 * a diff and accepted it, which is why the whole note comes back rather than a
 * patch: a patch is not reviewable.
 */

const QUICK_INSTRUCTIONS = [
  "Make it more concise without losing clinical detail",
  "Expand the plan with follow-up and return precautions",
  "Move the differential into the impression",
  "Write it in plainer language for the patient record",
];

interface NoteRefineDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The note as it stands. */
  note: string;
  /** What the note was written from. Refinement is much safer with it. */
  transcript?: string;
  fromImage?: boolean;
  patientId?: string | null;
  onApply: (note: string) => void;
}

export function NoteRefineDialog({
  open,
  onOpenChange,
  note,
  transcript,
  patientId = null,
  fromImage = false,
  onApply,
}: NoteRefineDialogProps) {
  const { typedNotes } = useAccountCapabilities();
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposed, setProposed] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  const reset = () => {
    setInstruction("");
    setProposed(null);
    setRefusal(null);
    setError(null);
    setBusy(false);
  };

  const close = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const handleRefine = async () => {
    if (!instruction.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error: invokeError } = await api.functions.invoke("refine-note", {
        body: typedNotes ? { note, patientId, instruction: instruction.trim() } : {
          note,
          instruction: instruction.trim(),
          transcript: transcript ?? "",
          ...(fromImage && { source: 'image/upload' }),
          patientId,
          aiConsent: true,
        },
      });
      if (invokeError) throw invokeError;

      const text = extractSoapNote(data);
      if (!text) throw new Error("The service returned nothing to review.");

      // The refusal is lifted out before the text is shown, so it cannot be
      // mistaken for — or filed as — part of the clinical record.
      const split = splitRefusal(text);
      setProposed(split.note);
      setRefusal(split.refusal);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not revise the note.");
    } finally {
      setBusy(false);
    }
  };

  const ops = proposed !== null ? diffLines(note, proposed) : [];
  const { added, removed } = diffStat(ops);
  const unchanged = proposed !== null && added === 0 && removed === 0;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="w-4 h-4" />
            {proposed === null ? "Revise this note" : "Review the revision"}
            {proposed !== null && !unchanged && (
              <span className="text-xs font-normal text-muted-foreground">
                <span className="text-success">+{added}</span>{" "}
                <span className="text-destructive">-{removed}</span> lines
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        {proposed === null ? (
          <div className="space-y-3 overflow-y-auto">
            <Textarea
              autoFocus
              rows={3}
              placeholder={typedNotes ? "How should the wording or structure change?" : "What should change? e.g. “shorten the history and add return precautions”"}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              {(typedNotes ? ["Make the wording more concise", "Group related details"] : QUICK_INSTRUCTIONS).map((quick) => (
                <Badge
                  key={quick}
                  variant="secondary"
                  className="cursor-pointer font-normal"
                  onClick={() => setInstruction(quick)}
                >
                  {quick}
                </Badge>
              ))}
            </div>
            {!typedNotes && !transcript?.trim() && (
              // Worth saying plainly. Without the source, the model can only
              // rearrange what the note already claims.
              <p className="text-xs text-muted-foreground">
                No transcript is stored for this note, so the revision can only work with what the
                note already says — it cannot add anything from the encounter.
              </p>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        ) : (
          <div className="space-y-3 overflow-y-auto">
            {refusal && (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                <p>
                  <span className="font-medium">Not applied:</span> {refusal}
                </p>
              </div>
            )}
            {unchanged ? (
              <p className="text-sm text-muted-foreground">
                The revision came back identical to the current note. Nothing to apply.
              </p>
            ) : (
              <pre className="rounded-lg bg-muted p-3 text-xs font-mono leading-relaxed overflow-x-auto">
                {ops.map((op, i) => (
                  <div
                    key={i}
                    className={cn(
                      "whitespace-pre-wrap",
                      op.type === "add" && "bg-success/15 text-success-foreground",
                      op.type === "del" && "bg-destructive/15 line-through opacity-70",
                    )}
                  >
                    {op.type === "add" ? "+ " : op.type === "del" ? "- " : "  "}
                    {op.text}
                  </div>
                ))}
              </pre>
            )}
          </div>
        )}

        <DialogFooter>
          {proposed === null ? (
            <>
              <Button variant="outline" onClick={() => close(false)}>Cancel</Button>
              <Button variant="medical" onClick={handleRefine} disabled={busy || !instruction.trim()}>
                {busy ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Sparkles className="w-4 h-4 mr-1" />}
                Revise
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => { setProposed(null); setRefusal(null); }}>
                Back
              </Button>
              <Button variant="outline" onClick={() => close(false)}>Discard</Button>
              <Button
                variant="medical"
                disabled={unchanged}
                onClick={() => { onApply(proposed); close(false); }}
              >
                Apply revision
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
