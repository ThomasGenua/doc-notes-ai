import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Loader2, Mic, MicOff, Sparkles } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import { useRevisionReview } from '@/hooks/useRevisionReview';
import { RevisionConfirmation } from './RevisionReview';
import { diffLines, diffStat } from "@/lib/diff";
import { extractSoapNote } from "@/lib/scribe";
import { changedSections } from "@/lib/noteRefineScope";
import {
  SUPPLEMENT_KINDS, SUPPLEMENT_KIND_LABELS, guessKind, proposalIsStale, splitContradictions,
  type SupplementKind,
} from "@/lib/noteSupplement";

/**
 * Adding post-visit dictation to a draft note.
 *
 * The clinician remembers the examination they did not narrate, or the result
 * that arrived after the patient left. Before this, the choices were to retype
 * the note or to re-record — and re-recording replaces the transcript of a
 * consultation that has already happened, losing the encounter to gain a
 * sentence.
 *
 * WHAT THIS SCREEN IS ACTUALLY FOR
 *
 * Not the recording. The recording is the easy half. This exists to make the
 * clinician say which of two things they just dictated, because the two are
 * indistinguishable by voice and must never be treated alike:
 *
 *   "chest is clear, no added sounds"     — a clinical fact
 *   "move the differential into the plan" — an instruction about the document
 *
 * A fact may become a claim in the note and is kept as a source the grounding
 * check reads. An instruction steers the edit and is never evidence for
 * anything — otherwise "say the chest was clear" becomes proof that the chest
 * was clear, and the grounding check confirms the note against the request to
 * write it.
 *
 * `guessKind` seeds the control and decides nothing. The classification is the
 * clinician's, and it is the one thing on this screen they cannot skip.
 *
 * WHAT IS WRITTEN, AND WHEN
 *
 * The row is written when the dictation is recorded, not when it is accepted.
 * A supplement that was dictated and then discarded stays on the record with
 * `applied_at` null, so "I dictated that and it did not take" has an answer.
 * Accepting stamps `applied_at`; nothing else about the row may change, and
 * the database enforces that.
 *
 * Signed notes are refused here and refused again in the database. A signed
 * note takes an addendum, which records a reason and leaves the signed text
 * intact.
 */

interface DictationSupplementDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The saved note this dictation belongs to. Absent, the dialog cannot open. */
  noteId: string | null;
  patientId: string | null;
  /** The note as it stands in the editor. */
  note: string;
  /** What the note was written from. Travels with the request as a source. */
  transcript?: string;
  /** The note's headings, so the dictation can be aimed at one. */
  headings?: readonly string[];
  noteLanguage?: string | null;
  /**
   * The patient has AI processing consent on file. Both the transcription and
   * the edit it feeds are sent to the AI service, and the server refuses either
   * for a patient without it — so the dialog does not offer them, rather than
   * recording a dictation that can only fail.
   */
  aiConsented?: boolean;
  onApply: (note: string) => void;
}

type Stage = "capture" | "review";

/** The note as a whole. A sentinel, because Radix rejects an empty item value. */
const WHOLE_NOTE = "__whole_note__";

export function DictationSupplementDialog(props: DictationSupplementDialogProps) {
  const {user} = useAuth();
  if (!props.open) return null;
  return <DictationBody key={JSON.stringify([user?.id, props.patientId, props.noteId])} {...props} owner={user?.id} />;
}

