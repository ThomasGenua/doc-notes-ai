import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckSquare, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api/client";
import { formatDocumentCalendarDate } from "@/lib/clinicTime";
import { isOverdueDate, isTodayDate } from "@/lib/followUpDates";
import type { ExistingTask } from "@/lib/followUpReview";
import { toast } from "sonner";

/**
 * The follow-up tasks this note produced, shown on the note itself.
 *
 * The task list is a separate screen and is not in the pilot surface
 * (viewReadiness.ts), so without this a clinician creates tasks from a note and
 * then has nowhere to see them. It is also the right place regardless: the
 * question "what did this visit commit us to" is asked while reading the visit.
 *
 * WHAT THE STATUS HERE MEANS. Pending means somebody at this clinic still has
 * to do it. It does not mean an order was placed, a referral was sent, an
 * appointment was booked, or the patient was contacted — those live in their
 * own workflows and nothing here knows about them.
 */

interface NoteFollowUpTasksProps {
  noteId: string;
  /** Bumped by the review dialog after it creates tasks, to force a re-read. */
  epoch: number;
}

export function NoteFollowUpTasks({ noteId, epoch }: NoteFollowUpTasksProps) {
  const [tasks, setTasks] = useState<ExistingTask[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reconciling, setReconciling] = useState<string | null>(null);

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
      setFailed(error.message || "Follow-up tasks could not be loaded.");
      return;
    }
    setFailed(null);
    setTasks(Array.isArray(data) ? data : []);
  }, [noteId]);

  useEffect(() => {
    void load();
  }, [load, epoch]);

  const reconcile = async (taskId: string) => {
    setReconciling(taskId);
    const { error } = await api.rpc("reconcile_task_source", { p_task_id: taskId });
    setReconciling(null);
    if (error) {
      toast.error(error.message || "Could not mark this task as reviewed.");
      return;
    }
    toast.success("Marked as reviewed against the current note.");
    void load();
  };

  if (loading && tasks === null && !failed) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading follow-up tasks…
      </p>
    );
  }

  if (failed) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
        <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
        <div className="space-y-2">
          <p className="font-medium">Follow-up tasks could not be loaded.</p>
          <p className="text-xs">{failed}</p>
          <p className="text-xs">
            This is not an empty list. Whether this note produced any tasks is unknown until it
            loads.
          </p>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Try again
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
        Follow-up tasks from this note
      </p>

      <ul className="space-y-2">
        {tasks.map((task) => (
          <li key={task.id} className="text-sm space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="text-xs">{task.status}</Badge>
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
                    ? "due today"
                    : `due ${formatDocumentCalendarDate(task.due_date)}`}
                  {isOverdueDate(task.due_date) && task.status !== "completed" && " (overdue)"}
                </span>
              )}
            </div>

            {/* The note moved after the task was created. Reported, and nothing
                else: a note being edited says nothing about whether the
                referral it promised should still be sent, so cancelling or
                rewriting the task here would be changing clinical work on the
                strength of a typo fix. */}
            {task.source_changed && (
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-warning/10 border border-warning/30 p-2">
                <span className="text-xs">
                  This note has been edited since this task was created. The task is unchanged —
                  check it still reflects the plan.
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7"
                  disabled={reconciling === task.id}
                  onClick={() => void reconcile(task.id)}
                >
                  {reconciling === task.id ? "Saving…" : "I have checked this"}
                </Button>
              </div>
            )}

            {task.source_quote && (
              <p className="text-xs text-muted-foreground">
                From the plan: “{task.source_quote}”
              </p>
            )}
          </li>
        ))}
      </ul>

      <p className="text-xs text-muted-foreground border-t border-border pt-2">
        Internal reminders for this clinic. Creating one did not place an order, send a referral,
        book an appointment, or contact the patient.
      </p>
    </div>
  );
}
