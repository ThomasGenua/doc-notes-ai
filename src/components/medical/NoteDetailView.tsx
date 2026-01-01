import { useState, useEffect } from "react";
import { ArrowLeft, Save, Trash2, User, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { PatientNote } from "@/types/medical";
import { useToast } from "@/hooks/use-toast";

interface NoteDetailViewProps {
  note: PatientNote | null;
  onBack: () => void;
  onSave: (note: PatientNote) => void;
  onDelete?: (noteId: string) => void;
  isNew?: boolean;
}

export function NoteDetailView({
  note,
  onBack,
  onSave,
  onDelete,
  isNew = false,
}: NoteDetailViewProps) {
  const { toast } = useToast();
  const [formData, setFormData] = useState({
    patientName: "",
    chiefComplaint: "",
    notes: "",
  });

  useEffect(() => {
    if (note) {
      setFormData({
        patientName: note.patientName,
        chiefComplaint: note.chiefComplaint,
        notes: note.notes,
      });
    } else {
      setFormData({
        patientName: "",
        chiefComplaint: "",
        notes: "",
      });
    }
  }, [note]);

  const handleSave = () => {
    if (!formData.patientName.trim() || !formData.chiefComplaint.trim()) {
      toast({
        title: "Missing Information",
        description: "Please fill in patient name and chief complaint.",
        variant: "destructive",
      });
      return;
    }

    const now = new Date();
    const savedNote: PatientNote = {
      id: note?.id || crypto.randomUUID(),
      patientName: formData.patientName.trim(),
      chiefComplaint: formData.chiefComplaint.trim(),
      notes: formData.notes.trim(),
      createdAt: note?.createdAt || now,
      updatedAt: now,
    };

    onSave(savedNote);
    toast({
      title: isNew ? "Note Created" : "Note Saved",
      description: `Patient note for ${savedNote.patientName} has been ${isNew ? "created" : "updated"}.`,
    });

    if (isNew) {
      onBack();
    }
  };

  const handleDelete = () => {
    if (note && onDelete) {
      onDelete(note.id);
      toast({
        title: "Note Deleted",
        description: "The patient note has been removed.",
      });
      onBack();
    }
  };

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between p-6 border-b border-border">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack}>
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <h1 className="text-xl font-semibold text-foreground">
            {isNew ? "New Patient Note" : "Edit Note"}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {!isNew && onDelete && (
            <Button variant="ghost" size="icon" onClick={handleDelete} className="text-destructive hover:text-destructive">
              <Trash2 className="w-5 h-5" />
            </Button>
          )}
          <Button variant="medical" onClick={handleSave}>
            <Save className="w-4 h-4" />
            Save Note
          </Button>
        </div>
      </div>

      {/* Form */}
      <div className="flex-1 overflow-y-auto p-6 scrollbar-thin">
        <div className="max-w-2xl mx-auto space-y-6">
          {/* Patient Info Card */}
          <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
            <div className="flex items-center gap-3 mb-2">
              <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                <User className="w-5 h-5 text-accent-foreground" />
              </div>
              <h2 className="font-medium text-foreground">Patient Information</h2>
            </div>

            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="patientName">Patient Name</Label>
                <Input
                  id="patientName"
                  value={formData.patientName}
                  onChange={(e) =>
                    setFormData({ ...formData, patientName: e.target.value })
                  }
                  placeholder="Enter patient name"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="chiefComplaint">Chief Complaint</Label>
                <Input
                  id="chiefComplaint"
                  value={formData.chiefComplaint}
                  onChange={(e) =>
                    setFormData({ ...formData, chiefComplaint: e.target.value })
                  }
                  placeholder="Primary reason for visit"
                />
              </div>
            </div>
          </div>

          {/* Clinical Notes Card */}
          <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
            <div className="flex items-center gap-3 mb-2">
              <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                <FileText className="w-5 h-5 text-accent-foreground" />
              </div>
              <h2 className="font-medium text-foreground">Clinical Notes</h2>
            </div>

            <div className="space-y-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) =>
                  setFormData({ ...formData, notes: e.target.value })
                }
                placeholder="Enter clinical notes, observations, assessment, and plan..."
                className="min-h-[300px] resize-y"
              />
            </div>
          </div>

          {/* Timestamps */}
          {!isNew && note && (
            <div className="text-sm text-muted-foreground text-center space-y-1">
              <p>Created: {note.createdAt.toLocaleString()}</p>
              <p>Last updated: {note.updatedAt.toLocaleString()}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
