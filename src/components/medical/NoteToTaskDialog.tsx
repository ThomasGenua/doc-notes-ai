import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CalendarIcon, CheckSquare } from "lucide-react";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { toast } from "sonner";

interface NoteToTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientName: string;
  patientId?: string;
  noteId: string;
}

export function NoteToTaskDialog({
  open,
  onOpenChange,
  patientName,
  patientId,
  noteId,
}: NoteToTaskDialogProps) {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const [loading, setLoading] = useState(false);
  const [dueDate, setDueDate] = useState<Date | undefined>(undefined);
  const [formData, setFormData] = useState({
    title: `Follow-up: ${patientName}`,
    description: `Follow-up task created from clinical note`,
    priority: "medium" as "low" | "medium" | "high" | "urgent",
    taskType: "follow-up" as "follow-up" | "callback" | "lab-review" | "refill" | "referral" | "general",
  });

  const handleCreate = async () => {
    if (!user) return;
    
    setLoading(true);
    try {
      const { error } = await supabase.from("tasks").insert({
        physician_id: user.id,
        patient_id: patientId || null,
        patient_name: patientName,
        title: formData.title,
        description: `${formData.description}\n\nRef: Note ID ${noteId}`,
        priority: formData.priority,
        task_type: formData.taskType,
        due_date: dueDate ? dueDate.toISOString().split("T")[0] : null,
        status: "pending",
      });

      if (error) throw error;

      toast.success(ui("Task created successfully"));
      onOpenChange(false);
      
      // Reset form
      setFormData({
        title: `Follow-up: ${patientName}`,
        description: `Follow-up task created from clinical note`,
        priority: "medium",
        taskType: "follow-up",
      });
      setDueDate(undefined);
    } catch (error) {
      toast.error(ui("Failed to create task"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckSquare className="w-5 h-5 text-primary" />
            {ui("Create Follow-up Task")}
          </DialogTitle>
          <DialogDescription>
            {ui("Create a task from this clinical note")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="task-title">{ui("Title")}</Label>
            <Input
              id="task-title"
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="task-description">{ui("Description")}</Label>
            <Textarea
              id="task-description"
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={2}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>{ui("Task Type")}</Label>
              <Select 
                value={formData.taskType} 
                onValueChange={(value: typeof formData.taskType) => setFormData({ ...formData, taskType: value })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="follow-up">{ui("Follow-up")}</SelectItem>
                  <SelectItem value="callback">{ui("Callback")}</SelectItem>
                  <SelectItem value="lab-review">{ui("Lab Review")}</SelectItem>
                  <SelectItem value="refill">{ui("Refill")}</SelectItem>
                  <SelectItem value="referral">{ui("Referral")}</SelectItem>
                  <SelectItem value="general">{ui("General")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>{ui("Priority")}</Label>
              <Select 
                value={formData.priority} 
                onValueChange={(value: typeof formData.priority) => setFormData({ ...formData, priority: value })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">{ui("Low")}</SelectItem>
                  <SelectItem value="medium">{ui("Medium")}</SelectItem>
                  <SelectItem value="high">{ui("High")}</SelectItem>
                  <SelectItem value="urgent">{ui("Urgent")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label>{ui("Due Date")}</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "w-full justify-start text-left font-normal",
                    !dueDate && "text-muted-foreground"
                  )}
                >
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {dueDate ? format(dueDate, "PPP") : ui("Select due date")}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={dueDate}
                  onSelect={setDueDate}
                  disabled={(date) => date < new Date()}
                  initialFocus
                  className="pointer-events-auto"
                />
              </PopoverContent>
            </Popover>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {ui("Cancel")}
          </Button>
          <Button onClick={handleCreate} disabled={loading || !formData.title}>
            <CheckSquare className="w-4 h-4 mr-2" />
            {ui("Create Task")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
