import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ShieldCheck,
  ShieldAlert,
  Loader2,
  AlertTriangle,
  FileQuestion,
  Check,
  ChevronDown,
  ChevronUp,
  Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api/client";
import {
  normalizeClaims,
  normalizeOmissions,
  checkEvidence,
  checkOmissions,
  isInconclusive,
  type GroundedClaim,
  type NoteOmission,
} from "@/lib/grounding";
import { composeSources, type NoteSupplement } from "@/lib/noteSupplement";
import { buildReviewSources, snapshotOf, snapshotStillCurrent } from "@/lib/reviewSources";
import {
  buildFindings,
  clearMark,
  markReviewed,
  marksAfterNoteEdit,
  reviewProgress,
  FINDING_LABELS,
  FINDING_MEANING,
  type ReviewFinding,
  type ReviewMark,
} from "@/lib/reviewFindings";
import { SourcePassage } from "./SourcePassage";
import type { ReactNode } from 'react';
import { FindingRevisionDialog } from "./FindingRevisionDialog";
import type { GroundingCheckpoint } from '@/lib/groundingCheckpoint';
import type { IntakeSelection } from '@/lib/connectedWorkflows';
import { apiPost } from '@/lib/api/client';
import {focusedFindings,nextUnreviewed,type ReviewFocus} from '@/lib/reviewFocus';

/**
 * Review with sources: every finding next to the passage it rests on, and the
 * one action that resolves it.
 *
 * This began as a list of assertions the check was unhappy with. The list was
 * true and nearly unusable: to act on a row a clinician had to remember what it
 * said, scroll to the transcript, find the passage, decide, scroll back, and
 * edit — for each row, holding a clinical judgement in their head across three
 * screens. The information was all present and none of it was connected.
 *
 * So each finding now carries where it came from and what can be done about it.
 * Four things hold that together, and each is a rule about not overclaiming:
 *
 * PROVENANCE IS DERIVED, NOT BELIEVED. The model names the source it used and
 * this ignores that answer, looking for the quote in each stored document
 * instead. The two disagree exactly when it matters — a claim marked as coming
 * from the transcript whose words are only in the chart, or a fact the
 * clinician dictated an hour after the visit being read back as something the
 * patient said.
 *
 * NOTHING IS HIGHLIGHTED THAT CANNOT BE PLACED. A quote in two places gets a
 * stepper, not a confident marker on the first one. A wrong highlight is worse
 * than none: it sends someone to verify a line against a passage that was never
 * its source, and it looks like it worked.
 *
 * A RESULT DESCRIBES ONE VERSION OF ONE NOTE. Every check is bound to the
 * patient, the encounter, the note text and the exact set of sources, and a
 * reply that arrives after any of those moved is discarded rather than
 * rendered. The panel used to clear its state when the props changed, which did
 * nothing about a request that left before an edit and returned after it — that
 * reply lands in an empty panel and reads as a fresh, correct result for a note
 * it never saw.
 *
 * WHAT A PERSON DID IS NOT WHAT THE CHECK CONCLUDED. "No issues were flagged"
 * is a statement about a model's reading. "You have been through all three" is
 * a statement about a clinician. They are reported separately, always, because
 * merging them is how a panel ends up implying a note was checked by someone
 * when it was not.
 *
 * It still never blocks signing. It runs on a model's reading of a transcript,
 * so it can miss a real problem and flag a correct paraphrase; gating a
 * signature on it would give it an authority it has not earned and turn a model
 * outage into a documentation outage.
 */

type CheckStatus = "not-checked" | "checking" | "checked" | "failed";

