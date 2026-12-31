import { useMemo, useState } from "react";
import { AlertTriangle, Loader2, Sparkles } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { supabase } from "@/integrations/supabase/client";
import { diffLines, diffStat, splitRefusal } from "@/lib/diff";
import { extractSoapNote } from "@/lib/scribe";
import { useRevisionReview } from '@/hooks/useRevisionReview';
import { RevisionConfirmation } from './RevisionReview';
import { insertIntoSection, type ReviewFinding } from "@/lib/reviewFindings";
// One implementation of "which sections moved", shared with the whole-note
// refinement flow. This module briefly carried its own copy so that neither
// branch had to land before the other; #82 landing collapses them.
import { changedSections, straySections } from "@/lib/noteRefineScope";

/**
 * Correcting one finding, without leaving the review.
 *
 * The panel's whole argument is that a clinician should not have to hold a
 * transcript passage in their head while switching to another screen to act on
 * it. A correction that opened the generic "revise this note" dialog would put
 * the switch back: they would have to restate, in prose, the thing they are
 * looking straight at.
 *
 * So the instruction is seeded from the finding and stays editable. What is
 * actually sent is the ordinary refine-note request with the ordinary sources
 * — nothing here can write a clinical statement the sources do not support,
 * because nothing here changed the prompt that enforces that.
 *
 * TWO ROUTES, AND ONLY ONE OF THEM ASKS A MODEL
 *
 * An unsupported or contradicted line is a rewrite, and a rewrite needs the
 * sources: that goes to refine-note and comes back as a whole note to diff.
 *
 * A possible omission is not. The clinician has read the quote, decided it
 * belongs, and chosen the section — every judgement is already made, and
 * handing that to a model would add a way to get it wrong and nothing else. So
 * the insertion is computed here, deterministically, and the preview is the
 * exact text that will be applied.
 *
 * Nothing is applied without a diff, and the diff names the sections that
 * moved. "Change only the Plan" is an instruction to a model, not a guarantee,
 * so a stray edit is reported rather than assumed away.
 */

interface FindingRevisionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  finding: ReviewFinding | null;
  /** The note as it stands. */
  note: string;
  /** Transcript plus accepted additions, exactly what the check was run against. */
  sources: string;
  /** The note's own headings, for scoping and for naming what changed. */
  headings: readonly string[];
  noteLanguage?: string | null;
  patientId?: string | null;
  intakeSelection?: import('@/lib/connectedWorkflows').IntakeSelection | null;
  appointmentId?: string | null;
  intakeNoteId?: string | null;
  /**
   * Consent for this visit's AI processing is in place. A rewrite goes to the
   * AI service; the omission insertion is computed here and needs none.
   */
  aiConsented: boolean;
  /** Applies the revision. `previous` is handed back so the panel can undo it. */
  onApply: (next: string, previous: string) => void;
}

/**
 * The shell, so the body can be remounted per finding.
 *
 * The body's fields are seeded from the finding, and seeding them in an effect
 * was wrong in a way that only shows up under use: `headings` is built with
 * `.map()` at both call sites, so it is a new array on every render of the
 * host, and an effect depending on it re-ran constantly — wiping the
 * instruction the clinician was part-way through typing. A `key` gives React
 * the one mechanism that actually means "this is a different thing now", and
 * removes the effect rather than making its dependency list more careful.
 */
export function FindingRevisionDialog({
  open,
  onOpenChange,
  finding,
  ...rest
}: FindingRevisionDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && finding && (
        <RevisionBody
          key={JSON.stringify([rest.patientId, rest.intakeNoteId, rest.appointmentId, finding.id])}
          finding={finding}
          onOpenChange={onOpenChange}
          {...rest}
        />
      )}
    </Dialog>
  );
}

type RevisionBodyProps = Omit<FindingRevisionDialogProps, "open" | "finding"> & {
  finding: ReviewFinding;
};

