import { useState } from "react";
import { Stethoscope } from "lucide-react";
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
import { useUiTranslation } from "@/hooks/useUiTranslation";

export interface StartedConsultation {
  /** Optional visit label. Not a patient name and not written to a chart. */
  label: string;
}

interface NewConsultationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: (consultation: StartedConsultation) => void;
}

/**
 * Starts a consultation without a patient chart.
 * GPTDoc does not collect or store a patient name or chart number here.
 */
export function NewConsultationDialog({ open, onOpenChange, onStarted }: NewConsultationDialogProps) {
  const ui = useUiTranslation();
  const [label, setLabel] = useState("");

  const reset = () => setLabel("");

  const start = () => {
    onStarted({ label: label.trim() });
    reset();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Stethoscope className="h-5 w-5 text-primary" />
            {ui("New Consultation")}
          </DialogTitle>
          <DialogDescription>
            {ui("Record or type the visit, approve the speaker draft, then save the SOAP note. GPTDoc does not ask for or store a patient name.")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-2">
          <Label htmlFor="consult-label">{ui("Label (optional)")}</Label>
          <Input
            id="consult-label"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") start();
            }}
            placeholder={ui("Room 2, follow-up, morning clinic")}
            autoComplete="off"
            autoFocus
          />
          <p className="text-xs text-muted-foreground">
            {ui("This label stays on the note so you can find the visit. GPTDoc does not create a patient chart.")}
          </p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {ui("Cancel")}
          </Button>
          <Button type="button" variant="medical" onClick={start}>
            {ui("Start Consultation")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