interface NoteGroundingPanelProps {
  /** The encounter transcript as stored. Composed with supplements internally. */
  transcript: string;
  /** The generated note, as shown to the clinician. */
  note: string;
  /**
   * Chart material that was available to the generator — allergies,
   * medications, active problems. Content traced here is correct even though
   * it was never said aloud.
   */
  chartContext?: string;
  /** Names the patient in the PHI disclosure the server records before sending. */
  patientId?: string | null;
  intakeSelection?: IntakeSelection | null;
  appointmentId?: string | null;
  intakeNoteId?: string | null;
  /**
   * Consent for AI processing is in place for this visit. The check sends the
   * transcript, so it is refused here rather than left to a 403 — and a resumed
   * visit starts without it.
   */
  aiConsented: boolean;
  /** Post-visit dictation. Only accepted findings become sources. */
  supplements?: readonly NoteSupplement[];
  /** The note or encounter this review belongs to, so two visits never share one. */
  encounterId?: string | null;
  encounterAt?: Date | null;
  /** Who recorded the supplements, for their provenance line. */
  clinicianName?: string | null;
  /** The note's own headings. Corrections are offered only where these exist. */
  headings?: readonly string[];
  noteLanguage?: string | null;
  /** Applies a corrected note. Absent means the panel is read-only. */
  onApplyNote?: (next: string) => void;
  /** A signed note: review and sources stay, corrections do not. */
  readOnly?: boolean;
  /** Selects the passage in the note editor, so "Show in note" can go somewhere. */
  onRevealInNote?: (range: { start: number; end: number }) => void;
  renderAudioLink?: (sourceText: string, quote: string) => ReactNode;
  initialCheckpoint?: GroundingCheckpoint | null;
  onCheckpoint?: (checkpoint: GroundingCheckpoint | null) => void;
}

