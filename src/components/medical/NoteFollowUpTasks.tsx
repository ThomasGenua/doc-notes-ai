import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckSquare, History, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api/client";
import { formatDocumentCalendarDate } from "@/lib/clinicTime";
import { clinicTodayDate, isOverdueDate, isTodayDate, type CalendarDate } from "@/lib/followUpDates";
import {
  availableActions,
  closureSummary,
  lifecycleErrorMessage,
  needsReload,
  outcomeChoices,
  submitIssue,
  type FollowUpAction,
} from "@/lib/followUpLifecycle";
import type { ExistingTask } from "@/lib/followUpReview";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { toast } from "sonner";

/**
 * The follow-up tasks this note produced, shown — and acted on — on the note.
 *
 * The task list is a separate screen and is not in the pilot surface
 * (viewReadiness.ts), so without this a clinician creates tasks from a note and
 * then has nowhere to see them, let alone close them. It is also the right
 * place regardless: the question "what did this visit commit us to" is asked
 * while reading the visit.
 *
 * WHAT THE STATUS HERE MEANS. Pending means somebody at this clinic still has
 * to do it. It does not mean an order was placed, a referral was sent, an
 * appointment was booked, or the patient was contacted — those live in their
 * own workflows and nothing here knows about them.
 *
 * AND WHAT CLOSING ONE MEANS. The same thing, in reverse, which is why
 * completing asks what it means rather than offering a tick. "Done" is the
 * word a later reader turns into "the referral was sent", and this application
 * has no way to know whether it was. See src/lib/followUpLifecycle.ts.
 *
 * CONCURRENT CHANGES. Every action carries the `updated_at` the row had when
 * this list was drawn. Two tabs on the same note, or this screen and the task
 * list, and the second write is refused rather than quietly reversing the
 * first — and the refusal reloads the list instead of asking the clinician to.
 */

interface NoteFollowUpTasksProps {
  noteId: string;
  /** Bumped by the review dialog after it creates tasks, to force a re-read. */
  epoch: number;
}

interface HistoryEvent {
  id: string;
  action: string;
  from_status: string;
  to_status: string;
  from_due_date: string | null;
  to_due_date: string | null;
  outcome: string | null;
  note: string | null;
  created_at: string;
}

interface TaskHistory {
  task_id: string;
  origin: string;
  created_at: string;
  events: HistoryEvent[];
}

/** The action a clinician has opened, and what they have filled in so far. */
interface Draft {
  taskId: string;
  action: FollowUpAction;
  outcome: string | null;
  dueDate: CalendarDate | null;
  note: string;
  /**
   * Minted when the form opens and kept across retries of that one decision.
   *
   * This is what makes a failed submit safe to press again: the server replays
   * the receipt instead of applying the action twice, and a clinician whose
   * connection dropped mid-click does not complete the same reminder twice or,
   * worse, get told their own click conflicted with itself.
   */
  idempotencyKey: string;
}

