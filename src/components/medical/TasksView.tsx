import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Search, Calendar, User, AlertCircle, CheckCircle2, Clock, Filter, CheckCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { Task } from "@/types/medical";
import { formatDocumentCalendarDate } from "@/lib/clinicTime";
import { isOverdueDate, isTodayDate } from "@/lib/followUpDates";
import { toast } from "sonner";
import { TableSkeleton } from "@/components/TableSkeleton";
import { EmptyState } from "@/components/EmptyState";

interface TasksViewProps {
  onNewTask: () => void;
  onSelectTask: (task: Task) => void;
}

export function TasksView({ onNewTask, onSelectTask }: TasksViewProps) {
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  /**
   * Why the list is empty, when it is empty because the read failed.
   *
   * Without this the failure path and the happy path render identically: the
   * fetch logged to the console, left `tasks` at [], and the screen said "No
   * tasks. You're all caught up." to a clinician whose follow-ups had simply
   * not loaded. That is the one thing a task list must never say when it does
   * not know.
   */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (user) fetchTasks();
  }, [user]);

  const fetchTasks = async () => {
    if (!user) return;
    setLoading(true);
    const { data, error } = await supabase
      .from('tasks')
      .select('*')
      .eq('physician_id', user.id)
      .order('due_date', { ascending: true, nullsFirst: false });

    if (error) {
      // Surfaced, and the previous list is left alone. Replacing it with an
      // empty one would turn a failed read into a screen that says there is
      // nothing to do.
      setLoadError(error.message || 'Tasks could not be loaded.');
      setLoading(false);
      return;
    }

    setLoadError(null);
    setTasks((data ?? []).map(t => ({
      id: t.id,
      patientId: t.patient_id || undefined,
      patientName: t.patient_name || undefined,
      title: t.title,
      description: t.description || undefined,
      taskType: t.task_type as Task['taskType'],
      priority: t.priority as Task['priority'],
      status: t.status as Task['status'],
      // A `date` column, kept as the 'YYYY-MM-DD' string the API sends.
      // `new Date('2026-09-10')` is UTC midnight, which is the evening of the
      // 9th everywhere in Canada — so every due date printed a day early.
      dueDate: t.due_date ? String(t.due_date).slice(0, 10) : undefined,
      completedAt: t.completed_at ? new Date(t.completed_at) : undefined,
      createdAt: new Date(t.created_at),
      updatedAt: new Date(t.updated_at),
      sourceNoteId: t.source_note_id || undefined,
      sourceNoteVersion: t.source_note_version ?? undefined,
      origin: (t.origin as Task['origin']) ?? 'manual',
    })));
    setLoading(false);
  };

  const handleQuickComplete = async (task: Task, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!user) return;

    const newStatus = task.status === 'completed' ? 'pending' : 'completed';
    // The closure reason goes with the status. It is a statement about a
    // CLOSED reminder — "carried out elsewhere", "no longer indicated" — so
    // carrying it onto a reopened one would leave a live task claiming it had
    // been discharged, and carrying a withdrawal reason onto a completed one
    // would say it was both. tasks_closure_outcome_check refuses the
    // combination outright, so this is also what keeps this button working.
    //
    // Closing from here records no reason and no history: this screen is not
    // in the pilot surface and has no vocabulary for one. The note's own
    // follow-up list (NoteFollowUpTasks) is where a closure is explained.
    const { error } = await supabase
      .from('tasks')
      .update({
        status: newStatus,
        completed_at: newStatus === 'completed' ? new Date().toISOString() : null,
        closure_outcome: null,
        closure_note: null,
      })
      .eq('id', task.id);

    if (error) {
      toast.error('Failed to update task');
    } else {
      await logAction({
        action: 'update',
        tableName: 'tasks',
        recordId: task.id,
        patientId: task.patientId,
        patientName: task.patientName,
        oldValues: { status: task.status },
        newValues: { status: newStatus },
      });
      toast.success(newStatus === 'completed' ? 'Task completed!' : 'Task reopened');
      fetchTasks();
    }
  };

  const getPriorityColor = (priority: Task['priority']) => {
    switch (priority) {
      case 'urgent': return 'bg-destructive text-destructive-foreground';
      case 'high': return 'bg-warning text-primary-foreground';
      case 'medium': return 'bg-warning text-primary-foreground';
      case 'low': return 'bg-muted text-muted-foreground';
    }
  };

  const getStatusIcon = (status: Task['status']) => {
    switch (status) {
      case 'completed': return <CheckCircle2 className="w-4 h-4 text-success" />;
      case 'in-progress': return <Clock className="w-4 h-4 text-info" />;
      case 'cancelled': return <AlertCircle className="w-4 h-4 text-muted-foreground" />;
      default: return <Clock className="w-4 h-4 text-muted-foreground" />;
    }
  };

  const getTypeLabel = (type: Task['taskType']) => {
    switch (type) {
      case 'follow-up': return 'Follow-up';
      case 'callback': return 'Callback';
      case 'lab-review': return 'Lab Review';
      case 'refill': return 'Rx Refill';
      case 'referral': return 'Referral';
      default: return 'General';
    }
  };

  const filteredTasks = tasks.filter(task => {
    const matchesSearch = task.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (task.patientName?.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesStatus = statusFilter === 'all' || task.status === statusFilter;
    const matchesType = typeFilter === 'all' || task.taskType === typeFilter;
    const matchesPriority = priorityFilter === 'all' || task.priority === priorityFilter;
    return matchesSearch && matchesStatus && matchesType && matchesPriority;
  });

  const pendingCount = tasks.filter(t => t.status === 'pending' || t.status === 'in-progress').length;
  const overdueCount = tasks.filter(t =>
    t.dueDate && isOverdueDate(t.dueDate) && t.status !== 'completed' && t.status !== 'cancelled'
  ).length;

  const toggleSelection = (taskId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredTasks.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredTasks.map(t => t.id)));
    }
  };

  const handleBatchComplete = async () => {
    if (!user) return;

    const idsToComplete = Array.from(selectedIds);
    const results = await Promise.all(
      idsToComplete.map(id =>
        supabase.from('tasks').update({
          status: 'completed',
          completed_at: new Date().toISOString(),
          // Cleared for the same reason as the single toggle above: a
          // withdrawal reason on a completed row is a contradiction, and the
          // check constraint refuses it.
          closure_outcome: null,
          closure_note: null,
        }).eq('id', id)
      )
    );

    // Counted rather than assumed. This reported "N task(s) marked complete"
    // whatever came back, so a refused write — an RLS decision, a constraint,
    // a dropped connection — left a clinician believing work was closed that
    // was still open, which is the failure this screen can least afford.
    const failed = results.filter(r => r.error).length;
    if (failed > 0) {
      toast.error(
        `${idsToComplete.length - failed} of ${idsToComplete.length} task(s) marked complete. ` +
          `${failed} could not be saved and ${failed === 1 ? 'is' : 'are'} still open.`,
      );
    } else {
      toast.success(`${idsToComplete.length} task(s) marked complete`);
    }
    setSelectedIds(new Set());
    fetchTasks();
  };

  return (
    <div className="flex-1 flex flex-col p-6 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Tasks</h1>
          <p className="text-muted-foreground">
            {pendingCount} pending{overdueCount > 0 && `, ${overdueCount} overdue`}
          </p>
        </div>
        <div className="flex gap-2">
          {selectedIds.size > 0 && (
            <Button variant="outline" onClick={handleBatchComplete}>
              <CheckCheck className="w-4 h-4 mr-2" />
              Complete ({selectedIds.size})
            </Button>
          )}
          <Button variant="medical" onClick={onNewTask}>
            <Plus className="w-4 h-4 mr-2" />
            New Task
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search tasks..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="in-progress">In Progress</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="Type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            <SelectItem value="follow-up">Follow-up</SelectItem>
            <SelectItem value="callback">Callback</SelectItem>
            <SelectItem value="lab-review">Lab Review</SelectItem>
            <SelectItem value="refill">Rx Refill</SelectItem>
            <SelectItem value="referral">Referral</SelectItem>
            <SelectItem value="general">General</SelectItem>
          </SelectContent>
        </Select>
        <Select value={priorityFilter} onValueChange={setPriorityFilter}>
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="Priority" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Priority</SelectItem>
            <SelectItem value="urgent">Urgent</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
            <SelectItem value="low">Low</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Task List */}
      <div className="flex-1 overflow-y-auto space-y-2">
        {/* Select All */}
        {filteredTasks.length > 0 && (
          <div className="flex items-center gap-2 px-1 mb-2">
            <Checkbox
              checked={selectedIds.size === filteredTasks.length && filteredTasks.length > 0}
              onCheckedChange={toggleSelectAll}
            />
            <span className="text-sm text-muted-foreground">Select all</span>
          </div>
        )}
        
        {loading ? (
          <TableSkeleton rows={5} />
        ) : loadError ? (
          /* Before the empty state, not beside it. "You're all caught up" is
             the one sentence a task list must never say when it does not know
             what is on it, and reaching the empty state at all would say it. */
          <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <div className="space-y-2">
              <p className="font-medium">Your tasks could not be loaded.</p>
              <p className="text-xs">{loadError}</p>
              <p className="text-xs">
                This is not an empty task list. Nothing here reflects what is outstanding until it
                loads.
              </p>
              <Button variant="outline" size="sm" onClick={fetchTasks}>
                Try again
              </Button>
            </div>
          </div>
        ) : filteredTasks.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="No tasks"
            description="You're all caught up. Create a task to track follow-ups, callbacks, or refills."
            action={
              <Button variant="outline" onClick={onNewTask}>
                <Plus className="w-4 h-4 mr-2" /> Create task
              </Button>
            }
          />
        ) : (
          filteredTasks.map((task) => {
            const isOverdue = task.dueDate && isOverdueDate(task.dueDate) &&
              task.status !== 'completed' && task.status !== 'cancelled';
            
            return (
              <Card
                key={task.id}
                onClick={() => onSelectTask(task)}
                className={`p-4 cursor-pointer hover:bg-accent/50 transition-colors ${
                  isOverdue ? 'border-destructive/50 bg-destructive/5' : ''
                } ${task.status === 'completed' ? 'opacity-60' : ''} ${
                  selectedIds.has(task.id) ? 'ring-2 ring-primary' : ''
                }`}
              >
                <div className="flex items-start gap-3">
                  <div 
                    onClick={(e) => toggleSelection(task.id, e)}
                    className="mt-1"
                  >
                    <Checkbox
                      checked={selectedIds.has(task.id)}
                      className="pointer-events-none"
                    />
                  </div>
                  <div
                    onClick={(e) => handleQuickComplete(task, e)}
                    className="mt-1 cursor-pointer"
                  >
                    <Checkbox
                      checked={task.status === 'completed'}
                      className="pointer-events-none"
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className={`font-medium ${task.status === 'completed' ? 'line-through text-muted-foreground' : 'text-foreground'}`}>
                        {task.title}
                      </h3>
                      <Badge variant="outline" className="text-xs">
                        {getTypeLabel(task.taskType)}
                      </Badge>
                      <Badge className={`text-xs ${getPriorityColor(task.priority)}`}>
                        {task.priority}
                      </Badge>
                    </div>
                    {task.description && (
                      <p className="text-sm text-muted-foreground line-clamp-1 mb-1">
                        {task.description}
                      </p>
                    )}
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      {task.patientName && (
                        <span className="flex items-center gap-1">
                          <User className="w-3 h-3" />
                          {task.patientName}
                        </span>
                      )}
                      {task.dueDate && (
                        <span className={`flex items-center gap-1 ${isOverdue ? 'text-destructive font-medium' : ''}`}>
                          <Calendar className="w-3 h-3" />
                          {isTodayDate(task.dueDate) ? 'Today' : formatDocumentCalendarDate(task.dueDate)}
                          {isOverdue && ' (Overdue)'}
                        </span>
                      )}
                    </div>
                  </div>
                  {getStatusIcon(task.status)}
                </div>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}
