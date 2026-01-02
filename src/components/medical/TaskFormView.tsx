import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft, Save, Trash2, CheckSquare } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { Task, Patient } from "@/types/medical";
import { toast } from "sonner";
import { format } from "date-fns";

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
        dueDate: task.dueDate ? format(task.dueDate, 'yyyy-MM-dd') : "",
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

  const handleSave = async () => {
    if (!user) return;
    if (!formData.title.trim()) {
      toast.error("Please enter a task title");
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
      status: formData.status,
      due_date: formData.dueDate || null,
      completed_at: formData.status === 'completed' ? new Date().toISOString() : null,
    };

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
  };

  const handleDelete = async () => {
    if (!task) return;
    const { error } = await supabase.from('tasks').delete().eq('id', task.id);
    if (error) {
      toast.error("Failed to delete task");
    } else {
      await logAction({
        action: 'delete',
        tableName: 'tasks',
        recordId: task.id,
        patientId: task.patientId,
        patientName: task.patientName,
      });
      toast.success("Task deleted");
      onBack();
    }
  };

  return (
    <div className="flex-1 flex flex-col p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack}>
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
          {!isNew && (
            <Button variant="ghost" size="icon" onClick={handleDelete} className="text-destructive hover:text-destructive">
              <Trash2 className="w-5 h-5" />
            </Button>
          )}
          <Button variant="medical" onClick={handleSave}>
            <Save className="w-4 h-4 mr-2" />
            {isNew ? "Create Task" : "Save Changes"}
          </Button>
        </div>
      </div>

      <div className="max-w-2xl space-y-6">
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
              <Label>Title *</Label>
              <Input
                placeholder="Enter task title"
                value={formData.title}
                onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <Textarea
                placeholder="Add more details..."
                value={formData.description}
                onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                rows={3}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Task Type</Label>
                <Select value={formData.taskType} onValueChange={(v: Task['taskType']) => setFormData(prev => ({ ...prev, taskType: v }))}>
                  <SelectTrigger>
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
                  <SelectTrigger>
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
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Status</Label>
                <Select value={formData.status} onValueChange={(v: Task['status']) => setFormData(prev => ({ ...prev, status: v }))}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="in-progress">In Progress</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    <SelectItem value="cancelled">Cancelled</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Due Date</Label>
                <Input
                  type="date"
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
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Select Patient</Label>
                <Select value={formData.patientId} onValueChange={handlePatientSelect}>
                  <SelectTrigger>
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
                <Label>Or Enter Name</Label>
                <Input
                  placeholder="Patient name"
                  value={formData.patientName}
                  onChange={(e) => setFormData(prev => ({ ...prev, patientName: e.target.value }))}
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