export function NoteFollowUpTasks({ noteId, epoch }: NoteFollowUpTasksProps) {
  const ui = useUiTranslation();
  const [tasks, setTasks] = useState<ExistingTask[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reconciling, setReconciling] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, TaskHistory | "failed">>({});
  const [openHistory, setOpenHistory] = useState<string | null>(null);
  /** The day this list is being judged against, fixed per render pass. */
  const today = useRef(clinicTodayDate()).current;

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await api.rpc<ExistingTask[]>("note_follow_up_tasks", {
      p_note_id: noteId,
    });
    setLoading(false);
    if (error) {
      // The list is left as it was and the failure is said out loud. An empty
      // list that means "the read failed" would tell a clinician this visit
      // committed the clinic to nothing.
      setFailed(error.message || ui("Follow-up tasks could not be loaded."));
      return;
    }
    setFailed(null);
    setTasks(Array.isArray(data) ? data : []);
  }, [noteId, ui]);

  useEffect(() => {
    void load();
  }, [load, epoch]);

  const reconcile = async (taskId: string) => {
    setReconciling(taskId);
    const { error } = await api.rpc("reconcile_task_source", { p_task_id: taskId });
    setReconciling(null);
    if (error) {
      toast.error(error.message || ui("Could not mark this task as reviewed."));
      return;
    }
    toast.success(ui("Marked as reviewed against the current note."));
    void load();
  };

  const openDraft = (task: ExistingTask, action: FollowUpAction) => {
    setBlocked(null);
    setDraft({
      taskId: task.id,
      action,
      outcome: null,
      dueDate: action === "reschedule" ? ((task.due_date as CalendarDate | null) ?? null) : null,
      note: "",
      idempotencyKey: crypto.randomUUID(),
    });
  };

  const submit = async (task: ExistingTask) => {
    if (!draft) return;
    const issue = submitIssue(
      draft.action,
      { outcome: draft.outcome, dueDate: draft.dueDate },
      { status: task.status, due_date: task.due_date },
      today,
    );
    if (issue) {
      setBlocked(issue);
      return;
    }
    if (!task.updated_at) {
      // Nothing to prove the row has not moved, so nothing is sent. This only
      // happens against a server that predates the lifecycle migration, and
      // acting anyway would be writing over whatever is there now.
      setBlocked(ui("This list is out of date. Reload the note before changing a reminder."));
      return;
    }

    setSaving(true);
    const { error } = await api.rpc("act_on_follow_up_task", {
      p_task_id: task.id,
      p_action: draft.action,
      p_expected_updated_at: task.updated_at,
      p_outcome: draft.outcome,
      p_due_date: draft.action === "reschedule" ? (draft.dueDate ?? "") : null,
      p_note: draft.note.trim() || null,
      p_idempotency_key: draft.idempotencyKey,
    });
    setSaving(false);

    if (error) {
      setBlocked(lifecycleErrorMessage(error));
      if (needsReload(error)) {
        // The screen is wrong, so it is refreshed rather than leaving a
        // clinician to decide against state that has already moved. The draft
        // closes with it: the decision was made about a different row.
        setDraft(null);
        setHistory({});
        void load();
      }
      return;
    }

    setDraft(null);
    setBlocked(null);
    setHistory((h) => {
      const next = { ...h };
      delete next[task.id];
      return next;
    });
    toast.success(CONFIRMATION[draft.action]);
    void load();
  };

  const toggleHistory = async (taskId: string) => {
    if (openHistory === taskId) {
      setOpenHistory(null);
      return;
    }
    setOpenHistory(taskId);
    if (history[taskId]) return;
    const { data, error } = await api.rpc<TaskHistory>("follow_up_task_history", {
      p_task_id: taskId,
    });
    setHistory((h) => ({ ...h, [taskId]: error || !data ? "failed" : data }));
  };

  if (loading && tasks === null && !failed) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin" />
        {ui("Loading follow-up tasks…")}
      </p>
    );
  }

  if (failed) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
        <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
        <div className="space-y-2">
          <p className="font-medium">{ui("Follow-up tasks could not be loaded.")}</p>
          <p className="text-xs">{failed}</p>
          <p className="text-xs">
            {ui(
              "This is not an empty list. Whether this note produced any tasks is unknown until it loads.",
            )}
          </p>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            {ui("Try again")}
          </Button>
        </div>
      </div>
    );
  }

  if (!tasks || tasks.length === 0) return null;

  return (
    <div className="rounded-lg border border-border p-3 space-y-2" data-testid="note-follow-up-tasks">
      <p className="text-sm font-medium flex items-center gap-2">
        <CheckSquare className="w-4 h-4 text-primary" />
        {ui("Follow-up tasks from this note")}
      </p>

      {/* A refusal that closed the form is reported here rather than inside
          it. The form unmounts when the list reloads, and a message that went
          with it would leave a clinician with a list that silently changed
          under them and no explanation of why their click did nothing. */}
      {blocked && !draft && (
        <p role="alert" className="text-xs text-destructive rounded-md border border-destructive/30 bg-destructive/5 p-2">
          {blocked}
        </p>
      )}

      <ul className="space-y-3">
        {tasks.map((task) => {
          const closed = closureSummary(task.status, task.closure_outcome ?? null);
          const actions = availableActions(task.status);
          const editing = draft?.taskId === task.id ? draft : null;

          return (
            <li key={task.id} className="text-sm space-y-1 border-t border-border pt-2 first:border-t-0 first:pt-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="text-xs">{ui(task.status)}</Badge>
                <span className={task.status === "completed" ? "line-through text-muted-foreground" : ""}>
                  {task.title}
                </span>
                {task.due_date && (
                  <span
                    className={`text-xs ${
                      isOverdueDate(task.due_date) && task.status !== "completed"
                        ? "text-destructive font-medium"
                        : "text-muted-foreground"
                    }`}
                  >
                    {isTodayDate(task.due_date)
                      ? ui("due today")
                      : `${ui("due")} ${formatDocumentCalendarDate(task.due_date)}`}
                    {isOverdueDate(task.due_date) && task.status !== "completed" && ` (${ui("overdue")})`}
                  </span>
                )}
              </div>

              {/* How it was closed, in the words the clinician chose. Never a
                  bare "completed", which reads as the referral having gone. */}
              {closed && (
                <p className="text-xs text-muted-foreground">
                  {ui(closed)}
                  {task.closure_note ? ` — “${task.closure_note}”` : ""}
                </p>
              )}

              {/* The note moved after the task was created. Reported, and nothing
                  else: a note being edited says nothing about whether the
                  referral it promised should still be sent, so cancelling or
                  rewriting the task here would be changing clinical work on the
                  strength of a typo fix. */}
              {task.source_changed && (
                <div className="flex flex-wrap items-center gap-2 rounded-md bg-warning/10 border border-warning/30 p-2">
                  <span className="text-xs">
                    {ui(
                      "This note has been edited since this task was created. The task is unchanged — check it still reflects the plan.",
                    )}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7"
                    disabled={reconciling === task.id}
                    onClick={() => void reconcile(task.id)}
                  >
                    {reconciling === task.id ? ui("Saving…") : ui("I have checked this")}
                  </Button>
                </div>
              )}

              {task.source_quote && (
                <p className="text-xs text-muted-foreground">
                  {ui("From the plan:")} “{task.source_quote}”
                </p>
              )}

              {!editing && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {actions.map((action) => (
                    <Button
                      key={action}
                      variant="outline"
                      size="sm"
                      className="h-7"
                      onClick={() => openDraft(task, action)}
                    >
                      {ui(ACTION_LABELS[action])}
                    </Button>
                  ))}
                  {(task.event_count ?? 0) > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7"
                      aria-expanded={openHistory === task.id}
                      onClick={() => void toggleHistory(task.id)}
                    >
                      <History className="w-3 h-3 mr-1" />
                      {ui("History")} ({task.event_count})
                    </Button>
                  )}
                </div>
              )}

              {editing && (
                <LifecycleForm
                  draft={editing}
                  task={task}
                  saving={saving}
                  blocked={blocked}
                  ui={ui}
                  onChange={(patch) => setDraft((d) => (d ? { ...d, ...patch } : d))}
                  onCancel={() => {
                    setDraft(null);
                    setBlocked(null);
                  }}
                  onSubmit={() => void submit(task)}
                />
              )}

              {openHistory === task.id && (
                <TaskHistoryList entry={history[task.id]} ui={ui} />
              )}
            </li>
          );
        })}
      </ul>

      <p className="text-xs text-muted-foreground border-t border-border pt-2">
        {ui(
          "Internal reminders for this clinic. Creating one did not place an order, send a referral, book an appointment, or contact the patient — and neither does closing one.",
        )}
      </p>
    </div>
  );
}