export function NoteGroundingPanel({
  transcript,
  note,
  chartContext,
  patientId,
  intakeSelection,
  appointmentId,
  intakeNoteId,
  aiConsented,
  supplements,
  encounterId,
  encounterAt,
  clinicianName,
  headings = [],
  noteLanguage = null,
  onApplyNote,
  readOnly = false,
  onRevealInNote,
  renderAudioLink,
  initialCheckpoint,
  onCheckpoint,
}: NoteGroundingPanelProps) {
  const ui = useUiTranslation();
  const { toast } = useToast();

  const [status, setStatus] = useState<CheckStatus>("not-checked");
  const [claims, setClaims] = useState<GroundedClaim[] | null>(null);
  const [omissions, setOmissions] = useState<NoteOmission[]>([]);
  const [inconclusive, setInconclusive] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [discarded, setDiscarded] = useState(false);

  /** The note the current result was computed against. */
  const [checkedNote, setCheckedNote] = useState<string | null>(null);

  const [marks, setMarks] = useState<ReadonlyMap<string, ReviewMark>>(new Map());
  const [activeIndex, setActiveIndex] = useState(0);
  const [reviewFocus,setReviewFocus]=useState<ReviewFocus>('all');
  const [openFinding, setOpenFinding] = useState<string | null>(null);
  const [occurrences, setOccurrences] = useState<Record<string, number>>({});
  const [revising, setRevising] = useState<ReviewFinding | null>(null);
  /**
   * The last accepted revision, as both halves.
   *
   * `to` is what Undo restores. `from` is what the revision produced, and it is
   * there to make the button disappear the moment the note stops being that:
   * a clinician who accepts a revision and then types would otherwise have an
   * Undo that silently discards what they just wrote, which is a worse loss
   * than the one Undo exists to prevent.
   */
  const [undoState, setUndoState] = useState<{ from: string; to: string } | null>(null);

  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  /** Rising token: only the newest request may write state. */
  const request = useRef(0);
  const intakeScope=JSON.stringify([patientId,appointmentId,intakeSelection,intakeNoteId]);
  type IntakeContext={intakeId:string;submittedAt:string;answers:Record<string,string>};
  const [intakeState,setIntakeState]=useState<{scope:string;context:IntakeContext|null;error:string}|null>(null);
  const needsIntake=Boolean(intakeSelection||intakeNoteId);
  const intakeContext=intakeState?.scope===intakeScope?intakeState.context:null;
  const intakeReady=!needsIntake || (intakeState?.scope===intakeScope && !intakeState.error);
  const [intakeRetry,setIntakeRetry]=useState(0);
  useEffect(()=>{
    let live=true;
    if(!needsIntake || !patientId)return;
    setIntakeState(null);
    void apiPost<{context:IntakeContext|null}>(`/clinical/connected/intake/${intakeNoteId?'note-context':'context'}`,{
      patientId,...(intakeNoteId?{noteId:intakeNoteId}:{selection:intakeSelection}),
    }).then(result=>{if(live)setIntakeState({scope:intakeScope,context:result.data?.context ?? null,error:result.error?.message ?? (!result.data?'Patient report could not be loaded.':'')});}).catch(()=>{if(live)setIntakeState({scope:intakeScope,context:null,error:'Patient report could not be loaded.'});});
    return ()=>{live=false;};
  // The stable scope includes the complete selection and account-bound parent identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[intakeScope,intakeRetry]);

  const sources = useMemo(
    () =>
      buildReviewSources({
        intake:intakeContext,
        transcript,
        chart: chartContext,
        supplements,
        encounterAt,
        clinicianName,
      }),
    [transcript, chartContext, supplements, encounterAt, clinicianName, intakeContext],
  );

  /** What the model is sent: transcript plus accepted additions, labelled. */
  const composed = useMemo(
    () => composeSources(transcript, supplements ?? []),
    [transcript, supplements],
  );

  const snapshot = useMemo(
    () => snapshotOf({ patientId, encounterId, note, sources }),
    [patientId, encounterId, note, sources],
  );
  /**
   * The same snapshot without the note.
   *
   * A note edit makes a result stale — worth saying, not worth discarding,
   * because most findings are about lines the clinician did not touch. A
   * different patient or a replaced transcript is a different document
   * entirely, and keeping anything from the old one on screen would be the
   * most dangerous thing this panel could do.
   */
  const identity = useMemo(
    () => snapshotOf({ patientId, encounterId, note: "", sources }),
    [patientId, encounterId, sources],
  );
  const sourceKey = JSON.stringify([patientId, encounterId, sources.map(source => [source.id, source.text])]);
  const checkpointCallback = useRef(onCheckpoint); checkpointCallback.current = onCheckpoint;
  const savedCheckpoint = useRef(initialCheckpoint); savedCheckpoint.current = initialCheckpoint;
  const skipCheckpoint = useRef(false);

  /**
   * The current snapshot, readable from a callback that has already closed over
   * stale props.
   *
   * runCheck is created during a render and captures `note` as it was then. If
   * it compared the reply against that captured value it would compare the old
   * note with the old note, agree with itself, and accept a result describing
   * text the clinician has since changed — the exact failure the snapshot
   * exists to prevent, dressed up as the guard against it.
   *
   * Assigned during render rather than in an effect on purpose: a promise
   * settling is a microtask and can run before passive effects have flushed,
   * which would leave the ref one render behind at the only moment it is read.
   */
  const snapshotNow = useRef(snapshot);
  snapshotNow.current = snapshot;

  const reset = useCallback(() => {
    request.current += 1;
    setStatus("not-checked");
    setClaims(null);
    setOmissions([]);
    setInconclusive(false);
    setFailure(null);
    setDiscarded(false);
    setCheckedNote(null);
    setMarks(new Map());
    setActiveIndex(0);
    setOpenFinding(null);
    setOccurrences({});
    setUndoState(null);
  }, []);

  useEffect(() => {
    reset();
    skipCheckpoint.current = true;
    const checkpoint = savedCheckpoint.current;
    if (checkpoint?.sourceKey === sourceKey) {
      setStatus('checked'); setClaims(checkpoint.claims); setOmissions(checkpoint.omissions);
      setInconclusive(checkpoint.inconclusive); setCheckedNote(checkpoint.checkedNote);
      setMarks(checkpoint.checkedNote === note ? new Map(checkpoint.marks) : marksAfterNoteEdit(new Map(checkpoint.marks), note));
    }
  // Source content, not just its length, binds restored review work.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity, sourceKey, reset]);
  useEffect(() => {
    if (skipCheckpoint.current) { skipCheckpoint.current = false; return; }
    checkpointCallback.current?.(claims && checkedNote !== null ? { sourceKey, checkedNote, claims, omissions, inconclusive, marks: [...marks] } : null);
  }, [sourceKey, checkedNote, claims, omissions, inconclusive, marks]);

  /**
   * A note edit invalidates what it touched, and only that.
   *
   * The marks are pruned rather than cleared: a clinician who read three
   * findings and corrected one has still read the other two, and throwing that
   * away on every keystroke would make the panel unusable on exactly the notes
   * it is useful on. `marksAfterNoteEdit` keeps a mark only while the line it
   * was set on is still in the note.
   */
  useEffect(() => {
    if (checkedNote === null || checkedNote === note) return;
    setMarks((prev) => marksAfterNoteEdit(prev, note));
  }, [note, checkedNote]);

  const findings = useMemo(
    () => (claims ? buildFindings(claims, omissions, sources, note) : []),
    [claims, omissions, sources, note],
  );

  const stale = checkedNote !== null && checkedNote !== note;
  const progress = reviewProgress(findings, marks);
  const visibleFindings=focusedFindings(findings,marks,reviewFocus);
  const visibleIndex=Math.min(activeIndex,Math.max(0,visibleFindings.length-1));
  const nextOpen=nextUnreviewed(visibleFindings,marks,visibleIndex);
  const focusOptions=[['all',ui('All findings')],['open',ui('Not yet reviewed')],['contradicted',ui('Contradictions')],['omission',ui('Possible omissions')],['unsupported',ui('Unsupported statements')],['intake',ui('Patient attribution')]] as const;

  const runCheck = async () => {
    if (!aiConsented || !intakeReady) return;
    if (!composed.trim() || !note.trim()) {
      toast({
        title: ui("Nothing to check"),
        description: ui("A transcript and a generated note are both needed."),
        variant: "destructive",
      });
      return;
    }

    const token = ++request.current;
    const requestedUnder = snapshot;
    // Whether there is a previous result to fall back to, so a discarded reply
    // returns the panel to what it was showing rather than emptying it.
    const hadResult = claims !== null;
    setStatus("checking");
    setFailure(null);
    setDiscarded(false);

    try {
      const { data, error } = await api.functions.invoke("verify-note-grounding", {
        body: {
          transcript: composed,
          note,
          chartContext: chartContext ?? "",
          patientId: patientId ?? null,
          ...(intakeSelection?{intakeSelection,appointmentId}:{}),
          ...(intakeNoteId?{intakeNoteId}:{}),
          // This check sends the transcript, so it carries the same consent
          // flag as generation. The flag only asserts the caller knows that;
          // the control is the server's lookup against the append-only
          // patient_ai_consent_events for this patientId, which is why the id
          // above is not optional in practice.
          aiConsent: aiConsented,
        },
      });
      if (error) throw error;

      // Two guards, and both are needed. The token drops a reply that a newer
      // request has already superseded; the snapshot drops one whose inputs
      // moved underneath it, which a token alone cannot see.
      if (token !== request.current) return;
      if (!snapshotStillCurrent(requestedUnder, snapshotNow.current)) {
        // Back to the previous result, marked stale, rather than to an empty
        // panel. The earlier findings still describe lines the clinician has
        // not touched, and hiding them because a LATER request was discarded
        // would lose work to a failure that produced nothing.
        setStatus(hadResult ? "checked" : "not-checked");
        setDiscarded(true);
        return;
      }

      const parsed = normalizeClaims(data);
      setInconclusive(isInconclusive(data, note, parsed));
      setClaims(checkEvidence(parsed, { transcript: composed, chart: chartContext ?? "", intake:intakeContext?.answers }));
      // Omissions are checked against the transcript and accepted additions
      // alone. The chart is already in the record, so its content being absent
      // from this note is not an omission.
      setOmissions(checkOmissions(normalizeOmissions(data), composed));
      setCheckedNote(note);
      setActiveIndex(0);
      setStatus("checked");
    } catch (e) {
      if (token !== request.current) return;
      // The findings and the marks are left exactly as they were. A failed
      // re-check is not evidence that the previous result was wrong, and
      // wiping a clinician's review because a model call timed out would make
      // the outage worse than the problem.
      setStatus("failed");
      setFailure(e instanceof Error ? e.message : "Could not check the note against its sources.");
    }
  };

  const focusFinding = (index: number) => {
    const clamped = Math.max(0, Math.min(index, visibleFindings.length - 1));
    setActiveIndex(clamped);
    setOpenFinding(visibleFindings[clamped]?.id ?? null);
    rowRefs.current[clamped]?.focus();
  };

  const onRowKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusFinding(index + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusFinding(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusFinding(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusFinding(visibleFindings.length - 1);
    }
  };

  const applyRevision = (next: string, previous: string) => {
    onApplyNote?.(next);
    setUndoState({ from: next, to: previous });
    toast({
      title: ui("Revision applied"),
      description: ui("The note was updated. Undo is offered until you edit it yourself."),
    });
  };

  const undo = () => {
    if (!undoState) return;
    onApplyNote?.(undoState.to);
    setUndoState(null);
  };

  /** Only while the note is still exactly what the revision produced. */
  const canUndo = undoState !== null && undoState.from === note;

  const canCorrect = Boolean(onApplyNote) && !readOnly;
  const showFindings = status !== "not-checked" && claims !== null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          {showFindings && (findings.length > 0 || inconclusive) ? (
            <ShieldAlert className="w-4 h-4 text-destructive" />
          ) : (
            <ShieldCheck className="w-4 h-4 text-muted-foreground" />
          )}{ui("Review with sources")}</CardTitle>
      </CardHeader>

      <CardContent className="space-y-3">
        {needsIntake && <div className="rounded border p-2 text-sm"><p>{ui(intakeReady&&!intakeContext?'No pre-visit intake context was attached to this note.':'Patient report is checked as a separate source. Patient-reported claims still require attribution review; they are not confirmed clinical findings.')}</p>
          {!intakeReady && <p role="status">{ui('Patient report is not ready for checking.')}</p>}
          {intakeState?.scope===intakeScope && intakeState.error && <p role="alert">{ui(intakeState.error)}</p>}
          <Button variant="outline" onClick={()=>setIntakeRetry(v=>v+1)}>{ui('Reload patient report')}</Button>
        </div>}
        {status === "not-checked" && !discarded && (
          <p className="text-sm text-muted-foreground">{ui("Checks note assertions against the transcript, chart sources and later dictation. Advisory only; read the note yourself.")}</p>
        )}

        {discarded && (
          <p className="text-sm text-amber-700 dark:text-amber-400 flex items-start gap-1.5">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{ui("The note changed during the check. The result was discarded; check the current version again.")}</p>
        )}

        {status === "checking" && (
          <p className="text-sm text-muted-foreground flex items-center gap-1.5">
            <Loader2 className="w-4 h-4 animate-spin" />
            {ui('Checking {count} sources…', { count: sources.length })}
          </p>
        )}

        {status === "failed" && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm space-y-1">
            <p className="font-medium flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />{ui("The check could not be completed.")}</p>
            <p className="text-muted-foreground break-words">{failure}</p>
            <p className="text-muted-foreground">
              {/* The point worth making when the model is unavailable: this was
                  never the thing that made the note safe. */}{ui("The note is unchanged. Review it yourself; previously reviewed findings remain below.")}</p>
          </div>
        )}

        {stale && showFindings && (
          <p className="text-sm text-amber-700 dark:text-amber-400 flex items-start gap-1.5">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{ui("These findings describe an earlier version. Check the current note again.")}</p>
        )}

        {showFindings && inconclusive && !stale && (
          <p className="text-sm text-amber-700 dark:text-amber-400 flex items-start gap-1.5">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{ui("Check inconclusive — nothing usable came back for this note. Read it yourself.")}</p>
        )}

        {showFindings && !inconclusive && findings.length === 0 && !stale && (
          <p className="text-sm text-muted-foreground flex items-start gap-1.5">
            <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0" />
            {ui('No issues flagged across {assertions} assertions and {sources} sources. This does not establish correctness.', { assertions: claims?.length ?? 0, sources: sources.length })}
          </p>
        )}

        {findings.length > 0 && (
          <>
            <div className="flex flex-wrap gap-2 items-center">
              <label>{ui('Review focus')} <select className="rounded border bg-background p-2" value={reviewFocus} onChange={e=>{setReviewFocus(e.target.value as ReviewFocus);setActiveIndex(0);setOpenFinding(null);}}>
                {focusOptions.map(([key,label])=><option key={key} value={key}>{label} ({focusedFindings(findings,marks,key).length})</option>)}
              </select></label>
              <Button variant="outline" size="sm" disabled={nextOpen===null} onClick={()=>{if(nextOpen!==null)focusFinding(nextOpen);}}>{ui('Next unreviewed finding')}</Button>
            </div>
            <p className="text-xs text-muted-foreground">{ui('Filters hide findings, not risks. Review the whole note; no automated check establishes correctness.')}</p>
            {!visibleFindings.length&&<p role="status">{ui('No findings in this filter. Other findings may remain.')}</p>}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge
                variant="outline"
                className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30"
              >
                {progress.open} {ui("to review")}</Badge>
              {progress.reviewed > 0 && (
                // Deliberately its own badge and its own words. What a person
                // read is not what the check concluded, and one number
                // covering both would let a clinician's own work read as the
                // model's endorsement.
                <Badge variant="outline" className="bg-muted text-muted-foreground border-border">
                  {progress.reviewed} {ui("marked reviewed by you")}</Badge>
              )}
              <span className="text-muted-foreground">{ui("of {total} findings", { total: progress.total })}</span>

              <div className="ml-auto flex items-center gap-1">
                <span className="text-xs text-muted-foreground">
                  {ui("{current} of {total}", { current: visibleFindings.length?visibleIndex + 1:0, total: visibleFindings.length })}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2"
                  disabled={visibleIndex === 0}
                  onClick={() => focusFinding(visibleIndex - 1)}
                >{ui("Previous finding")}</Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2"
                  disabled={visibleIndex >= visibleFindings.length - 1}
                  onClick={() => focusFinding(visibleIndex + 1)}
                >{ui("Next finding")}</Button>
              </div>
            </div>

            <ul className="space-y-2">
              {visibleFindings.map((finding, index) => {
                const expanded = openFinding === finding.id;
                const reviewed = marks.has(finding.id);
                const changedSinceCheck =
                  stale && finding.kind !== "omission" && finding.inNote.status === "unlocated";

                return (
                  <li
                    key={finding.id}
                    className="rounded-md border border-border bg-muted/40 overflow-hidden"
                  >
                    <button
                      type="button"
                      ref={(node) => {
                        rowRefs.current[index] = node;
                      }}
                      tabIndex={index === visibleIndex ? 0 : -1}
                      aria-expanded={expanded}
                      onKeyDown={(e) => onRowKeyDown(e, index)}
                      onClick={() => {
                        setActiveIndex(index);
                        setOpenFinding(expanded ? null : finding.id);
                      }}
                      className="w-full text-left p-3 flex items-start gap-2 hover:bg-muted/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {finding.kind === "contradicted" ? (
                        <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                      ) : (
                        <FileQuestion className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      )}
                      <span className="min-w-0 space-y-1 flex-1">
                        <span className="block text-sm text-foreground break-words">
                          {finding.statement}
                        </span>
                        <span className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant="outline"
                            className={
                              finding.kind === "contradicted"
                                ? "bg-destructive/10 text-destructive border-destructive/30"
                                : "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30"
                            }
                          >
                            {FINDING_LABELS[finding.kind]}
                          </Badge>
                          {finding.kind !== "omission" && (
                            <span className="text-xs text-muted-foreground capitalize">
                              {finding.section}
                            </span>
                          )}
                          {reviewed && (
                            <Badge
                              variant="outline"
                              className="bg-muted text-muted-foreground border-border gap-1"
                            >
                              <Check className="w-3 h-3" />{ui("Reviewed by you")}</Badge>
                          )}
                          {changedSinceCheck && (
                            <span className="text-xs text-muted-foreground">{ui("This line is no longer in the note")}</span>
                          )}
                        </span>
                      </span>
                      {expanded ? (
                        <ChevronUp className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                      )}
                    </button>

                    {expanded && (
                      <div className="px-3 pb-3 space-y-2 border-t border-border pt-3">
                        <p className="text-xs text-muted-foreground">{FINDING_MEANING[finding.kind]}</p>

                        <SourcePassage
                          renderAudioLink={renderAudioLink}
                          match={finding.source}
                          sources={sources}
                          quote={finding.quote}
                          citationFailed={finding.citationFailed}
                          occurrence={occurrences[finding.id] ?? 0}
                          onOccurrenceChange={(next) =>
                            setOccurrences((prev) => ({ ...prev, [finding.id]: next }))
                          }
                        />

                        <div className="flex flex-wrap gap-2">
                          {finding.inNote.status === "located" && onRevealInNote && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                const located = finding.inNote as {
                                  status: "located";
                                  range: { start: number; end: number };
                                };
                                onRevealInNote(located.range);
                              }}
                            >{ui("Show in note")}</Button>
                          )}
                          {finding.inNote.status === "ambiguous" && (
                            <span className="text-xs text-muted-foreground self-center">{ui("This line appears more than once in the note, so it is not shown — find it yourself before changing it.")}</span>
                          )}

                          {canCorrect && headings.length > 0 && (
                            <Button variant="outline" size="sm" onClick={() => setRevising(finding)}>
                              {finding.kind === "omission" ? ui("Add to the note") : ui("Correct this")}
                            </Button>
                          )}

                          <Button
                            variant={reviewed ? "ghost" : "outline"}
                            size="sm"
                            onClick={() =>
                              setMarks((prev) =>
                                reviewed ? clearMark(prev, finding.id) : markReviewed(prev, finding),
                              )
                            }
                          >
                            {ui(reviewed ? "Mark unresolved" : "Mark reviewed")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {readOnly && showFindings && findings.length > 0 && (
          <p className="text-xs text-muted-foreground">{ui("This note is signed, so nothing here can change it. A correction goes in an addendum.")}</p>
        )}

        {!aiConsented && (
          <p className="text-xs text-muted-foreground" role="status">{ui("Record the patient's consent before sending a transcript to the AI service.")}</p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={runCheck} disabled={status === "checking" || !aiConsented || !intakeReady}>
            {status === "checking" ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />{ui("Checking")}</>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4 mr-2" />
                {ui(claims ? "Check again" : "Check note")}
              </>
            )}
          </Button>

          {canUndo && canCorrect && (
            <Button variant="ghost" size="sm" onClick={undo}>
              <Undo2 className="w-4 h-4 mr-2" />{ui("Undo the last revision")}</Button>
          )}
        </div>
      </CardContent>

      <FindingRevisionDialog
        key={JSON.stringify([patientId, intakeNoteId, appointmentId, intakeSelection])}
        open={revising !== null}
        onOpenChange={(next) => !next && setRevising(null)}
        finding={revising}
        note={note}
        sources={composed}
        headings={headings}
        noteLanguage={noteLanguage}
        patientId={patientId ?? null}
        intakeSelection={intakeSelection}
        appointmentId={appointmentId}
        intakeNoteId={intakeNoteId}
        aiConsented={aiConsented}
        onApply={applyRevision}
      />
    </Card>
  );
}
