import { useState } from "react";
import { Loader2, Stethoscope } from "lucide-react";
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
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";

export interface NewConsultationPatient {
  id: string;
  firstName: string;
  lastName: string;
  externalReference?: string;
}

interface NewConsultationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: (patient: NewConsultationPatient) => void;
}

function splitName(full: string): { firstName: string; lastName: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "Patient", lastName: "Unknown" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "—" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

/**
 * Lightweight patient/reference capture before entering the consultation workspace.
 * Creates a minimal patients row only so notes/transcripts remain account-scoped —
 * not a full patient chart workflow.
 */
export function NewConsultationDialog({ open, onOpenChange, onStarted }: NewConsultationDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [reference, setReference] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setReference("");
    setName("");
    setBusy(false);
  };

  const start = async () => {
    if (!user) return;
    const trimmedName = name.trim();
    const externalReference = reference.trim() || null;
    if (!trimmedName && !externalReference) {
      toast({ title: "Patient reference required", description: "Enter a patient name, number, or reference for this consultation.", variant: "destructive" });
      return;
    }
    setBusy(true);
    const { firstName, lastName } = splitName(trimmedName || externalReference || "Patient");
    const { data, error } = await api
      .from("patients")
      .insert({
        physician_id: user.id,
        first_name: firstName,
        last_name: lastName,
        external_reference: externalReference,
        allergies: [],
        medical_history: [],
        current_medications: [],
      })
      .select("id, first_name, last_name, external_reference")
      .single();

    if (error || !data) {
      setBusy(false);
      toast({
        title: "Could not start consultation",
        description: error?.message || "Patient reference could not be saved.",
        variant: "destructive",
      });
      return;
    }

    onStarted({
      id: data.id,
      firstName: data.first_name,
      lastName: data.last_name,
      externalReference: data.external_reference || undefined,
    });
    reset();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          onOpenChange(next);
          if (!next) reset();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Stethoscope className="h-5 w-5 text-primary" />
            New Consultation
          </DialogTitle>
          <DialogDescription>
            Enter a patient number, name, or reference, then start. No schedule or full patient chart required.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="consult-ref">Patient reference / ID</Label>
            <Input
              id="consult-ref"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Chart number, MRN, or clinic reference"
              autoComplete="off"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="consult-name">Patient name</Label>
            <Input
              id="consult-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="First and last name"
              autoComplete="off"
              required
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" variant="medical" disabled={busy || (!name.trim() && !reference.trim())} onClick={() => void start()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Start Consultation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
