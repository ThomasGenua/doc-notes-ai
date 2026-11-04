import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AlertCircle, CheckSquare, Loader2, Sparkles, Undo2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { api } from "@/lib/api/client";
import { toast } from "sonner";
import { SourcePassage } from "./SourcePassage";
import {
  dispositionLabel,
  dispositionReason,
  isProposable,
  verifyActions,
  TASK_TYPES,
  type Proposal,
  type RawAction,
  type TaskType,
} from "@/lib/followUpActions";
import {
  blockingIssue,
  blockingIssues,
  buildDrafts,
  editDraft,
  hasClinicianWork,
  selectable,
  selectedPayload,
  type Draft,
  type ExistingTask,
  type Priority,
} from "@/lib/followUpReview";
import { resolveTiming } from "@/lib/followUpDates";
import { possibleDuplicateCommitments } from '@/lib/possibleDuplicateCommitments';
import { formatUiCalendarDate } from "@/lib/clinicTime";
import type { ReviewSource } from "@/lib/sourceLocator";
import { useUiLanguage, useUiTranslation } from "@/hooks/useUiTranslation";

/**
 * Reviewing the follow-up actions a note documents, before any of them become
 * work.
 *
 * The screen is built around one refusal: nothing is created that the
 * clinician did not tick. Everything else — the classification, the verified
 * quote beside each row, the confirmation on a calculated date — exists to make
 * that tick an informed one rather than a formality, because a proposal that
 * arrives looking finished is one people approve without reading.
 *
 * WHAT A CREATED TASK MEANS, AND WHAT IT DOES NOT. It means somebody at this
 * clinic has to do something. It does not mean an order was placed, a referral
 * was sent, an appointment was booked, or the patient was contacted. Those
 * happen in their own workflows and this feature does not touch them; the
 * footer says so, in the dialog, where the decision is being made.
 */

interface FollowUpReviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  noteId: string;
  /** The version reviewed against. A selection is refused if this moves. */
  noteVersion: number;
  /** The note text proposals are extracted from and quotes are checked against. */
  noteText: string;
  patientId?: string | null;
  patientName: string;
  /** The day the encounter happened. Relative timing is resolved against it. */
  encounterDate: string;
  /** The patient has an active grant for AI processing of this encounter. */
  aiConsented: boolean;
  /** Lets the note view refresh its own list once tasks are created. */
  onTasksCreated?: () => void;
  /** The manual fallback, which stays available at every step. */
  onCreateManually: () => void;
  /** The editor holds changes that are not in the saved note being read. */
  hasUnsavedEdits?: boolean;
}

type Phase = "idle" | "extracting" | "reviewing" | "creating";