function RevisionBody({
  onOpenChange,
  finding,
  note,
  sources,
  headings,
  noteLanguage = null,
  patientId = null,
  intakeSelection,
  appointmentId,
  intakeNoteId,
  aiConsented,
  onApply,
}: RevisionBodyProps) {
  const ui = useUiTranslation();
  const isOmission = finding.kind === "omission";

  // Seeded once, at mount. The shell above remounts this for each finding, so
  // there is nothing to synchronise and nothing to overwrite mid-edit.
  const [instruction, setInstruction] = useState(() => seedInstruction(finding));
  const [scope, setScope] = useState<string>(() => defaultScope(finding, headings));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposed, setProposed] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  // Scope, source text and consent can change even if the draft has not.
  const context = JSON.stringify([note, sources, headings, patientId, appointmentId, intakeNoteId, intakeSelection, noteLanguage, aiConsented, scope, instruction]);
  const [sentAgainst, setSentAgainst] = useState('');
  const stale = !isOmission && proposed !== null && sentAgainst !== context;

  const preview = useMemo(() => {
    if (!isOmission || !scope) return null;
    return insertIntoSection(note, scope, instruction.trim(), headings);
  }, [isOmission, scope, note, instruction, headings]);

  const nextNote = isOmission ? preview : proposed;
  const ops = nextNote !== null && nextNote !== undefined ? diffLines(note, nextNote) : [];
  const { added, removed } = diffStat(ops);
  const unchanged = ops.length > 0 && added === 0 && removed === 0;
  const touched = nextNote ? changedSections(note, nextNote, headings) : [];
  const strayed = nextNote ? straySections(note, nextNote, headings, scope) : [];

  const review = useRevisionReview(note, stale ? null : nextNote, sources);
  const canApply = !!nextNote?.trim() && !busy && !stale && !unchanged && (isOmission || aiConsented) && review.confirmed;

  const requestRevision = async () => {
    if (busy || !instruction.trim() || !aiConsented) return;
    setBusy(true);
    setError(null);
    setProposed(null);
    setRefusal(null);
    setSentAgainst(context);

    try {
      const { data, error: invokeError } = await supabase.functions.invoke("refine-note", {
        body: {
          note,
          instruction: scopedInstruction(instruction.trim(), scope),
          transcript: sources,
          sections: headings.map((heading) => ({ heading })),
          noteLanguage,
          patientId,
          intakeSelection,
          appointmentId,
          intakeNoteId,
          aiConsent: aiConsented,
        },
      });
      if (invokeError) throw invokeError;

      const text = extractSoapNote(data);
      if (!text) throw new Error(ui("The service returned nothing to review."));

      const split = splitRefusal(text);
      setProposed(split.note);
      setRefusal(split.refusal);
    } catch (e) {
      // An error's own message is printed as it came, never looked up.
      setError(e instanceof Error ? e.message : ui("Could not revise the note."));
    } finally {
      setBusy(false);
    }
  };

  const apply = () => {
    if (!nextNote || !canApply) return;
    onApply(nextNote, note);
    onOpenChange(false);
  };

  const reviewing = nextNote !== null && nextNote !== undefined;

  return (
    <DialogContent className="max-w-3xl max-h-[85vh] overflow-hidden flex flex-col">
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2">
          <Sparkles className="w-4 h-4" />
          {isOmission ? ui("Add this to the note") : ui("Correct this section")}
          {reviewing && !unchanged && (
            <span className="text-xs font-normal text-muted-foreground">
              <span className="text-success">+{added}</span>{" "}
              <span className="text-destructive">-{removed}</span> {ui("lines")}
            </span>
          )}
        </DialogTitle>
      </DialogHeader>

      <div className="space-y-3 overflow-y-auto">
        {/* The finding, restated, so the clinician is not working from memory. */}
        <div className="rounded-md border border-border bg-muted/40 p-3 space-y-1">
          <p className="text-sm break-words">{finding.statement}</p>
          {finding.quote && (
            <p className="text-xs text-muted-foreground italic break-words">
              {ui("Source says: “{quote}”", { quote: finding.quote })}
            </p>
          )}
        </div>

        {headings.length > 0 && (
          <div className="space-y-1.5">
            <Label htmlFor="revision-scope">
              {isOmission ? ui("Add it to") : ui("Section to change")}
            </Label>
            <select
              id="revision-scope"
              disabled={busy}
              className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              value={scope}
              onChange={(e) => {
                setScope(e.target.value);
                setProposed(null);
              }}
            >
              {/* Only headings this note actually has. Offering one it does
                  not would invent structure rather than fill it in. */}
              {headings.map((heading) => (
                <option key={heading} value={heading}>
                  {heading}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="revision-instruction">
            {isOmission ? ui("Line to add") : ui("What should change")}
          </Label>
          <Textarea
            id="revision-instruction"
            disabled={busy}
            rows={3}
            value={instruction}
            onChange={(e) => {
              setInstruction(e.target.value);
              if (!isOmission) setProposed(null);
            }}
          />
          {/* The instruction itself is left as written: it is the request sent
              to the model (or, for an omission, the source's own words), and
              the clinician edits it before anything is sent. */}
          {isOmission && (
            <p className="text-xs text-muted-foreground">
              {ui("Inserted exactly as written — no model is asked to place it, so what you see below is what will be applied.")}
            </p>
          )}
        </div>

        {error && <p className="text-sm text-destructive break-words">{error}</p>}

        {stale && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-destructive" />
            <p>
              {ui("The note changed while this revision was being prepared, so it no longer describes what is on screen. Nothing was applied. Ask for it again.")}
            </p>
          </div>
        )}

        {refusal && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
            <p>
              <span className="font-medium">{ui("Not applied:")}</span> {refusal}
            </p>
          </div>
        )}

        <RevisionConfirmation state={review} />

        {reviewing && strayed.length > 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
            <p>
              {ui("This also changes {sections}, which you did not ask for. Read those parts of the diff before accepting.", { sections: strayed.join(", ") })}
            </p>
          </div>
        )}

        {reviewing &&
          (unchanged ? (
            <p className="text-sm text-muted-foreground">
              {ui("The revision came back identical to the current note. Nothing to apply.")}
            </p>
          ) : (
            <div>
              <p className="text-xs text-muted-foreground mb-1.5">
                {touched.length > 0
                  ? ui("Changes in: {sections}", { sections: touched.join(", ") })
                  : ui("Changes outside the note's headings")}
              </p>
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
            </div>
          ))}
      </div>

      <DialogFooter>
        {!isOmission && !aiConsented && (
          <p className="text-xs text-muted-foreground" role="status">{ui("Record the patient's consent before sending a transcript to the AI service.")}</p>
        )}
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {ui("Cancel")}
        </Button>
        {!isOmission && (
          <Button variant="outline" onClick={requestRevision} disabled={busy || !instruction.trim() || !aiConsented}>
            {busy ? (
              <Loader2 className="w-4 h-4 mr-1 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4 mr-1" />
            )}
            {proposed === null ? ui("Propose a revision") : ui("Propose again")}
          </Button>
        )}
        <Button variant="medical" disabled={!canApply} onClick={apply}>
          {isOmission ? ui("Insert") : ui("Accept revision")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

/**
 * The instruction the dialog opens with.
 *
 * Seeded, not fixed. It describes the change in the clinician's terms and can
 * be rewritten before anything is sent — the alternative, a hidden prompt
 * assembled from the finding, would make the request something they cannot read
 * before approving it.
 *
 * For an omission it is not an instruction at all but the line to insert, taken
 * from the quote so what reaches the note is the source's own words rather than
 * a summary of them.
 */
function seedInstruction(finding: ReviewFinding | null): string {
  if (!finding) return "";
  if (finding.kind === "omission") return finding.quote || finding.statement;
  if (finding.kind === "contradicted") {
    return `The note says “${finding.statement}”, which a source contradicts. Correct it to match the source, or remove it if the source does not support it.`;
  }
  return `No source supports “${finding.statement}”. Remove it, or rewrite it to say only what the sources support.`;
}

/** Which section the correction is aimed at, before the clinician changes it. */
function defaultScope(finding: ReviewFinding | null, headings: readonly string[]): string {
  if (headings.length === 0) return "";
  if (!finding) return headings[0]!;
  // The model reports a SOAP role; the note's headings may be anything. Match
  // by name where it lines up and fall back to the first heading rather than
  // guessing a mapping that would silently aim at the wrong section.
  const named = headings.find((h) => h.toLowerCase().startsWith(finding.section.slice(0, 4)));
  return named ?? headings[0]!;
}

function scopedInstruction(instruction: string, scope: string): string {
  if (!scope) return instruction;
  return `${instruction}\n\nChange only the ${scope} section. Return every other section exactly as it is.`;
}
