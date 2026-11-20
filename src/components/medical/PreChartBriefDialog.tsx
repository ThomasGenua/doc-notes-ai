import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { AlertTriangle, ExternalLink, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import {apiPost} from '@/lib/api/client';
import {
  canOpenSource, describeAge, groupChanges, isCurrentRequest, parseVisitBrief, requestToken,
  type BriefSource, type VisitBrief,
} from "@/lib/visitBrief";

/**
 * What changed since the last visit, with every statement traceable.
 *
 * Two defects in the dialog this replaces, both of the kind that put the wrong
 * chart under the right name:
 *
 *   State was never reset when `appointmentId` changed. The callers render this
 *   conditionally, so it unmounts when the id is cleared — but not when it is
 *   swapped for another appointment. Opening patient B after patient A showed
 *   A's brief under B's name until the request came back.
 *
 *   A late response was applied whoever it was for. Generation is slow enough
 *   to switch patients through, and the previous patient's brief then landed
 *   in the current patient's dialog.
 *
 * Both are closed the same way: everything is keyed on a request token, and a
 * response is applied only if its token is still the latest.
 *
 * READ-ONLY. Nothing here writes to the chart. The route it calls records a
 * disclosure and caches its own output; it does not complete tasks, acknowledge
 * results, or touch a medication. Acting on what the brief shows means opening
 * the record it points at.
 */

interface PriorOption { id: string; scheduledAt: string; }

interface PreChartBriefDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appointmentId: string;
  patientName?: string;
  /** Opens a clinical note in place. Absent, note sources are shown as references only. */
  onOpenNote?: (noteId: string) => void;
}

type Status = "idle" | "loading" | "ready" | "failed";

import { formatClinicTime as formatRegimenRecordedAt } from '@/lib/clinicTime';
type Ui = ReturnType<typeof useUiTranslation>;

/**
 * The sentence the route requires for an empty change list. Shown once.
 * Compared in English against the brief text, which the model writes; shown
 * through ui().
 */
const NO_CHANGES = "No changes found in the available records.";

/** A source's record type, named. An unknown type is shown as it came. */
function sourceTypeLabel(type: string, ui: Ui): string {
  switch (type) {
    case "clinical-note": return ui("Clinical note");
    case "problem-list": return ui("Problem list");
    case "prescription": return ui("Prescription");
    case "lab-result": return ui("Result");
    case "task": return ui("Task");
    case "imported-document": return ui("Imported document");
    case "visit-intake": return ui('Reviewed pre-visit intake');
    case "referral": return ui('Referral updates');
    case "patient-message": return ui('Patient replies');
    default: return type;
  }
}

/** The coverage categories the route reports. An unknown one is shown as it came. */
function coverageCategory(category: string, ui: Ui): string {
  switch (category) {
    case "Problem list": return ui("Problem list");
    case "Prescriptions": return ui("Prescriptions");
    case "Results": return ui("Results");
    case "Tasks": return ui("Tasks");
    case "Imported documents and reports": return ui("Imported documents and reports");
    case "Previous encounter note": return ui("Previous encounter note");
    case "Records": return ui("Records");
    case 'Reviewed pre-visit intake': return ui('Reviewed pre-visit intake');
    case 'Referral updates': return ui('Referral updates');
    case 'Patient replies': return ui('Patient replies');
    default: return category;
  }
}

/** The reasons the route gives for a category it could not read. Anything else is shown as it came. */
function coverageReason(reason: string, ui: Ui): string {
  switch (reason) {
    case "Imported files are not read by this brief. Open the document itself.":
      return ui("Imported files are not read by this brief. Open the document itself.");
    case "No prior completed encounter is recorded.":
      return ui("No prior completed encounter is recorded.");
    default: return reason;
  }
}

