import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft, Save, CheckSquare } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { Task, Patient } from "@/types/medical";
import { toast } from "sonner";
import { TaskLifecycleControls } from "./TaskLifecycleControls";
import { clinicTodayDate } from "@/lib/followUpDates";

interface TaskFormViewProps {
  task: Task | null;
  patients: Patient[];
  onBack: () => void;
  isNew?: boolean;
}

export function TaskFormView({ task, patients, onBack, isNew = false }: TaskFormViewProps) {
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [formData, setFormData] = useState({
    patientId: "",
    patientName: "",
    title: "",
    description: "",
    taskType: "general" as Task['taskType'],
    priority: "medium" as Task['priority'],
    status: "pending" as Task['status'],
    dueDate: "",
  });

  useEffect(() => {
    if (task) {
      setFormData({
        patientId: task.patientId || "",
        patientName: task.patientName || "",
        title: task.title,
        description: task.description || "",
        taskType: task.taskType,
        priority: task.priority,
        status: task.status,
        dueDate: task.dueDate ?? "",
      });
    }
  }, [task]);

  const handlePatientSelect = (patientId: string) => {
    const patient = patients.find(p => p.id === patientId);
    if (patient) {
      setFormData(prev => ({
        ...prev,
        patientId,
        patientName: `${patient.firstName} ${patient.lastName}`,
      }));
    }
  };

  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!user || saving) return;
    if (!formData.title.trim()) {
      toast.error("Please enter a task title");
      return;
    }
    // The database refuses a new task whose due date has already passed (today
    // is fine); say so here rather than as a failed save.
    if (isNew && formData.dueDate && formData.dueDate < clinicTodayDate()) {
      toast.error("That due date has already passed");
      return;
    }

    const taskData = {
      physician_id: user.id,
      patient_id: formData.patientId || null,
      patient_name: formData.patientName || null,
      title: formData.title.trim(),
      description: formData.description.trim() || null,
      task_type: formData.taskType,
      priority: formData.priority,
      ...(isNew ? { status: 'pending', due_date: formData.dueDate || null } : {}),
    };

    setSaving(true);
    try {
      if (isNew) {
        const { data, error } = await supabase.from('tasks').insert(taskData).select().single();
        if (error) {
          toast.error("Failed to create task");
          console.error(error);
        } else {
          await logAction({
            action: 'create',
            tableName: 'tasks',
            recordId: data?.id,
            patientId: formData.patientId || undefined,
            patientName: formData.patientName || undefined,
            newValues: taskData,
          });
          toast.success("Task created successfully");
          onBack();
        }
      } else if (task) {
        const { error } = await supabase.from('tasks').update(taskData).eq('id', task.id);
        if (error) {
          toast.error("Failed to update task");
          console.error(error);
        } else {
          await logAction({
            action: 'update',
            tableName: 'tasks',
            recordId: task.id,
            patientId: formData.patientId || undefined,
            patientName: formData.patientName || undefined,
            newValues: taskData,
          });
          toast.success("Task updated successfully");
          onBack();
        }
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col p-4 sm:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back">
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold text-foreground">
              {isNew ? "New Task" : "Edit Task"}
            </h1>
            <p className="text-muted-foreground">
              {isNew ? "Create a new task" : "Update task details"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="medical" onClick={handleSave} disabled={saving}>
            <Save className="w-4 h-4 mr-2" />
            {isNew ? "Create Task" : "Save Changes"}
          </Button>
        </div>
      </div>

      <div className="max-w-2xl space-y-6">
        {!isNew && task && <TaskLifecycleControls task={{ id: task.id, title: task.title, status: task.status, due_date: task.dueDate ?? null, updated_at: task.updatedAtToken ?? "" }} onChanged={onBack} />}
        {/* Task Details */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <CheckSquare className="w-5 h-5 text-primary" />
              Task Details
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="task-title">Title *</Label>
              <Input
                id="task-title"
                placeholder="Enter task title"
                value={formData.title}
                onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="task-description">Description</Label>
              <Textarea
                id="task-description"
                placeholder="Add more details..."
                value={formData.description}
                onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                rows={3}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Task Type</Label>
                <Select value={formData.taskType} onValueChange={(v: Task['taskType']) => setFormData(prev => ({ ...prev, taskType: v }))}>
                  <SelectTrigger aria-label="Task Type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="general">General</SelectItem>
                    <SelectItem value="follow-up">Follow-up</SelectItem>
                    <SelectItem value="callback">Callback</SelectItem>
                    <SelectItem value="lab-review">Lab Review</SelectItem>
                    <SelectItem value="refill">Rx Refill</SelectItem>
                    <SelectItem value="referral">Referral</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Priority</Label>
                <Select value={formData.priority} onValueChange={(v: Task['priority']) => setFormData(prev => ({ ...prev, priority: v }))}>
                  <SelectTrigger aria-label="Priority">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="urgent">Urgent</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="task-due-date">Due Date</Label>
                <Input
                  id="task-due-date"
                  type="date"
                  min={isNew ? clinicTodayDate() : undefined}
                  disabled={!isNew}
                  value={formData.dueDate}
                  onChange={(e) => setFormData(prev => ({ ...prev, dueDate: e.target.value }))}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Patient Link */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Link to Patient (Optional)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Select Patient</Label>
                <Select value={formData.patientId} onValueChange={handlePatientSelect}>
                  <SelectTrigger aria-label="Select Patient">
                    <SelectValue placeholder="Choose patient..." />
                  </SelectTrigger>
                  <SelectContent>
                    {patients.map((patient) => (
                      <SelectItem key={patient.id} value={patient.id}>
                        {patient.firstName} {patient.lastName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="task-patient-name">Or Enter Name</Label>
                <Input
                  id="task-patient-name"
                  placeholder="Patient name"
                  value={formData.patientName}
                  // Typing a different name unlinks the chart. It used to keep
                  // the chosen patient's id under whatever name was typed, so a
                  // task could read "Jane Doe" and belong to John Smith's chart.
                  onChange={(e) => setFormData(prev => ({ ...prev, patientId: "", patientName: e.target.value }))}
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