export function FollowUpReviewDialog({
  open,
  onOpenChange,
  noteId,
  noteVersion,
  noteText,
  patientId,
  patientName,
  encounterDate,
  aiConsented,
  onTasksCreated,
  onCreateManually,
  hasUnsavedEdits = false,
}: FollowUpReviewDialogProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [existing, setExisting] = useState<ExistingTask[] | null>(null);
  const [existingFailed, setExistingFailed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [staleNote, setStaleNote] = useState(false);
  const [occurrences, setOccurrences] = useState<Record<string, number>>({});

  /** The note version and text the current proposals were read from. */
  const reviewedRef = useRef<{ version: number; text: string } | null>(null);
  /** Discards a reply that a newer extraction has superseded. */
  const requestRef = useRef(0);
  /**
   * One key per selection, so a retry after a timeout replays rather than
   * creating the work twice. Regenerated only once a create actually
   * succeeds — a failed attempt must be retried under the SAME key, which is
   * the whole point of having one.
   */
  const idempotencyRef = useRef<string>(crypto.randomUUID());
  const ui = useUiTranslation();
  const interfaceLanguage = useUiLanguage();

  const noteSource: ReviewSource = {
    id: "note",
    kind: "chart",
    label: ui("This note"),
    text: noteText,
  };

  /** What this note has already produced. Read every time the dialog opens. */
  const loadExisting = useCallback(async () => {
    const { data, error: failure } = await api.rpc<ExistingTask[]>("note_follow_up_tasks", {
      p_note_id: noteId,
    });
    if (failure) {
      // Reported, not swallowed. A clinician who cannot see what already
      // exists is one about to create it again, and an empty list that means
      // "the read failed" is the most dangerous thing this dialog could show.
      // An empty reason still marks the read as failed; the banner supplies
      // the sentence, in the interface language, when the server gave none.
      setExistingFailed(failure.message || "");
      setExisting(null);
      return null;
    }
    setExistingFailed(null);
    const rows = Array.isArray(data) ? data : [];
    setExisting(rows);
    return rows;
  }, [noteId]);

  useEffect(() => {
    if (!open) return;
    void loadExisting();
  }, [open, loadExisting]);

  // The note changing under a review invalidates the proposals: every one of
  // them was read from text that no longer exists. The clinician's selections
  // and edits are kept on screen — losing that work would be a second penalty
  // for an edit they may have made deliberately — but nothing can be created
  // until they re-extract against the current text.
  useEffect(() => {
    const reviewed = reviewedRef.current;
    if (!reviewed) return;
    setStaleNote(reviewed.version !== noteVersion || reviewed.text !== noteText);
  }, [noteVersion, noteText]);

  const extract = async () => {
    if (!noteText.trim()) {
      setError(ui("This note has no text to read a plan from."));
      return;
    }
    const token = ++requestRef.current;
    setPhase("extracting");
    setError(null);

    const rows = await loadExisting();

    try {
      const { data, error: failure } = await supabase.functions.invoke(
        "extract-follow-up-actions",
        {
          body: {
            note: noteText,
            encounterDate,
            patientId: patientId ?? null,
            // The note is derived from the encounter, so sending it carries
            // the same consent as generating it. The flag asserts the caller
            // knows that; the control is the server's lookup against the
            // append-only consent events for this patient.
            aiConsent: true,
          },
        },
      );
      // Handled rather than thrown. `supabase.functions.invoke` resolves its
      // failure as a plain object, and `e instanceof Error` in the catch below
      // is false for one — so throwing it would replace the gateway's actual
      // reason with a generic sentence.
      if (failure) {
        if (token !== requestRef.current) return;
        setPhase(drafts.length > 0 ? "reviewing" : "idle");
        setError(errorMessage(failure, ui("The follow-up actions could not be read from this note.")));
        return;
      }
      if (token !== requestRef.current) return;

      const actions: RawAction[] = Array.isArray(data?.actions) ? data.actions : [];
      const proposals: Proposal[] = verifyActions(actions, {
        ...noteSource,
        text: noteText,
      });
      setDrafts(
        buildDrafts({
          proposals,
          encounterDate,
          existing: rows ?? [],
        }),
      );
      reviewedRef.current = { version: noteVersion, text: noteText };
      setStaleNote(false);
      setPhase("reviewing");
    } catch (e) {
      if (token !== requestRef.current) return;
      setPhase(drafts.length > 0 ? "reviewing" : "idle");
      setError(errorMessage(e, ui("The follow-up actions could not be read from this note.")));
    }
  };

  const update = (index: number, next: Draft) =>
    setDrafts((current) => current.map((d, i) => (i === index ? next : d)));

  const create = async () => {
    const payload = selectedPayload(drafts);
    if (payload.length === 0) return;

    setPhase("creating");
    setError(null);
    const { data, error: failure } = await api.rpc<{
      created: Array<{ id: string; title: string; fingerprint: string }>;
      already_existed: string[];
    }>("create_note_follow_up_tasks", {
      p_note_id: noteId,
      // The version reviewed against, not the current one. The server refuses
      // the call if the note has moved, which is what stops a selection read
      // from replaced text being applied to it.
      p_note_version: reviewedRef.current?.version ?? noteVersion,
      // Serialised, not passed as an array. node-postgres turns a JS array
      // into a Postgres ARRAY literal — correct for `uuid[]` params like
      // archive_patients', and invalid for a `jsonb` one, which is why the
      // objects other callers pass work and an array does not.
      p_tasks: JSON.stringify(payload),
      p_idempotency_key: idempotencyRef.current,
    });

    if (failure) {
      setPhase("reviewing");
      // The selection is left exactly as it was, and the idempotency key is
      // NOT regenerated: pressing Create again has to be a retry of the same
      // command, or a request that actually landed before timing out would
      // produce the tasks a second time.
      const changed = /note changed during review/i.test(failure.message ?? "");
      if (changed) setStaleNote(true);
      setError(
        changed
          ? ui("This note changed while you were reviewing. Nothing was created. Re-read the actions against the current text.")
          : // The reassurance is appended rather than used as a fallback. It is
            // the part the clinician needs — that their review survived — and
            // making it the alternative to the reason means it disappears
            // exactly when there IS a reason, which is always.
            ui("{reason} Nothing was created and your selection has been kept.", {
              reason: errorMessage(failure, ui("The tasks could not be created.")),
            }),
      );
      return;
    }

    const created = data?.created ?? [];
    const duplicates = data?.already_existed ?? [];
    idempotencyRef.current = crypto.randomUUID();

    if (duplicates.length > 0) {
      toast.warning(
        duplicates.length === 1
          ? ui("1 task was already created from this note and were not created again.")
          : ui("{count} tasks were already created from this note and were not created again.", {
              count: duplicates.length,
            }),
      );
    }
    toast.success(
      created.length === 1
        ? ui("1 follow-up task created")
        : ui("{count} follow-up tasks created", { count: created.length }),
    );
    onTasksCreated?.();
    await loadExisting();
    // Rows that just became real stop being proposals.
    setDrafts((current) =>
      current.map((d) =>
        created.some((c) => c.fingerprint === d.proposal.fingerprint) ||
        duplicates.includes(d.proposal.fingerprint)
          ? { ...d, alreadyCreated: true, selected: false }
          : d,
      ),
    );
    setPhase("reviewing");
  };

  const issues = blockingIssues(drafts);
  const selectedCount = drafts.filter((d) => d.selected && selectable(d)).length;
  const creatable = selectedPayload(drafts).length;

  const close = (next: boolean) => {
    if (!next && phase !== "creating" && hasClinicianWork(drafts) && creatable > 0) {
      const confirmed = window.confirm(
        ui("Close without creating the tasks you have selected? Your review will be lost."),
      );
      if (!confirmed) return;
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckSquare className="w-5 h-5 text-primary" />
            {ui("Review follow-up actions")}
          </DialogTitle>
          <DialogDescription>
            {ui("Actions this note documents for {name}. Nothing is created until you select it.", {
              name: patientName,
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {existingFailed !== null && (
            <Banner tone="destructive">
              <span className="font-medium">{ui("Existing follow-up tasks could not be loaded.")}</span>{" "}
              {existingFailed || ui("Existing follow-up tasks could not be loaded.")}{" "}
              {ui("Tasks already created from this note cannot be shown, so check the task list before creating more.")}
            </Banner>
          )}

          {existing && existing.length > 0 && (
            <div className="rounded-lg border border-border p-3 space-y-2">
              <p className="text-sm font-medium">{ui("Already created from this note")}</p>
              <ul className="space-y-1">
                {existing.map((task) => (
                  <li key={task.id} className="text-sm text-muted-foreground flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="text-xs">
                      {taskStatusText(ui, task.status)}
                    </Badge>
                    <span className="text-foreground">{task.title}</span>
                    {task.due_date && (
                      <span>{ui("due {date}", { date: formatUiCalendarDate(task.due_date, interfaceLanguage) })}</span>
                    )}
                    {task.source_changed && (
                      <Badge className="bg-warning/15 text-warning-foreground border-warning/30 text-xs">
                        {ui("Source note changed since")}
                      </Badge>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {staleNote && (
            <Banner tone="warning">
              <span className="font-medium">{ui("This note changed since these actions were read.")}</span>{" "}
              {ui("Your selections are kept, but nothing can be created until the actions are read again from the current text.")}
            </Banner>
          )}

          {error && <Banner tone="destructive">{error}</Banner>}

          {hasUnsavedEdits && (
            <Banner tone="warning">
              <span className="font-medium">{ui("This reads the saved note.")}</span>{" "}
              {ui("You have unsaved changes in the editor; they are not included, and a task cannot cite text that is not yet in the record. Save first if the plan changed.")}
            </Banner>
          )}

          {phase === "idle" && drafts.length === 0 && (
            <div className="space-y-3 py-2">
              <p className="text-sm text-muted-foreground">
                {ui("The documented plan is read for actions the clinic committed to. Each proposal is shown with the passage it came from, and you choose which become tasks.")}
              </p>
              {!aiConsented && (
                <Banner tone="warning">
                  {ui("This patient has no recorded consent for AI processing, so the note cannot be sent to be read. Consent is recorded on the scribe screen, against the patient rather than against this note. You can still add a task by hand.")}
                </Banner>
              )}
            </div>
          )}

          {phase === "extracting" && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground py-4">
              <Loader2 className="w-4 h-4 animate-spin" />
              {ui("Reading the documented plan…")}
            </p>
          )}

          {drafts.length === 0 && phase === "reviewing" && (
            <Banner tone="muted">
              {ui("No follow-up actions were found in this note. An empty result is a normal one — not every plan commits the clinic to something.")}
            </Banner>
          )}

          {drafts.map((draft, index) => (
            <div key={draft.proposal.id}>
            {!draft.alreadyCreated && possibleDuplicateCommitments({ title: draft.title }, [
              ...(existing ?? []), ...drafts.slice(0, index).filter(other => !other.dismissed),
            ]).length > 0 && <p role="note" className="text-sm border border-warning p-2">
              {ui('A similar commitment is already listed. Check whether this is separate work; nothing has been merged or deselected.')}
            </p>}
            <ProposalRow
              key={draft.proposal.id}
              draft={draft}
              interfaceLanguage={interfaceLanguage}
              encounterDate={encounterDate}
              noteSource={noteSource}
              occurrence={occurrences[draft.proposal.id] ?? 0}
              onOccurrence={(next) =>
                setOccurrences((current) => ({ ...current, [draft.proposal.id]: next }))
              }
              onChange={(next) => update(index, next)}
            />
            </div>
          ))}
        </div>

        {/* A count, not a repeat. The row itself already says what is wrong
            with it, and printing the same sentence twice on a one-row screen
            reads as two separate problems. */}
        {issues.length > 0 && (
          <Banner tone="warning">
            {issues.length === 1
              ? ui("1 selected action needs attention before it can be created.")
              : ui("{count} selected actions need attention before they can be created.", {
                  count: issues.length,
                })}
          </Banner>
        )}

        {/* The sentence that keeps the whole feature honest. In the dialog
            rather than in documentation, because this is where somebody
            decides that pressing Create means the referral has gone. */}
        <p className="text-xs text-muted-foreground border-t border-border pt-3">
          {ui("These are internal reminders for this clinic. Creating one does not place an order, send a referral, book an appointment, or contact the patient — those stay in their own workflows.")}
        </p>

        <DialogFooter className="flex-col sm:flex-row gap-2">
          <Button variant="ghost" onClick={onCreateManually} className="sm:mr-auto">
            {ui("Add a task by hand")}
          </Button>
          <Button
            variant="outline"
            onClick={extract}
            disabled={phase === "extracting" || phase === "creating" || !aiConsented}
            className="gap-2"
          >
            <Sparkles className="w-4 h-4" />
            {drafts.length > 0 ? ui("Read again") : ui("Read follow-up actions")}
          </Button>
          <Button
            variant="medical"
            onClick={create}
            // Blocked while ANY selected row has an unresolved issue, not just
            // when nothing is creatable. Creating the rest would silently drop
            // a row the clinician had ticked — they would read "2 tasks
            // created" and have one, which is the partial application this is
            // built to avoid. The banner above says how many need attention.
            disabled={
              creatable === 0 ||
              issues.length > 0 ||
              staleNote ||
              phase === "creating" ||
              phase === "extracting"
            }
            className="gap-2"
          >
            {phase === "creating" ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckSquare className="w-4 h-4" />
            )}
            {selectedCount > 0
              ? ui("Create selected ({count})", { count: selectedCount })
              : ui("Create selected")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The reason something failed, from whatever shape it arrived in.
 *
 * `e instanceof Error` is false for the plain `{ message }` objects both the
 * function client and the RPC client resolve their failures as, so testing for
 * it alone discards every real reason and prints a generic one.
 */
function errorMessage(cause: unknown, fallback: string): string {
  if (cause instanceof Error) return cause.message || fallback;
  const message = (cause as { message?: unknown } | null)?.message;
  return typeof message === "string" && message.trim() ? message : fallback;
}

type Translate = ReturnType<typeof useUiTranslation>;

/**
 * A catalog sentence with its values set apart from the words around them.
 *
 * `ui()` leaves a `{token}` it is given no value for, so the template keeps
 * each language's own word order and the values are placed into it as nodes,
 * rather than translated fragments being glued around them.
 */
function withValues(template: string, values: Record<string, React.ReactNode>): React.ReactNode[] {
  return template.split(/(\{\w+\})/).map((part, index) => {
    const token = /^\{(\w+)\}$/.exec(part)?.[1];
    if (token !== undefined && Object.prototype.hasOwnProperty.call(values, token)) {
      return <Fragment key={index}>{values[token]}</Fragment>;
    }
    return part ? (
      <span key={index} className="text-muted-foreground">
        {part}
      </span>
    ) : null;
  });
}

/**
 * A stored task status, named as the note's follow-up panel names it
 * (STATUS_LABELS in followUpLifecycle.ts). An explicit vocabulary, never
 * `ui(task.status)`: a value nobody anticipated is shown as itself.
 */
function taskStatusText(ui: Translate, status: string): string {
  switch (status) {
    case "pending":
      return ui("Pending");
    case "in-progress":
      return ui("In progress");
    case "completed":
      return ui("Completed");
    case "cancelled":
      return ui("Withdrawn");
    default:
      return status;
  }
}

function taskTypeText(ui: Translate, type: TaskType): string {
  switch (type) {
    case "follow-up":
      return ui("Follow-up");
    case "callback":
      return ui("Callback");
    case "lab-review":
      return ui("Lab Review");
    case "refill":
      return ui("Refill");
    case "referral":
      return ui("Referral");
    case "general":
      return ui("General");
  }
}

function priorityText(ui: Translate, priority: Priority): string {
  switch (priority) {
    case "low":
      return ui("Low");
    case "medium":
      return ui("Medium");
    case "high":
      return ui("High");
    case "urgent":
      return ui("Urgent");
  }
}

function Banner({
  tone,
  children,
}: {
  tone: "destructive" | "warning" | "muted";
  children: React.ReactNode;
}) {
  const styles = {
    destructive: "border-destructive/30 bg-destructive/5 text-destructive",
    warning: "border-warning/30 bg-warning/5",
    muted: "border-border bg-muted/40 text-muted-foreground",
  }[tone];
  return (
    <div className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${styles}`}>
      <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
      <span>{children}</span>
    </div>
  );
}

function ProposalRow({
  draft,
  interfaceLanguage,
  encounterDate,
  noteSource,
  occurrence,
  onOccurrence,
  onChange,
}: {
  draft: Draft;
  interfaceLanguage: ReturnType<typeof useUiLanguage>;
  /** What the draft's timing was resolved against. */
  encounterDate: string;
  noteSource: ReviewSource;
  occurrence: number;
  onOccurrence: (next: number) => void;
  onChange: (next: Draft) => void;
}) {
  const ui = useUiTranslation();
  const { proposal } = draft;
  const canSelect = selectable(draft);
  const issue = blockingIssue(draft, ui);
  // Resolved again rather than read from the draft, whose reason was written
  // when it was built; this one is in the current interface language.
  const timing = resolveTiming(proposal.timingText, encounterDate, ui);

  if (draft.dismissed) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
        <span>{ui("Dismissed: {title}", { title: proposal.title || ui("untitled action") })}</span>
        <Button variant="ghost" size="sm" className="gap-1" onClick={() => onChange({ ...draft, dismissed: false })}>
          <Undo2 className="w-3.5 h-3.5" /> {ui("Undo")}
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border p-3 space-y-3">
      <div className="flex items-start gap-3">
        <Checkbox
          className="mt-1"
          checked={draft.selected}
          disabled={!canSelect}
          aria-label={ui("Create task: {title}", { title: draft.title })}
          onCheckedChange={(value) => onChange({ ...draft, selected: value === true })}
        />
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="text-xs">
              {dispositionLabel(proposal.disposition, ui)}
            </Badge>
            {draft.alreadyCreated && (
              <Badge className="bg-muted text-muted-foreground text-xs">{ui("Already created")}</Badge>
            )}
            {/* An edited field is no longer a suggestion, and showing it with
                the same styling as an untouched one hides the most important
                thing about it. */}
            {Object.values(draft.edited).some(Boolean) && (
              <Badge variant="outline" className="text-xs">{ui("Edited by you")}</Badge>
            )}
          </div>

          <Input
            value={draft.title}
            aria-label={ui("Task title")}
            onChange={(e) => onChange(editDraft(draft, { title: e.target.value }))}
          />

          {/* Why a row is not offered, or not pre-selected. A clinician who
              sees three proposals must be able to tell whether the plan held
              three items or whether nine were silently dropped. */}
          {(!isProposable(proposal.disposition) || !draft.selected) && (
            <p className="text-xs text-muted-foreground">{dispositionReason(proposal.disposition, ui)}</p>
          )}

          {proposal.ambiguity && (
            <p className="text-xs text-warning">
              {ui("Needs your input: {ambiguity}", { ambiguity: proposal.ambiguity })}
            </p>
          )}

          <Textarea
            rows={2}
            value={draft.description}
            aria-label={ui("Task description")}
            placeholder={ui("Description")}
            onChange={(e) => onChange(editDraft(draft, { description: e.target.value }))}
          />

          <div className="grid gap-2 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs">{ui("Type")}</Label>
              <Select
                value={draft.taskType}
                onValueChange={(value: TaskType) => onChange(editDraft(draft, { taskType: value }))}
              >
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TASK_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>{taskTypeText(ui, type)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{ui("Priority")}</Label>
              <Select
                value={draft.priority}
                onValueChange={(value: Priority) => onChange(editDraft(draft, { priority: value }))}
              >
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(["low", "medium", "high", "urgent"] as const).map((p) => (
                    <SelectItem key={p} value={p}>{priorityText(ui, p)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor={`due-${proposal.id}`}>{ui("Due date")}</Label>
              {/* A date input rather than a calendar popover, because the value
                  is a calendar date and this is the one control that neither
                  parses nor formats it through a Date. */}
              <Input
                id={`due-${proposal.id}`}
                type="date"
                className="h-9"
                value={draft.dueDate ?? ""}
                onChange={(e) =>
                  onChange(editDraft(draft, { dueDate: e.target.value ? e.target.value : null }))
                }
              />
            </div>
          </div>

          {/* The documented wording beside the date it produced, so the
              clinician confirms an interpretation rather than a number. */}
          {proposal.timingText && (
            <div className="rounded-md bg-muted/40 p-2 space-y-1">
              <p className="text-xs">
                {withValues(
                  draft.timing.status === "resolved" && draft.dueDate
                    ? ui("The note says “{quote}”, read as {date}")
                    : ui("The note says “{quote}”"),
                  {
                    quote: <span className="font-medium">{proposal.timingText}</span>,
                    date: draft.dueDate ? (
                      <span className="font-medium">{formatUiCalendarDate(draft.dueDate, interfaceLanguage)}</span>
                    ) : null,
                  },
                )}
              </p>
              {timing.status === "ambiguous" && (
                <p className="text-xs text-muted-foreground">{timing.why}</p>
              )}
              {draft.dueDate && !draft.edited.dueDate && (
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox
                    checked={draft.dateConfirmed}
                    onCheckedChange={(value) => onChange({ ...draft, dateConfirmed: value === true })}
                  />
                  {ui("This date is right")}
                </label>
              )}
            </div>
          )}

          <SourcePassage
            match={proposal.match}
            sources={[noteSource]}
            occurrence={occurrence}
            onOccurrenceChange={onOccurrence}
            quote={proposal.quote}
            citationFailed={proposal.citationFailed}
          />

          {issue && <p className="text-xs text-warning">{issue}</p>}
        </div>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange({ ...draft, dismissed: true, selected: false })}
        >
          {ui("Dismiss")}
        </Button>
      </div>
    </div>
  );
}
