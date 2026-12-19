import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useEffect, useMemo, useRef, useState } from "react";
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
import { compareRevisionNumbers } from "@/lib/noteRefineNumbers";
import { straySections } from "@/lib/noteRefineScope";
import { extractSoapNote, gatewayErrorMessage } from "@/lib/scribe";
import type { NoteFormat, NoteLength } from "@/lib/noteStyle";
import type { TemplateSection } from "@/types/medical";
import { preserveLockedSections, revisionChunks, selectRevision } from '@/lib/noteRevision';
import { VoiceEditCommand } from './VoiceEditCommand';
import type { IntakeSelection } from '@/lib/connectedWorkflows';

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
  intakeSelection?: IntakeSelection | null;
  appointmentId?: string | null;
  intakeNoteId?: string | null;
  /**
   * The patient's consent for AI processing is in place for this visit. Asked of
   * the caller rather than assumed: a resumed visit starts without it.
   */
  aiConsented: boolean;
  onApply: (note: string) => void;
  lockedSections?: readonly string[];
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
  intakeSelection,
  appointmentId,
  intakeNoteId,
  aiConsented,
  onApply,
  lockedSections = [],
}: NoteRefineDialogProps) {
  const ui = useUiTranslation();
  const [instruction, setInstruction] = useState("");
  const [scope, setScope] = useState<string>(WHOLE_NOTE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposed, setProposed] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<Set<number>>(new Set());
  const [commandBusy, setCommandBusy] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const identity = JSON.stringify([note, transcript, patientId, sections, lockedSections, intakeSelection, appointmentId, intakeNoteId]);
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const generation = useRef(0);
  const [proposalIdentity, setProposalIdentity] = useState<string | null>(null);
  useEffect(() => { if (!open) { generation.current++; setVoiceEnabled(false); } }, [open]);
  useEffect(() => () => { generation.current++; }, []);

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
    setVoiceEnabled(false);
    setAccepted(new Set());
    setProposalIdentity(null);
    generation.current++;
  };

  const close = (next: boolean) => {
    if (!next && commandBusy) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const handleRefine = async () => {
    if (!instruction.trim() || busy || commandBusy || !aiConsented) return;
    const requestIdentity = identity;
    const requestGeneration = ++generation.current;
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
          intakeSelection,
          appointmentId,
          intakeNoteId,
          aiConsent: aiConsented,
        },
      });
      if (invokeError) throw invokeError;
      if (requestGeneration !== generation.current) return;
      if (currentIdentity.current !== requestIdentity) throw new Error('The note or source changed. Request a new revision.');

      const text = extractSoapNote(data);
      if (!text) throw new Error("The service returned nothing to review.");

      // The refusal is lifted out before the text is shown, so it cannot be
      // mistaken for — or filed as — part of the clinical record.
      const split = splitRefusal(text);
      // Scope is enforced as well as requested: preserve exact original bytes.
      const locks = [...new Set([...lockedSections, ...(section ? headings.filter(h => h !== section) : [])])];
      const protectedNote = preserveLockedSections(note, split.note, headings, locks);
      setProposed(protectedNote);
      setProposalIdentity(requestIdentity);
      setAccepted(new Set(revisionChunks(note, protectedNote).flatMap((chunk, i) => chunk.changed ? [i] : [])));
      setRefusal(split.refusal);
    } catch (e) {
      if (requestGeneration !== generation.current) return;
      // The server's own wording where there is one — "no section titled ..."
      // tells a clinician what to do; "Could not revise the note" does not.
      setError(gatewayErrorMessage(e, "Could not revise the note."));
    } finally {
      if (requestGeneration === generation.current) setBusy(false);
    }
  };

  const ops = proposed !== null ? diffLines(note, proposed) : [];
  const { added, removed } = diffStat(ops);
  const unchanged = proposed !== null && added === 0 && removed === 0;
  const strayed = proposed !== null ? straySections(note, proposed, headings, section) : [];
  const chunks = proposed === null ? [] : revisionChunks(note, proposed);
  const selectedRevision = selectRevision(chunks, accepted);
  const numberCheck = useMemo(
    () => (proposed !== null ? compareRevisionNumbers(note, selectedRevision, transcript) : { dropped: [], addedUnverified: [] }),
    [note, proposed, selectedRevision, transcript],
  );
  const stale = proposalIdentity !== null && proposalIdentity !== identity;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="w-4 h-4" />
            {ui(proposed === null ? "Revise this note" : "Review the revision")}
            {proposed !== null && !unchanged && (
              <span className="text-xs font-normal text-muted-foreground">
                <span className="text-success">+{added}</span>{" "}
                <span className="text-destructive">-{removed}</span> {ui("lines")}</span>
            )}
          </DialogTitle>
        </DialogHeader>

        {proposed === null ? (
          <div className="space-y-3 overflow-y-auto">
            {scopable && (
              <div className="space-y-1.5">
                <Label htmlFor="refine-scope" className="text-xs">{ui("What to revise")}</Label>
                <Select value={scope} onValueChange={setScope}>
                  <SelectTrigger id="refine-scope">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={WHOLE_NOTE}>{ui("The whole note")}</SelectItem>
                    {headings.map((heading) => (
                      <SelectItem key={heading} value={heading} disabled={lockedSections.includes(heading)}>
                        {heading}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {section && (
                  <p className="text-xs text-muted-foreground">{ui('Other sections are context only and will be kept exactly unchanged.')}</p>
                )}
              </div>
            )}
            <Textarea
              autoFocus
              rows={3}
              maxLength={1000}
              disabled={busy || commandBusy}
              placeholder={ui("Describe the revision you want.")}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
            />
            {instruction.length > 1000 && <p role="alert">{ui('Editing commands must be at most 1000 characters.')}</p>}
            {lockedSections.length > 0 && <p className="text-xs">{ui('Locked sections: {sections}', { sections: lockedSections.join(', ') })}</p>}
            {patientId && !busy && <>
              <Button type="button" size="sm" variant="outline" disabled={commandBusy} onClick={() => setVoiceEnabled(!voiceEnabled)}>{ui('Voice editing command')}</Button>
              {open && voiceEnabled && <VoiceEditCommand key={patientId} patientId={patientId} onText={setInstruction} onBusy={setCommandBusy} />}
            </>}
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
              <p className="text-xs text-muted-foreground">{ui("No transcript is stored for this note, so the revision can only work with what the note already says — it cannot add anything from the encounter.")}</p>
            )}
            {!aiConsented && <p className="text-sm text-muted-foreground" role="status">{ui("Record the patient's consent before sending a transcript to the AI service.")}</p>}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        ) : (
          <div className="space-y-3 overflow-y-auto">
            {stale && <p role="alert" className="text-destructive">{ui('The note or source changed. Request a new revision.')}</p>}
            <div className="space-y-2">{chunks.map((chunk, i) => chunk.changed && <label key={i} className="flex gap-2 rounded border p-2 text-xs">
              <input type="checkbox" checked={accepted.has(i)} onChange={e => setAccepted(previous => { const next = new Set(previous); if (e.target.checked) next.add(i); else next.delete(i); return next; })} />
              <span><span className="block line-through whitespace-pre-wrap">{chunk.before.join('\n')}</span><span className="block whitespace-pre-wrap">{chunk.after.join('\n') || ui('(Remove this text)')}</span></span>
            </label>)}</div>
            {refusal && (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                <p>
                  <span className="font-medium">{ui("Not applied:")}</span> {refusal}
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
                  {ui('Requested section: {section}. Other changed sections: {others}. Review them before applying.', { section: section ?? '', others: strayed.join(', ') })}
                </p>
              </div>
            )}
            {(numberCheck.dropped.length > 0 || numberCheck.addedUnverified.length > 0) && (
              <div role="alert" className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs space-y-1">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                <div className="space-y-1">
                  <p className="font-medium">{ui('Numeric dose or measurement check:')}</p>
                  {numberCheck.dropped.length > 0 && (
                    <p>
                      {ui('Removed from original note:')} <span translate="no">{numberCheck.dropped.join(', ')}</span>
                    </p>
                  )}
                  {numberCheck.addedUnverified.length > 0 && (
                    <p>
                      {ui('Added and not found in note or transcript:')} <span translate="no">{numberCheck.addedUnverified.join(', ')}</span>
                    </p>
                  )}
                </div>
              </div>
            )}
            {unchanged ? (
              <p className="text-sm text-muted-foreground">{ui("The revision came back identical to the current note. Nothing to apply.")}</p>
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
          {proposed !== null && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {proposed === null ? (
            <>
              <Button variant="outline" disabled={commandBusy} onClick={() => close(false)}>{ui("Cancel")}</Button>
              <Button variant="medical" onClick={handleRefine} disabled={busy || commandBusy || !aiConsented || !instruction.trim() || instruction.length > 1000 || (section !== null && lockedSections.includes(section))}>
                {busy ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Sparkles className="w-4 h-4 mr-1" />}{ui("Revise")}</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => { setProposed(null); setRefusal(null); }}>{ui("Back")}</Button>
              <Button variant="outline" onClick={() => close(false)}>{ui("Discard")}</Button>
              <Button
                variant="medical"
                disabled={unchanged || stale || selectedRevision === note}
                onClick={() => {
                  if (stale) return;
                  try { onApply(preserveLockedSections(note, selectedRevision, headings, [...new Set([...lockedSections, ...(section ? headings.filter(h => h !== section) : [])])])); close(false); }
                  catch (e) { setError(gatewayErrorMessage(e, 'Cannot apply this revision')); }
                }}
              >{ui("Apply revision")}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
