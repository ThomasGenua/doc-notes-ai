import { useState } from "react";
import { Loader2, Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api/client";

export interface NewConsultationPatient {
  id: string;
  firstName: string;
  lastName: string;
  externalReference?: string;
}

interface NewConsultationDialogProps {
  forNote?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: (patient: NewConsultationPatient) => void;
}

/**
 * Starts an encounter using only the clinic's patient identifier. The patients
 * schema still requires name columns, so consultation-only rows receive neutral
 * internal placeholders rather than collecting identifying names.
 */
export function NewConsultationDialog({ open, onOpenChange, onStarted, forNote = false }: NewConsultationDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setReference("");
    setBusy(false);
  };

  const start = async () => {
    if (!user || busy) return;
    const externalReference = reference.trim();
    if (!externalReference) {
      toast({
        title: "Patient ID or MRN required",
        description: "Enter the chart number, MRN, or clinic patient ID.",
        variant: "destructive",
      });
      return;
    }

    setBusy(true);
    const existing = await api
      .from("patients")
      .select("id, first_name, last_name, external_reference, archived_at")
      .eq("physician_id", user.id)
      .eq("external_reference", externalReference)
      .limit(2);

    if (existing.error || (existing.data?.length ?? 0) > 1) {
      setBusy(false);
      toast({
        title: existing.error ? "Could not check the patient reference" : "More than one chart has this reference",
        description: existing.error ? "Try the lookup again." : "Confirm the correct chart before continuing.",
        variant: "destructive",
      });
      return;
    }

    const existingPatient = existing.data?.[0];
    if (existingPatient?.archived_at) {
      setBusy(false);
      toast({ title: "This patient reference is archived", description: "Existing notes remain available in Notes.", variant: "destructive" });
      return;
    }
    if (existingPatient) {
      onStarted({
        id: existingPatient.id,
        firstName: existingPatient.first_name,
        lastName: existingPatient.last_name,
        externalReference: existingPatient.external_reference || undefined,
      });
      reset();
      onOpenChange(false);
      return;
    }

    const { data, error } = await api
      .from("patients")
      .insert({
        physician_id: user.id,
        first_name: "Patient",
        last_name: "Record",
        external_reference: externalReference,
        ...(!forNote && { allergies: [], medical_history: [], current_medications: [] }),
      })
      .select("id, first_name, last_name, external_reference")
      .single();

    if (error || !data) {
      setBusy(false);
      toast({
        title: forNote ? "Could not link the patient reference" : "Could not start consultation",
        description: error?.message || "Patient ID could not be saved.",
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
            <span className="icon-chip tone-mint size-10"><Stethoscope className="size-5" aria-hidden="true" /></span>
            {forNote ? "Link patient reference" : "New Consultation"}
          </DialogTitle>
          <DialogDescription>
            Enter the patient ID or MRN used by your clinic. GPTDoc does not ask for or save the patient&apos;s name here.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-2">
          <Label htmlFor="consult-ref">Patient ID / MRN</Label>
          <Input
            id="consult-ref"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && reference.trim() && !busy) void start();
            }}
            placeholder="Chart number, MRN, or clinic patient ID"
            autoComplete="off"
            autoFocus
          />
          <p className="text-xs text-muted-foreground">Only this identifier and GPTDoc&apos;s internal record ID are saved.</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => { reset(); onOpenChange(false); }}>
            Cancel
          </Button>
          <Button type="button" variant="medical" disabled={busy || !reference.trim()} onClick={() => void start()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : forNote ? "Link to note" : "Start Consultation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