function DictationBody({
  owner,
  open,
  onOpenChange,
  noteId,
  patientId,
  note,
  transcript,
  headings = [],
  noteLanguage = null,
  aiConsented = false,
  onApply,
}: DictationSupplementDialogProps & {owner?: string}) {
  const ui = useUiTranslation();
  const [stage, setStage] = useState<Stage>("capture");
  const [body, setBody] = useState("");
  /** Null until the clinician has been shown a guess and left it or changed it. */
  const [kind, setKind] = useState<SupplementKind>("finding");
  const [section, setSection] = useState<string>(WHOLE_NOTE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposed, setProposed] = useState<string | null>(null);
  const [contradictions, setContradictions] = useState<string[]>([]);
  /** The note as it was when the request left, so a moved note is detectable. */
  const [noteWhenRequested, setNoteWhenRequested] = useState<string>("");
  /** The section the request was aimed at, as sent. */
  const [sectionWhenRequested, setSectionWhenRequested] = useState<string | null>(null);
  /** The row written at record time; stamped applied_at on accept. */
  const [recorded, setRecorded] = useState<{id:string; identity:string} | null>(null);
  const [sentAgainst, setSentAgainst] = useState('');
  const [accepting, setAccepting] = useState(false);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);

  const {
    isListening, transcript: dictated, interimTranscript, isSupported,
    isTranscribing, error: dictationError, toggleListening, clearTranscript,
  } = useVoiceDictation({ patientId, aiConsent: aiConsented });

  // Dictation lands in the box the clinician can correct, never straight into
  // the note. Transcription is wrong often enough that an uncorrected
  // supplement is a clinical risk of its own.
  useEffect(() => {
    if (!dictated) return;
    setBody((prev) => (prev ? `${prev.trimEnd()} ${dictated}` : dictated));
    clearTranscript();
  }, [dictated, clearTranscript]);

  // The guess follows the text while the clinician has not overridden it. Once
  // they touch the control it is theirs and this stops.
  const [kindTouched, setKindTouched] = useState(false);
  useEffect(() => {
    if (!kindTouched) setKind(guessKind(body));
  }, [body, kindTouched]);

  const reset = () => {
    setStage("capture");
    setBody("");
    setKind("finding");
    setKindTouched(false);
    setSection(WHOLE_NOTE);
    setProposed(null);
    setContradictions([]);
    setError(null);
    setBusy(false);
    generation.current++;
    setRecorded(null);
    setSentAgainst('');
    setNoteWhenRequested("");
    setSectionWhenRequested(null);
    if (isListening) toggleListening();
  };

  const close = (next: boolean) => {
    if (accepting && !next) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const targetSection = section === WHOLE_NOTE ? null : section;

  // A corrected dictation, reclassification or new section is a separate
  // record. A retry of the same request reuses the saved, unaccepted row.
  const identity = JSON.stringify([owner, patientId, noteId, body.trim(), kind, targetSection]);
  const context = JSON.stringify([identity, note, transcript, noteLanguage, headings, aiConsented]);
  const current = useRef(context);
  current.current = context;
  const generate = async () => {
    if (busy || isListening || isTranscribing || !body.trim() || !noteId || !owner || !aiConsented) return;
    const request = ++generation.current;
    setBusy(true);
    setError(null);
    try {
      // Recorded first. If the generation fails, or the clinician walks away,
      // what they dictated is still on the record — which is the point of
      // keeping it in its own table rather than in the note's transcript.
      let rowId = recorded?.identity === identity ? recorded.id : null;
      if (!rowId) {
        const { data, error: writeError } = await supabase
          .from("note_supplements")
          .insert({
            note_id: noteId,
            patient_id: patientId,
            physician_id: owner,
            body: body.trim(),
            kind,
            target_section: targetSection,
          })
          .select("id")
          .maybeSingle();
        if (writeError) throw new Error(writeError.message || "The dictation could not be recorded.");
        rowId = (data as { id: string } | null)?.id ?? null;
        if (request !== generation.current) return;
        if (!rowId) throw new Error(ui("The dictation could not be recorded."));
        setRecorded({id:rowId,identity});
      }

      if (current.current !== context) throw new Error(ui('The note or source changed. Request a new revision.'));
      const snapshot = note;
      const { data, error: invokeError } = await supabase.functions.invoke("apply-supplement", {
        body: {
          note: snapshot,
          transcript: transcript ?? "",
          supplement: { body: body.trim(), kind },
          section: targetSection,
          noteLanguage,
          patientId,
          aiConsent: true,
        },
      });
      if (request !== generation.current) return;
      if (invokeError) throw invokeError;

      const text = extractSoapNote(data);
      if (!text) throw new Error("The service returned nothing to review.");

      // Contradictions are lifted out before the text is shown, so a clash the
      // model noticed cannot be filed into the chart as clinical content.
      const split = splitContradictions(text);
      setProposed(split.note);
      setContradictions(split.contradictions);
      setSentAgainst(context);
      setNoteWhenRequested(snapshot);
      setSectionWhenRequested(targetSection);
      setStage("review");
    } catch (e) {
      if (request === generation.current) setError(e instanceof Error ? e.message : "Could not add the dictation.");
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };

  const ops = useMemo(
    () => (proposed !== null ? diffLines(noteWhenRequested, proposed) : []),
    [proposed, noteWhenRequested],
  );
  const { added, removed } = diffStat(ops);
  const unchanged = proposed !== null && added === 0 && removed === 0;
  // The note moved while the request was in flight. Applying now would discard
  // whatever was typed in between, and it would not show in the diff that was
  // approved — because that diff was computed against a note that is gone.
  const stale = proposed !== null && (proposalIsStale(noteWhenRequested, note) || sentAgainst !== context);
  const review = useRevisionReview(noteWhenRequested, stale ? null : proposed, transcript, kind === 'finding' ? body.trim() : null);
  const canApply = !!proposed?.trim() && !!recorded && recorded.identity === identity && !accepting &&
    !unchanged && !stale && aiConsented && review.confirmed;
  // Which sections the addition actually touched. The request asks the model to
  // leave every other section as it was; that is an instruction, not a guarantee,
  // and a dictated examination finding that also rewords the plan should not
  // reach the chart as a green line in a long diff. Named above the diff, the
  // way the Revise dialog names them (src/lib/noteRefineScope.ts).
  const touched = useMemo(
    () => (proposed !== null ? changedSections(noteWhenRequested, proposed, headings) : []),
    [proposed, noteWhenRequested, headings],
  );
  const strayed = sectionWhenRequested
    ? touched.filter((heading) => heading.toLowerCase() !== sectionWhenRequested.toLowerCase())
    : [];

  const accept = async () => {
    if (!canApply || !proposed || !recorded || !noteId || !owner) return;
    const request = ++generation.current;
    setAccepting(true);
    setError(null);
    try {
      const {data, error: stampError} = await supabase
        .from("note_supplements")
        .update({ applied_at: new Date().toISOString() })
        .eq("id", recorded.id)
        .eq("note_id", noteId)
        .eq("physician_id", owner)
        .select("id")
        .maybeSingle();
      if (request !== generation.current) return;
      if (stampError || data?.id !== recorded.id) {
        throw new Error(stampError?.message || ui('Could not confirm the saved dictation.'));
      }
    } catch (e) {
      if (request === generation.current) setError(
        "The dictation could not be marked as accepted, so nothing was applied to the note." +
          (e instanceof Error ? ` (${e.message})` : ""),
      );
      return;
    } finally {
      if (request === generation.current) setAccepting(false);
    }
    if (request !== generation.current || current.current !== context) return;
    onApply(proposed);
    close(false);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="w-4 h-4" />
            {ui(stage === "capture" ? "Add dictation to this note" : "Review the addition")}
            {stage === "review" && !unchanged && (
              <span className="text-xs font-normal text-muted-foreground">
                <span className="text-success">+{added}</span>{" "}
                <span className="text-destructive">-{removed}</span> {ui("lines")}</span>
            )}
          </DialogTitle>
        </DialogHeader>

        {stage === "capture" ? (
          <div className="space-y-4 overflow-y-auto">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="supplement-body">{ui("What do you want to add?")}</Label>
                {isSupported && (
                  <Button
                    type="button"
                    variant={isListening ? "destructive" : "outline"}
                    size="sm"
                    onClick={toggleListening}
                    disabled={busy || (!isListening && (!aiConsented || isTranscribing))}
                    className="gap-1"
                  >
                    {isListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    {isListening ? ui("Stop") : ui("Dictate")}
                  </Button>
                )}
              </div>
              <Textarea
                id="supplement-body"
                disabled={busy}
                autoFocus
                rows={4}
                placeholder={ui("Describe only findings or instructions you want documented.")}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
              {isListening && (
                <p className="text-xs text-muted-foreground">{ui("Listening.")} {interimTranscript || "…"}
                </p>
              )}
              {isTranscribing && <p className="text-xs text-muted-foreground" role="status">{ui("Transcribing recording…")}</p>}
              {dictationError && <p className="text-sm text-destructive" role="alert">{dictationError}</p>}
              {!aiConsented && (
                <p className="text-xs text-muted-foreground" role="status">{ui("Dictation is sent to the AI transcription service, which needs this patient's consent on file. Record it on their chart first.")}</p>
              )}
              <p className="text-xs text-muted-foreground">{ui("Dictation lands here first so you can correct it. Nothing reaches the note until you have read the change.")}</p>
            </div>

            <div className="space-y-2">
              <Label>{ui("Is this a finding or an instruction?")}</Label>
              <RadioGroup
                disabled={busy}
                value={kind}
                onValueChange={(next) => {
                  setKindTouched(true);
                  setKind(next as SupplementKind);
                }}
                className="gap-2"
              >
                {SUPPLEMENT_KINDS.map((option) => (
                  <div key={option} className="flex items-start gap-2 rounded-lg border border-border p-2">
                    <RadioGroupItem value={option} id={`supplement-kind-${option}`} className="mt-1" />
                    <Label htmlFor={`supplement-kind-${option}`} className="font-normal cursor-pointer">
                      <span className="font-medium">{SUPPLEMENT_KIND_LABELS[option].label}</span>
                      <span className="block text-xs text-muted-foreground">
                        {SUPPLEMENT_KIND_LABELS[option].hint}
                      </span>
                    </Label>
                  </div>
                ))}
              </RadioGroup>
            </div>

            {headings.length > 0 && (
              <div className="space-y-2">
                <Label htmlFor="supplement-section">{ui("Where should it go?")}</Label>
                <Select disabled={busy} value={section} onValueChange={setSection}>
                  <SelectTrigger id="supplement-section">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={WHOLE_NOTE}>{ui("Wherever it belongs")}</SelectItem>
                    {headings.map((heading) => (
                      <SelectItem key={heading} value={heading}>{heading}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {!transcript?.trim() && (
              <p className="text-xs text-muted-foreground">{ui("No transcript is stored for this note, so what you dictate is the only source for what is added.")}</p>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        ) : (
          <div className="space-y-3 overflow-y-auto">
            {contradictions.length > 0 && (
              // Above the diff, never inside the note. A clash between the
              // dictation and what the note already says is the one thing here
              // a clinician has to resolve themselves.
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                <div>
                  <p className="font-medium">{ui("This disagrees with what the note already says")}</p>
                  {contradictions.map((line, i) => (
                    <p key={i}>{line}</p>
                  ))}
                  <p className="text-muted-foreground">{ui("Nothing has been resolved for you. Apply it and edit, or go back.")}</p>
                </div>
              </div>
            )}

            {stale && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-destructive" />
                <p>{ui("The note changed while this was being prepared, so this addition describes a version that no longer exists. Go back and add it again.")}</p>
              </div>
            )}

            {strayed.length > 0 ? (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm" role="alert">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                <p>
                  {ui('Requested section: {section}. Other changed sections: {others}. Review them before applying.', { section: sectionWhenRequested ?? '', others: strayed.join(', ') })}
                </p>
              </div>
            ) : !sectionWhenRequested && touched.length > 0 ? (
              // Aimed at nowhere in particular, any section may legitimately
              // take it. Naming them still tells the clinician where to look,
              // and makes a second or third section stand out as a question.
              <p className="text-xs text-muted-foreground" role="status">
                {ui('Sections this changes: {sections}.', { sections: touched.join(', ') })}
              </p>
            ) : null}

            <RevisionConfirmation state={review} />
            {unchanged ? (
              <p className="text-sm text-muted-foreground">{ui("The note came back unchanged. Nothing to apply.")}</p>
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
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        )}

        <DialogFooter>
          {stage === "capture" ? (
            <>
              <Button variant="outline" onClick={() => close(false)}>{ui("Cancel")}</Button>
              <Button
                variant="medical"
                onClick={() => void generate()}
                disabled={busy || isListening || isTranscribing || !body.trim() || !noteId || !owner || !aiConsented}
              >
                {busy ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Sparkles className="w-4 h-4 mr-1" />}{ui("Add to the note")}</Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={accepting} onClick={() => { setError(null); setStage("capture"); setProposed(null); setContradictions([]); }}>{ui("Back")}</Button>
              <Button variant="outline" disabled={accepting} onClick={() => close(false)}>{ui("Discard")}</Button>
              <Button variant="medical" disabled={!canApply} onClick={() => void accept()}>{ui("Apply")}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
