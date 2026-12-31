import {unsavedWork} from '@/lib/unsavedWork';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, CheckCircle2, ChevronRight, Clock, FileText, Link2, Mic, RefreshCw, Radio,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { ClinicalCommitmentsPanel } from './ClinicalCommitmentsPanel';
import { PromiseSweep } from './PromiseSweep';
import { VisitAccounts } from './VisitAccounts';
import { ContinuityReview } from './ContinuityReview';
import { ReferralAttention } from './ReferralAttention';
import { OpenLetterDrafts } from './OpenLetterDrafts';
import { DueTaskReminders } from './DueTaskReminders';
import { DocumentReviewInbox } from './DocumentReviewInbox';
import { DocumentIntakeWorkspace } from './DocumentIntakeWorkspace';
import { PatientConversationInbox } from './PatientConversationInbox';
import { ExpectedResultsPanel } from './ExpectedResultsPanel';
import { CorrectionResolutionPanel } from './CorrectionResolutionPanel';
import { TeamHandoffPanel } from './TeamHandoffPanel';
import { ClinicActionInbox } from './ClinicActionInbox';
import { ResultChecks } from './ResultChecks';
import { ResultFollowthroughPanel } from './ResultFollowthroughPanel';
import { clinicToday, formatClinicTime } from "@/lib/clinicTime";
import { useFinishDay, sourceLabel, type FinishDaySourceState } from "@/hooks/useFinishDay";
import { useUiTranslation } from '@/hooks/useUiTranslation';
import {
  applyFinishDayFilters, DEFAULT_FINISH_DAY_FILTERS, ENCOUNTER_STAGES,
  STAGE_ACTIONS, STAGE_HINTS, STAGE_LABELS,
  type EncounterStage, type FinishDayEncounter, type FinishDayFilters,
} from "@/lib/finishDay";

/**
 * Finish my day: every encounter that is not finished, and the one thing each
 * needs next.
 *
 * WHAT THIS SCREEN IS FOR
 *
 * A solo clinician has nobody else to notice that a visit was never
 * documented, that a recording was interrupted, that autosaved edits were
 * never reconciled, or that a signed note never reached the EMR. Each of those
 * is invisible on the screen where it happened, and none of them announce
 * themselves.
 *
 * "NOTHING OUTSTANDING" IS A CLAIM, AND IT IS ONLY MADE WHEN IT IS TRUE
 *
 * It is the sentence a clinician acts on by going home. It is shown only when
 * every source was read AND every source was read to the end. A failed query
 * shows what failed; an exhausted page shows that there is more behind it.
 * Neither is ever allowed to fall through to a clean day — a screen that
 * certifies a day it did not check is worse than no screen at all.
 *
 * It also says what it covers. This screen knows about documentation and the
 * EMR handoff ledger. It does not know about referrals, results to review, or
 * anything else a clinician owes at the end of a day, and it does not imply it.
 *
 * OPENING A ROW DOES NOTHING BUT OPEN IT
 *
 * No row signs a note, discards audio, completes an encounter or confirms an
 * export. Every action here is navigation to the screen where a person does
 * the work.
 *
 * The one write is separate from opening a row: an expired recording — audio
 * the retention purge removed, which nothing in the product can bring back or
 * discard — has an "Acknowledge" button of its own. It records that the
 * clinician knows, once, and the row goes.
 */

interface DayCloseoutViewProps {
  onOpenNote: (noteId: string) => void;
  onStartEncounter: (appointmentId: string, patientId: string | null) => void;
  /** Where a loose recording goes: the patient's chart, which offers recovery. */
  onOpenPatient?: (patientId: string) => void;
  /** An unsaved letter draft. Opening it does not save or send the letter. */
  onOpenLetter?: (kind: 'referral_letter' | 'work_note', patientId: string, draftId: string) => void;
  /** Held by the parent so they survive opening a note and coming back. */
  filters?: FinishDayFilters;
  onFiltersChange?: (next: FinishDayFilters) => void;
}