const ACTION_LABELS: Record<FollowUpAction, string> = {
  complete: "Complete",
  reopen: "Reopen",
  reschedule: "Reschedule",
  cancel: "Withdraw",
};

const CONFIRMATION: Record<FollowUpAction, string> = {
  complete: "Reminder closed. Nothing was sent, ordered or booked by doing this.",
  reopen: "Reminder is open again.",
  reschedule: "Due date changed.",
  cancel: "Reminder withdrawn.",
};

const ACTION_PREAMBLE: Record<FollowUpAction, string> = {
  complete:
    "This closes the reminder. It does not send a referral, place an order, book an appointment or contact the patient — this app cannot do any of those, and cannot check whether they happened.",
  reopen: "This puts the reminder back on the list. The reason it was closed stays in its history.",
  reschedule: "This moves the due date. Nothing else about the reminder changes.",
  cancel:
    "This withdraws the reminder without marking it done. It stays visible, and its history keeps why.",
};

function LifecycleForm({
  draft,
  task,
  saving,
  blocked,
  ui,
  onChange,
  onCancel,
  onSubmit,
}: {
  draft: Draft;
  task: ExistingTask;
  saving: boolean;
  blocked: string | null;
  ui: (source: string) => string;
  onChange: (patch: Partial<Draft>) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const choices = outcomeChoices(draft.action);
  const groupName = `outcome-${task.id}`;

  return (
    <div
      className="rounded-md border border-border bg-muted/30 p-3 space-y-3"
      data-testid={`follow-up-action-${draft.action}`}
    >
      <p className="text-sm font-medium">{ui(ACTION_LABELS[draft.action])}: {task.title}</p>
      <p className="text-xs text-muted-foreground">{ui(ACTION_PREAMBLE[draft.action])}</p>

      {choices.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium">
            {draft.action === "complete"
              ? ui("What does closing this mean?")
              : ui("Why is this being withdrawn?")}
          </legend>
          {choices.map((choice) => (
            <label key={choice.value} className="flex items-start gap-2 text-xs">
              <input
                type="radio"
                className="mt-0.5"
                name={groupName}
                value={choice.value}
                checked={draft.outcome === choice.value}
                onChange={() => onChange({ outcome: choice.value })}
              />
              <span>
                <span className="font-medium">{ui(choice.label)}</span>
                <span className="block text-muted-foreground">{ui(choice.detail)}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {draft.action === "reschedule" && (
        <div className="space-y-1">
          <Label htmlFor={`due-${task.id}`} className="text-xs">
            {ui("New due date")}
          </Label>
          <Input
            id={`due-${task.id}`}
            type="date"
            className="h-8 max-w-[12rem]"
            value={draft.dueDate ?? ""}
            onChange={(e) => onChange({ dueDate: (e.target.value || null) as CalendarDate | null })}
          />
          <p className="text-xs text-muted-foreground">
            {ui("Clearing the date leaves the reminder open with no date, which is allowed.")}
          </p>
        </div>
      )}

      <div className="space-y-1">
        <Label htmlFor={`note-${task.id}`} className="text-xs">
          {ui("Note (optional)")}
        </Label>
        <Textarea
          id={`note-${task.id}`}
          rows={2}
          maxLength={2000}
          className="text-xs"
          value={draft.note}
          onChange={(e) => onChange({ note: e.target.value })}
        />
      </div>

      {blocked && (
        <p role="alert" className="text-xs text-destructive">
          {blocked}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="h-7" disabled={saving} onClick={onSubmit}>
          {saving ? ui("Saving…") : ui("Confirm")}
        </Button>
        <Button variant="ghost" size="sm" className="h-7" disabled={saving} onClick={onCancel}>
          {ui("Back")}
        </Button>
      </div>
    </div>
  );
}

function TaskHistoryList({
  entry,
  ui,
}: {
  entry: TaskHistory | "failed" | undefined;
  ui: (source: string) => string;
}) {
  if (entry === undefined) {
    return <p className="text-xs text-muted-foreground">{ui("Loading history…")}</p>;
  }
  if (entry === "failed") {
    return (
      <p role="alert" className="text-xs text-destructive">
        {ui("The history could not be loaded. This does not mean nothing happened to this reminder.")}
      </p>
    );
  }
  return (
    <ol className="space-y-1 text-xs text-muted-foreground" data-testid="follow-up-history">
      {entry.events.map((event) => (
        <li key={event.id}>
          {ui(HISTORY_LABELS[event.action] ?? event.action)}
          {event.action === "rescheduled" &&
            ` — ${event.from_due_date ?? ui("no date")} → ${event.to_due_date ?? ui("no date")}`}
          {event.outcome ? ` — ${ui(event.outcome)}` : ""}
          {event.note ? ` — “${event.note}”` : ""}
        </li>
      ))}
    </ol>
  );
}

const HISTORY_LABELS: Record<string, string> = {
  completed: "Closed",
  reopened: "Reopened",
  rescheduled: "Rescheduled",
  cancelled: "Withdrawn",
};