export function PreChartBriefDialog({
  open, onOpenChange, appointmentId, patientName, onOpenNote,
}: PreChartBriefDialogProps) {
  const ui = useUiTranslation();
  const [brief, setBrief] = useState<VisitBrief | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [priorId, setPriorId] = useState<string | null>(null);
  const [priorOptions, setPriorOptions] = useState<PriorOption[]>([]);
  /** The token of the request whose answer is wanted. Anything else is dropped. */
  const latest = useRef<string>("");
  const sequence = useRef(0);

  // The reset. A new appointment is a new patient until proven otherwise, so
  // nothing from the previous one survives — not the brief, not the error,
  // not the chosen comparison. The token is bumped so that an in-flight
  // response for the old appointment is ignored when it lands.
  useEffect(() => {
    setBrief(null);
    setStatus("idle");
    setError(null);
    setPriorId(null);
    setPriorOptions([]);
    sequence.current += 1;
    latest.current = requestToken(appointmentId, sequence.current);
  }, [appointmentId]);

  const generate = useCallback(
    async (force: boolean, chosenPriorId: string | null) => {
      sequence.current += 1;
      const token = requestToken(appointmentId, sequence.current);
      latest.current = token;
      setStatus("loading");
      setError(null);

      try {
        const { data, error: invokeError } = await supabase.functions.invoke("pre-chart-brief", {
          body: { appointmentId, force, priorAppointmentId: chosenPriorId ?? undefined },
        });
        // Checked before anything is applied. The response may be for another
        // appointment, or for an earlier click on this one.
        if (!isCurrentRequest(token, latest.current)) return;

        if (invokeError) throw invokeError;
        if (data?.error) throw new Error(String(data.error));

        const parsed = parseVisitBrief(data);
        if (!parsed) throw new Error(ui("The brief came back in a form this screen cannot read."));
        setBrief(parsed);
        setStatus("ready");
      } catch (e) {
        if (!isCurrentRequest(token, latest.current)) return;
        // An error's own message is printed as it came, never looked up.
        setError(e instanceof Error ? e.message : ui("Could not generate the brief."));
        // The previous brief, if any, stays on screen — labelled with its age
        // and as outdated below. It is not cleared, because a clinician about
        // to walk in is better served by an old brief they know is old than by
        // nothing.
        setStatus("failed");
      }
    },
    [appointmentId, ui],
  );

  // Generate on open, once per appointment. Guarded on status rather than on
  // `brief` so a failed attempt is not retried in a loop on every render.
  useEffect(() => {
    if (open && status === "idle") void generate(false, null);
  }, [open, status, generate]);

  // Prior encounters the clinician may compare against instead. Loaded once
  // per appointment, and only THIS patient's: the list used to be the
  // clinician's last ten completed visits of anyone, and choosing another
  // patient's produced a brief that said "First visit" about a returning
  // patient. The route refuses such a choice as well (400); this list is the
  // convenience that keeps a clinician from making it.
  useEffect(() => {
    if (!open || !brief?.prior) return;
    let cancelled = false;
    void (async () => {
      const { data: current } = await supabase
        .from("appointments")
        .select("patient_id")
        .eq("id", appointmentId)
        .limit(1);
      const patientId = ((current as Array<{ patient_id: string | null }> | null) ?? [])[0]?.patient_id;
      if (cancelled) return;
      if (!patientId) {
        setPriorOptions([]);
        return;
      }
      const { data } = await supabase
        .from("appointments")
        .select("id, scheduled_at")
        .eq("patient_id", patientId)
        .eq("status", "completed")
        .lt("scheduled_at", brief.window.to ?? new Date().toISOString())
        .order("scheduled_at", { ascending: false })
        .limit(10);
      if (cancelled) return;
      setPriorOptions(
        ((data as Array<{ id: string; scheduled_at: string }>) ?? []).map((row) => ({
          id: row.id,
          scheduledAt: row.scheduled_at,
        })),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [open, appointmentId, brief?.prior, brief?.window.to]);

  const grouped = brief ? groupChanges(brief.changes, ui) : [];
  const showingOld = status === "failed" && brief !== null;
  const outdated = Boolean(brief?.stale) || showingOld;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            {patientName
              ? ui("What changed since the last visit — {name}", { name: patientName })
              : ui("What changed since the last visit")}
          </DialogTitle>
          <DialogDescription>
            {ui("Worked out from the records this system holds. Every line points at the record it came from. Nothing here changes the chart.")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 overflow-y-auto">
          {/* Comparison period, stated rather than implied. */}
          {brief && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>
                {brief.window.from
                  ? brief.window.to
                    ? ui("Comparing against the visit of {from} · up to {to}", {
                        from: brief.window.from.slice(0, 10),
                        to: brief.window.to.slice(0, 10),
                      })
                    : ui("Comparing against the visit of {date}", { date: brief.window.from.slice(0, 10) })
                  : brief.window.to
                    ? ui("First visit — no prior completed encounter is recorded · up to {to}", {
                        to: brief.window.to.slice(0, 10),
                      })
                    : ui("First visit — no prior completed encounter is recorded")}
              </span>
              {priorOptions.length > 1 && (
                <Select
                  value={priorId ?? brief.window.fromEncounterId ?? undefined}
                  onValueChange={(id) => {
                    setPriorId(id);
                    void generate(true, id);
                  }}
                >
                  <SelectTrigger className="h-7 w-auto text-xs" aria-label={ui("Compare against a different visit")}>
                    <SelectValue placeholder={ui("Compare against…")} />
                  </SelectTrigger>
                  <SelectContent>
                    {priorOptions.map((option) => (
                      <SelectItem key={option.id} value={option.id}>
                        {ui("Visit of {date}", { date: option.scheduledAt.slice(0, 10) })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}

          {/* Outdated: never labelled current after the chart moved. */}
          {brief && outdated && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
              <div className="space-y-1">
                <p className="font-medium">
                  {showingOld
                    ? ui("This is the previous brief — written {age}.", { age: describeAge(brief.generatedAt, new Date(), ui) })
                    : ui("This brief is out of date — written {age}.", { age: describeAge(brief.generatedAt, new Date(), ui) })}
                </p>
                <p>{showingOld ? ui("The refresh failed, so the older brief is shown. It may not reflect the chart.") : brief.staleReason}</p>
              </div>
            </div>
          )}

          {error && (
            <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </p>
          )}

          {status === "loading" && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-6">
              <Loader2 className="h-4 w-4 animate-spin" />
              {ui("Reading the records…")}
            </div>
          )}

          {brief && status !== "loading" && (
            <>
              <div className="rounded-md border bg-muted/40 p-3 text-sm leading-relaxed whitespace-pre-wrap">
                {brief.brief}
              </div>

              {brief.prior?.note && (
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium">
                    {ui("Previous visit’s assessment and plan ({date})", { date: brief.prior.scheduledAt.slice(0, 10) })}
                  </summary>
                  <div className="mt-2 space-y-1 rounded-md border p-3">
                    <p><span className="text-muted-foreground">{ui("Assessment:")}</span> {brief.prior.note.assessment ?? ui("not documented")}</p>
                    <p><span className="text-muted-foreground">{ui("Plan:")}</span> {brief.prior.note.plan ?? ui("not documented")}</p>
                    {onOpenNote && (
                      <Button variant="link" size="sm" className="h-auto p-0 gap-1" onClick={() => onOpenNote(brief.prior!.note!.id)}>
                        <ExternalLink className="w-3 h-3" /> {ui("Open the note")}
                      </Button>
                    )}
                  </div>
                </details>
              )}

              {grouped.length === 0 ? (
                // Named exactly. Not "nothing changed" — the records may simply
                // not hold it, and the coverage list below says what was looked at.
                // Skipped when the brief text above already is that sentence,
                // which is what the model is told to write for an empty list.
                brief.brief.trim() !== NO_CHANGES && (
                  <p className="text-sm text-muted-foreground">{ui("No changes found in the available records.")}</p>
                )
              ) : (
                grouped.map((group) => (
                  <div key={group.label} className="space-y-2">
                    <h4 className="text-sm font-semibold">{group.label}</h4>
                    {group.changes.map((change, i) => (
                      <details
                        key={`${change.kind}-${i}`}
                        className={cn(
                          "rounded-lg border p-2 text-sm",
                          change.conflict && "border-warning/60 bg-warning/10",
                        )}
                      >
                        <summary className="cursor-pointer">
                          {change.summary}
                          {change.conflict && <Badge variant="outline" className="ml-2">{ui("Needs your decision")}</Badge>}
                        </summary>
                        <ul className="mt-2 space-y-2">
                          {change.sources.map((source) => (
                            <SourceLine key={`${appointmentId}:${source.type}:${source.id}`} appointmentId={appointmentId} source={source} onOpenNote={onOpenNote} />
                          ))}
                        </ul>
                      </details>
                    ))}
                  </div>
                ))
              )}

              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">{ui("What was looked at")}</summary>
                <ul className="mt-1 space-y-0.5">
                  {brief.coverage.map((c) => (
                    <li key={c.category}>
                      {c.available
                        ? c.truncated
                          ? ui("{category}: read, but cut short by a limit — older entries were not compared", { category: coverageCategory(c.category, ui) })
                          : ui("{category}: read", { category: coverageCategory(c.category, ui) })
                        : c.reason
                          ? ui("{category}: not available — {reason}", { category: coverageCategory(c.category, ui), reason: coverageReason(c.reason, ui) })
                          : ui("{category}: not available — not held by this system", { category: coverageCategory(c.category, ui) })}
                      {c.available && c.reason && <> — {coverageReason(c.reason, ui)}</>}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}

          {status === "ready" && brief && !brief.changes.length && brief.coverage.length === 0 && (
            <p className="text-sm text-muted-foreground">{ui("No brief yet.")}</p>
          )}
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-muted-foreground">
            {brief?.generatedAt
              ? brief.cached
                ? ui("Cached {age}", { age: describeAge(brief.generatedAt, new Date(), ui) })
                : ui("Generated {age}", { age: describeAge(brief.generatedAt, new Date(), ui) })
              : ""}
          </span>
          <Button variant="outline" size="sm" onClick={() => void generate(true, priorId)} disabled={status === "loading"}>
            <RefreshCw className="h-4 w-4 mr-2" />
            {outdated ? ui("Regenerate now") : ui("Regenerate")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SourceLine({ source, onOpenNote,appointmentId }: { source: BriefSource; onOpenNote?: (noteId: string) => void;appointmentId:string }) {
  const ui = useUiTranslation();
  const [text,setText]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),active=useRef(true);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  async function open(){setBusy(true);setText('');setError('');const r=await apiPost<{text:string}>('/clinical/pre-chart-source',{appointmentId,sourceId:source.id,type:source.type});if(active.current){setBusy(false);if(r.error)setError(r.error.message);else setText(r.data?.text??'');}}
  // Separate facts about one record, each its own phrase, joined by a dot.
  const parts = [sourceTypeLabel(source.type, ui)];
  if (source.version !== null) parts.push(ui("version {version}", { version: source.version }));
  // The two dates are named, because they differ and the difference
  // matters: a result uploaded today can be a test from weeks ago.
  parts.push(
    source.clinicalDate
      ? ui("clinical date {date}", { date: source.clinicalDate.slice(0, 10) })
      : ui("clinical date not recorded"),
  );
  const history = source.type === "prescription-history";
  const recorded = new Date(source.recordedAt);
  parts.push(ui("recorded {date}", { date: history && Number.isFinite(recorded.getTime())
    ? formatRegimenRecordedAt(recorded,'yyyy-MM-dd HH:mm zzz') : source.recordedAt.slice(0,10) }));
  if (history) parts.push(source.recorder && source.recorder !== 'Recorder not available'
    ? ui('Recorded by {name}',{name:source.recorder}) : ui('Recorder not available'));
  parts.push(ui("ref {id}", { id: source.id.slice(0, 8) }));
  return (
    <li className="rounded bg-muted p-2 text-xs">
      {source.excerpt && <p className="whitespace-pre-wrap" translate="no">“{source.excerpt}”</p>}
      <p className="text-muted-foreground">{parts.join(" · ")}</p>
      {canOpenSource(source) && onOpenNote && (
        <Button variant="link" size="sm" className="h-auto p-0 gap-1" onClick={() => onOpenNote(source.id)}>
          <ExternalLink className="w-3 h-3" /> {ui("Open record")}
        </Button>
      )}
      {['imported-document','visit-intake','referral','patient-message'].includes(source.type)&&<Button variant="link" disabled={busy} onClick={()=>void open()}>{ui('Open current source')}</Button>}
      {error&&<p role="alert" lang="en">{error}</p>}{text&&<pre className="whitespace-pre-wrap max-h-80 overflow-auto" translate="no">{text}</pre>}
    </li>
  );
}