const STAGE_ICONS: Record<EncounterStage, typeof FileText> = {
  "recording-active": Radio,
  "recording-recoverable": Mic,
  "needs-link": Link2,
  "draft-unreconciled": FileText,
  "not-documented": FileText,
  "not-signed": FileText,
  "not-in-emr": FileText,
  "recording-empty": Mic,
  "recording-expired": Mic,
};

export function DayCloseoutView({
  onOpenNote,
  onStartEncounter,
  onOpenPatient,
  onOpenLetter,
  filters: controlledFilters,
  onFiltersChange,
}: DayCloseoutViewProps) {
  const ui = useUiTranslation();
  const day = useMemo(() => clinicToday(), []);
  const [fax,setFax]=useState<{id:string}>();
  const [ownFilters, setOwnFilters] = useState<FinishDayFilters>(DEFAULT_FINISH_DAY_FILTERS);
  const filters = controlledFilters ?? ownFilters;
  const setFilters = onFiltersChange ?? setOwnFilters;

  const { encounters, sources, loading, allSourcesRead, complete, reload, loadMore, acknowledgeExpired } =
    useFinishDay(day);
  const [acknowledgeFailed, setAcknowledgeFailed] = useState(false);

  const visible = useMemo(
    () => (encounters ? applyFinishDayFilters(encounters, filters) : []),
    [encounters, filters],
  );

  const today = visible.filter((e) => !e.carriedOver);
  const carried = visible.filter((e) => e.carriedOver);
  const failures = sources.filter((s) => s.error);
  const truncated = sources.filter((s) => !s.error && !s.complete);

  const open = useCallback(
    (encounter: FinishDayEncounter) => {
      // Navigation only. Nothing here signs, discards, completes or confirms.
      if (encounter.noteId) return onOpenNote(encounter.noteId);
      if (encounter.appointmentId) {
        return onStartEncounter(encounter.appointmentId, encounter.patientId);
      }
      if (encounter.patientId && onOpenPatient) return onOpenPatient(encounter.patientId);
    },
    [onOpenNote, onOpenPatient, onStartEncounter],
  );

  const acknowledge = useCallback(
    async (encounter: FinishDayEncounter) => {
      setAcknowledgeFailed(false);
      const saved = await acknowledgeExpired(encounter.expiredRecordingIds);
      if (!saved) setAcknowledgeFailed(true);
    },
    [acknowledgeExpired],
  );

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="p-4 md:p-6 border-b border-border flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{ui("Finish my day")}</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {ui("Encounters that are not finished, as of")} {formatClinicTime(day, "EEEE, MMMM d")}.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={reload} disabled={loading}>
          <RefreshCw className="w-4 h-4 mr-2" />
          {ui("Refresh")}
        </Button>
      </div>

      <div className="p-4 md:p-6 space-y-4">
        <ClinicActionInbox daily onOpenPatient={onOpenPatient} onOpenNote={onOpenNote}/>
        <VisitAccounts onOpenNote={onOpenNote} onOpenPatient={onOpenPatient}/>
        <ContinuityReview onOpenPatient={onOpenPatient} onOpenFax={id=>void unsavedWork.request(()=>setFax({id}))}/>
        <PromiseSweep onOpenNote={onOpenNote}/>
        <ScopeNote sources={sources} loading={loading} />

        {loading && <p className="text-sm text-muted-foreground">{ui("Checking the day\u2026")}</p>}

        {!loading && failures.length > 0 && (
          <Card className="border-destructive/40">
            <CardHeader className="flex flex-row items-center gap-2 space-y-0">
              <AlertTriangle className="w-5 h-5 text-destructive" />
              <CardTitle className="text-base">{ui("The day could not be checked")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <ul className="text-sm text-muted-foreground list-disc pl-5">
                {failures.map((s) => (
                  <li key={s.name}>{s.error}</li>
                ))}
              </ul>
              <p className="text-sm text-muted-foreground">
                {ui("Nothing here has been ruled out. Do not treat this as a clear day.")}
              </p>
              <Button variant="outline" size="sm" onClick={reload}>
                {ui("Try again")}
              </Button>
            </CardContent>
          </Card>
        )}

        {!loading && failures.length === 0 && encounters && (
          <>
            <Filters
              filters={filters}
              onChange={setFilters}
              encounters={encounters}
            />

            {visible.length === 0 && (
              <Card>
                <CardContent className="flex items-start gap-3 py-6">
                  <CheckCircle2
                    className={cn("w-5 h-5 mt-0.5", complete ? "text-success" : "text-muted-foreground")}
                  />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-foreground">
                      {encounters.length > 0
                        ? ui("Nothing matches these filters")
                        : complete
                          ? ui("Documentation caught up")
                          : ui("Nothing outstanding in what was checked")}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {encounters.length > 0 ? (
                        ui("Other encounters are still outstanding under a different filter.")
                      ) : complete ? (
                        <>
                          {ui("Every visit has a note, every note is signed, every signed note is confirmed in the EMR, and no recording or autosaved edit is waiting.")}
                        </>
                      ) : (
                        ui("Some lists were cut short by a page limit, so there may be older items behind them.")
                      )}
                    </p>
                    {encounters.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        {ui("This covers documentation and EMR handoffs checked by this screen. It is not a check of everything you owe today — referrals, results, messages and unsaved letters are elsewhere.")}
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            )}

            <ReferralAttention onOpenPatient={onOpenPatient} />
            <OpenLetterDrafts onOpenDraft={onOpenLetter} />

            {acknowledgeFailed && (
              <p role="alert" className="text-sm text-destructive">
                {ui("The acknowledgement could not be saved. Try again.")}
              </p>
            )}

            {today.length > 0 && (
              <EncounterGroup
                title={ui("Today")}
                encounters={today}
                onOpen={open}
                onAcknowledge={acknowledge}
              />
            )}

            {carried.length > 0 && (
              <EncounterGroup
                title={ui("Carried over from earlier days")}
                encounters={carried}
                onOpen={open}
                onAcknowledge={acknowledge}
              />
            )}

            {truncated.length > 0 && (
              <Card className="border-warning/40">
                <CardContent className="flex items-start gap-3 py-4">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                  <div className="space-y-2">
                    <p className="text-sm">
                      {ui("This list is cut short. {sources} reached the page limit, so older items may not be shown.", {
                        sources: truncated.map((s) => ui(sourceLabel(s.name))).join(", "),
                      })}
                    </p>
                    <Button variant="outline" size="sm" onClick={loadMore}>
                      {ui("Load more")}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}
          </>
        )}

        {!loading && failures.length === 0 && !allSourcesRead && !encounters && (
          <p className="text-sm text-muted-foreground">{ui("Sign in to check the day.")}</p>
        )}
        <DueTaskReminders onOpenNote={onOpenNote} />
        <DocumentReviewInbox />
        <DocumentIntakeWorkspace fax={fax}/>
        <PatientConversationInbox />
        <CorrectionResolutionPanel />
        <details className="rounded border p-4"><summary>{ui('Expected results register')}</summary><ExpectedResultsPanel /></details>
        <TeamHandoffPanel />
        <ResultChecks onOpenPatient={onOpenPatient} />
        <details className="rounded border p-4"><summary className="cursor-pointer font-medium">{ui("Results follow-up worklist")}</summary><div className="pt-4"><ResultFollowthroughPanel /></div></details>
        <ClinicalCommitmentsPanel onOpenNote={onOpenNote} onOpenPatient={onOpenPatient} />
      </div>
    </div>
  );
}

function ScopeNote({ sources, loading }: { sources: FinishDaySourceState[]; loading: boolean }) {
  const ui = useUiTranslation();
  if (loading || sources.length === 0) return null;
  const read = sources.filter((s) => !s.error).map((s) => ui(sourceLabel(s.name)));
  return (
    <p className="text-xs text-muted-foreground">
      {ui("Checked {sources}. Times are in the clinic’s timezone.", { sources: read.join(", ") })}
    </p>
  );
}

function Filters({
  filters,
  onChange,
  encounters,
}: {
  filters: FinishDayFilters;
  onChange: (next: FinishDayFilters) => void;
  encounters: FinishDayEncounter[];
}) {
  const ui = useUiTranslation();
  const stagesPresent = ENCOUNTER_STAGES.filter((s) => encounters.some((e) => e.stage === s));
  const whenOptions: Array<{ value: FinishDayFilters["when"]; label: string }> = [
    { value: "all", label: "Everything" },
    { value: "today", label: "Today" },
    { value: "carried-over", label: "Carried over" },
  ];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1" role="group" aria-label={ui("Filter by when")}>
        {whenOptions.map((option) => (
          <Button
            key={option.value}
            size="sm"
            variant={filters.when === option.value ? "medical" : "outline"}
            aria-pressed={filters.when === option.value}
            onClick={() => onChange({ ...filters, when: option.value })}
          >
            {ui(option.label)}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label={ui("Filter by what is unfinished")}>
        <Button
          size="sm"
          variant={filters.stage === "all" ? "medical" : "outline"}
          aria-pressed={filters.stage === "all"}
          onClick={() => onChange({ ...filters, stage: "all" })}
        >
          {ui("All stages")}
        </Button>
        {stagesPresent.map((stage) => (
          <Button
            key={stage}
            size="sm"
            variant={filters.stage === stage ? "medical" : "outline"}
            aria-pressed={filters.stage === stage}
            onClick={() => onChange({ ...filters, stage })}
          >
            {ui(STAGE_LABELS[stage])} ({encounters.filter((e) => e.stage === stage).length})
          </Button>
        ))}
      </div>
    </div>
  );
}

/**
 * One group of encounters, navigable from the keyboard.
 *
 * A roving tabindex rather than a tab stop per row: at the end of a clinic day
 * this list can be long, and tabbing through forty rows to reach the one after
 * it is not navigation. Arrow keys move within the list, Home and End jump,
 * and Enter or Space opens — which is what a button does anyway, so nothing
 * has to be re-implemented.
 */
function EncounterGroup({
  title,
  encounters,
  onOpen,
  onAcknowledge,
}: {
  title: string;
  encounters: FinishDayEncounter[];
  onOpen: (encounter: FinishDayEncounter) => void;
  onAcknowledge: (encounter: FinishDayEncounter) => void;
}) {
  const ui = useUiTranslation();
  const [focused, setFocused] = useState(0);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    // A row disappearing under the cursor — because its work was finished —
    // must not leave focus pointing past the end of the list.
    if (focused > encounters.length - 1) setFocused(Math.max(0, encounters.length - 1));
  }, [encounters.length, focused]);

  const move = (next: number) => {
    const clamped = Math.max(0, Math.min(encounters.length - 1, next));
    setFocused(clamped);
    refs.current[clamped]?.focus();
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle as="h2" className="text-base">
          {title} <span className="text-muted-foreground font-normal">({encounters.length})</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <ul
          className="divide-y divide-border"
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") { event.preventDefault(); move(focused + 1); }
            else if (event.key === "ArrowUp") { event.preventDefault(); move(focused - 1); }
            else if (event.key === "Home") { event.preventDefault(); move(0); }
            else if (event.key === "End") { event.preventDefault(); move(encounters.length - 1); }
          }}
        >
          {encounters.map((encounter, index) => (
            <li key={encounter.key} className="flex items-start">
              <div className="min-w-0 flex-1">
                <EncounterRow
                  encounter={encounter}
                  tabIndex={index === focused ? 0 : -1}
                  rowRef={(node) => { refs.current[index] = node; }}
                  onFocus={() => setFocused(index)}
                  onOpen={() => onOpen(encounter)}
                />
              </div>
              {encounter.expiredRecordingIds.length > 0 && (
                // Beside the row, not inside it: a button in a button is not
                // valid, and opening a row must stay free of side effects.
                <div className="shrink-0 py-3 pr-6">
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={ui("Acknowledge the expired recording for {name}", { name: encounter.patientName })}
                    onClick={() => onAcknowledge(encounter)}
                  >
                    {ui("Acknowledge")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

interface EncounterRowProps {
  encounter: FinishDayEncounter;
  tabIndex: number;
  onFocus: () => void;
  onOpen: () => void;
  /**
   * Not called `ref`: React strips that from a function component's props, so
   * the callback silently never ran and the arrow keys moved nothing.
   */
  rowRef?: (node: HTMLButtonElement | null) => void;
}

function EncounterRow({ encounter, tabIndex, onFocus, onOpen, rowRef }: EncounterRowProps) {
  const ui = useUiTranslation();
  const Icon = STAGE_ICONS[encounter.stage];
  const action = ui(STAGE_ACTIONS[encounter.stage]);

  // Named by what it shows, in the order a sighted clinician reads it: who,
  // what is left, when, and what happens on click. A shorter label would leave
  // the badges and times visible only, and a name without the visible text
  // fails WCAG 2.5.3 (label in name).
  return (
    <button
      ref={rowRef}
      type="button"
      tabIndex={tabIndex}
      onFocus={onFocus}
      onClick={onOpen}
      className="w-full flex items-start justify-between gap-3 px-6 py-3 text-left hover:bg-muted/50 focus:bg-muted/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="min-w-0 space-y-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Icon className="w-4 h-4 shrink-0 text-muted-foreground" />
          <span className="text-sm font-medium text-foreground truncate">
            {encounter.patientName}
          </span>
          <Badge variant="secondary" className="text-xs font-normal">{ui(STAGE_LABELS[encounter.stage])}</Badge>
          {encounter.walkIn && (
            <Badge variant="outline" className="text-xs font-normal">{ui("No appointment")}</Badge>
          )}
          {encounter.hadRejectedNote && (
            <Badge variant="outline" className="text-xs font-normal">{ui("Previous note rejected")}</Badge>
          )}
        </span>

        <span className="block text-xs text-muted-foreground">
          {ui("{time} · last activity {lastActivity}", {
            time: formatClinicTime(encounter.at, "EEE MMM d, h:mm a"),
            lastActivity: formatClinicTime(encounter.lastActivityAt, "MMM d, h:mm a"),
          })}
        </span>

        <span className="block text-xs">{ui(STAGE_HINTS[encounter.stage])}</span>

        {encounter.outstanding.length > 1 && (
          <span className="flex flex-wrap gap-1 pt-0.5">
            {encounter.outstanding.slice(1).map((stage) => (
              <Badge key={stage} variant="secondary" className="text-xs font-normal">
                {ui("also:")} {ui(STAGE_LABELS[stage])}
              </Badge>
            ))}
          </span>
        )}

        {encounter.recoveryExpiresAt && (
          <span className="flex items-center gap-1 text-xs text-warning-foreground">
            <Clock className="w-3 h-3" />
            {ui("Recoverable until")} {formatClinicTime(encounter.recoveryExpiresAt, "MMM d, h:mm a")}
            {encounter.recordedSeconds !== null && ` · ${Math.round(encounter.recordedSeconds / 60)} min captured`}
          </span>
        )}
      </span>

      <span className="flex items-center gap-2 shrink-0 pt-0.5">
        <span className="text-sm text-muted-foreground">{action}</span>
        <ChevronRight className="w-4 h-4 text-muted-foreground" />
      </span>
    </button>
  );
}
