import { useMemo, useState } from "react";
import { AlertTriangle, Loader2, Sparkles } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { diffLines, diffStat, splitRefusal } from "@/lib/diff";
import { straySections } from "@/lib/noteRefineScope";
import { extractSoapNote, gatewayErrorMessage } from "@/lib/scribe";
import type { NoteFormat, NoteLength } from "@/lib/noteStyle";
import type { TemplateSection } from "@/types/medical";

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
 *
 * A revision can be scoped to one section. "Tighten the plan" used to send the
 * whole note and get a whole note back, with the history reworded too because
 * the model saw no reason not to — so a clinician who had already reviewed the
 * rest had to review it again. The whole note still goes to the model, because
 * a section sent alone loses the context that keeps the revision honest; what
 * changes is the instruction. That instruction is not trusted: sections outside
 * the scope that came back different are named above the diff, before anything
 * is applied.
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
  /** The template's headings, so a revision keeps the shape it was written in. */
  sections?: readonly TemplateSection[];
  noteLanguage?: string | null;
  /** The clinician's house style, so a revision does not undo it. */
  noteLength?: NoteLength;
  noteFormat?: NoteFormat;
  patientId?: string | null;
  onApply: (note: string) => void;
}

/** Select cannot hold an empty string, so "the whole note" needs a sentinel. */
const WHOLE_NOTE = "__whole__";

export function NoteRefineDialog({
  open,
  onOpenChange,
  note,
  transcript,
  sections,
  noteLanguage = null,
  noteLength,
  noteFormat,
  patientId = null,
  onApply,
}: NoteRefineDialogProps) {
  const [instruction, setInstruction] = useState("");
  const [scope, setScope] = useState<string>(WHOLE_NOTE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposed, setProposed] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  const headings = useMemo(() => (sections ?? []).map((s) => s.heading), [sections]);
  // Only offered for a note that actually parses into the shape it was written
  // in. Scoping a note the parser cannot split would name a section nobody can
  // point at in the text.
  const scopable = headings.length > 0 && note.trim().length > 0;
  const section = scope === WHOLE_NOTE ? null : scope;

  const reset = () => {
    setInstruction("");
    setScope(WHOLE_NOTE);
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
      const { data, error: invokeError } = await supabase.functions.invoke("refine-note", {
        body: {
          note,
          instruction: instruction.trim(),
          transcript: transcript ?? "",
          sections: sections?.map((s) => ({ heading: s.heading, instruction: s.instruction })),
          section,
          noteLanguage,
          noteLength,
          noteFormat,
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
      // The server's own wording where there is one — "no section titled ..."
      // tells a clinician what to do; "Could not revise the note" does not.
      setError(gatewayErrorMessage(e, "Could not revise the note."));
    } finally {
      setBusy(false);
    }
  };

  const ops = proposed !== null ? diffLines(note, proposed) : [];
  const { added, removed } = diffStat(ops);
  const unchanged = proposed !== null && added === 0 && removed === 0;
  const strayed = proposed !== null ? straySections(note, proposed, headings, section) : [];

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
            {scopable && (
              <div className="space-y-1.5">
                <Label htmlFor="refine-scope" className="text-xs">
                  What to revise
                </Label>
                <Select value={scope} onValueChange={setScope}>
                  <SelectTrigger id="refine-scope">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={WHOLE_NOTE}>The whole note</SelectItem>
                    {headings.map((heading) => (
                      <SelectItem key={heading} value={heading}>
                        {heading}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {section && (
                  <p className="text-xs text-muted-foreground">
                    The rest of the note is sent for context but should come back unchanged. If any
                    of it moves, you will see which sections before you apply anything.
                  </p>
                )}
              </div>
            )}
            <Textarea
              autoFocus
              rows={3}
              placeholder="What should change? e.g. “shorten the history and add return precautions”"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              {QUICK_INSTRUCTIONS.map((quick) => (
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
            {!transcript?.trim() && (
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
            {strayed.length > 0 && (
              // The scope is an instruction to the model, not a constraint on
              // it. Naming what moved is the difference between a clinician
              // reviewing two lines and re-reading a note they had already
              // approved.
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                <p>
                  You asked to revise <span className="font-medium">{section}</span>, but the
                  revision also changed{" "}
                  <span className="font-medium">{strayed.join(", ")}</span>. Read those below before
                  applying.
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
